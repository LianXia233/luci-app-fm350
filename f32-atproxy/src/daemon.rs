//! 守护循环与 CLI（unix）。
//!
//! 一个周期 = 回读 `AT+EMBIND?` → （仅在回读成功且未绑时）下发 bind → 回读确认；
//! 查询失败不下发任何 AT。日志格式与 2.3.0 保持一致，新增 bind / query-failed 两条。

use crate::at::{self, Action, AtOutcome, CycleReport, EnsureState, Query, Transport};
use crate::mipc::{Mipc, CLIENT_CLI, CLIENT_DAEMON, PS_ID};
use crate::sched::{self, Backoff, Schedule};
use crate::state::{self, StateRecord};
use crate::sys;
use crate::urc::{self, Urc};
use crate::VERSION;
use std::cell::Cell;
use std::time::Duration;

pub struct Config {
    pub schedule: Schedule,
    pub cid: u32,
    pub dry_run: bool,
    pub state_path: String,
    pub urc_path: String,
}

impl Config {
    fn from_env() -> Config {
        let get = |k: &str| std::env::var(k).ok();
        let cid = std::env::var("ATPROXY_CID")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .filter(|c| (1..=16).contains(c))
            .unwrap_or(1);
        Config {
            schedule: Schedule::from_env(&get),
            cid,
            dry_run: std::env::var("ATPROXY_DRY_RUN")
                .map(|v| v.trim() == "1")
                .unwrap_or(false),
            state_path: std::env::var("ATPROXY_STATE")
                .unwrap_or_else(|_| state::DEFAULT_STATE_PATH.into()),
            urc_path: std::env::var("ATPROXY_URC").unwrap_or_else(|_| urc::DEFAULT_URC_PATH.into()),
        }
    }
}

struct Live<'a>(&'a Mipc);

impl Transport for Live<'_> {
    fn at(&self, cmd: &str) -> AtOutcome {
        self.0.at(cmd)
    }

    fn sleep_ms(&self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

/// 干跑：不碰 MIPC。第一条回读答 F32 的未绑定短响应 `+EMBIND: 0`，之后答“已绑”，
/// 用来在主机上走完整条 bind 路径。
struct DryRun {
    queries: Cell<u32>,
    cid: u32,
}

impl Transport for DryRun {
    fn at(&self, cmd: &str) -> AtOutcome {
        sys::log_info(&format!("dry-run: {}", cmd));
        let raw: Vec<u8> = if cmd == "AT+EMBIND?" {
            let n = self.queries.get();
            self.queries.set(n + 1);
            if n == 0 {
                b"\r\n+EMBIND: 0\r\n\r\nOK\r\n".to_vec()
            } else {
                format!("+EMBIND: 1,\"{}\",{}\r\nOK\r\n", at::L2P, self.cid).into_bytes()
            }
        } else {
            b"\r\nOK\r\n".to_vec()
        };
        AtOutcome {
            lib_rc: 0,
            at_ret: 0,
            raw,
        }
    }

    fn sleep_ms(&self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

fn log_query(out: &AtOutcome) {
    sys::log_info(&format!(
        "EMBIND query: lib_rc={} at_res={} resp=\"{}\"",
        out.lib_rc,
        out.at_ret,
        out.text()
    ));
}

fn log_cycle(reason: &str, r: &CycleReport, cid: u32) {
    log_query(&r.query);
    match r.action {
        Action::Confirm => {
            sys::log_info(&format!(
                "EMBIND({}): already bound ({},{}) confirm only",
                reason,
                at::L2P,
                cid
            ));
        }
        Action::QueryFailed => {
            let why = match at::parse_query(&r.query, cid) {
                Query::Failed(w) => w,
                _ => String::new(),
            };
            sys::log_warn(&format!(
                "EMBIND({}): query failed ({}), no AT sent",
                reason, why
            ));
        }
        _ => {
            if let Some(u) = &r.unbind {
                sys::log_info(&format!(
                    "EMBIND({}): unbind arc={} (lib_rc={} at_res={}) resp=\"{}\"",
                    reason,
                    u.arc(),
                    u.lib_rc,
                    u.at_ret,
                    u.text()
                ));
            }
            if let Some(b) = &r.bind {
                sys::log_info(&format!(
                    "EMBIND({}): bind cid={} arc={} (lib_rc={} at_res={}) resp=\"{}\"",
                    reason,
                    cid,
                    b.arc(),
                    b.lib_rc,
                    b.at_ret,
                    b.text()
                ));
            }
            if let Some(q) = &r.requery {
                log_query(q);
            }
            match r.action {
                Action::Bind => sys::log_info(&format!(
                    "EMBIND({}): bind confirmed ({},{})",
                    reason,
                    at::L2P,
                    cid
                )),
                Action::BindUnconfirmed => {
                    let resp = r.requery.as_ref().map(AtOutcome::text).unwrap_or_default();
                    sys::log_warn(&format!(
                        "EMBIND({}): bind NOT confirmed (resp=\"{}\")",
                        reason, resp
                    ));
                }
                Action::Rebind => sys::log_info(&format!(
                    "EMBIND({}): rebind confirmed ({},{})",
                    reason,
                    at::L2P,
                    cid
                )),
                Action::RebindUnconfirmed => {
                    let resp = r.requery.as_ref().map(AtOutcome::text).unwrap_or_default();
                    sys::log_warn(&format!(
                        "EMBIND({}): rebind NOT confirmed (resp=\"{}\")",
                        reason, resp
                    ));
                }
                _ => {}
            }
        }
    }
}

/// 写状态文件（tmp+rename）并发 URC，与 2.3.0 顺序一致；失败只告警不影响循环。
fn persist(cfg: &Config, urc: &mut Urc, reason: &str, r: &CycleReport, bound: bool) {
    let rec = StateRecord {
        bound,
        cid: cfg.cid,
        last_why: reason.to_string(),
        last_action: r.action.label().to_string(),
        last_ts: sys::wall_secs(),
        last_lib_rc: r.last_lib_rc(),
        last_at_res: r.last_at_ret(),
    };
    if let Err(e) = state::write_atomic(&cfg.state_path, &rec) {
        sys::log_warn(&format!("write {}.tmp failed: {}", cfg.state_path, e));
    }
    let line = urc::format(r.last_lib_rc(), cfg.cid, bound, reason);
    sys::log_info(&format!("emit {}", line.trim_end()));
    if let Err(e) = urc.emit(&line) {
        sys::log_warn(&format!("emit {} failed: {}", cfg.urc_path, e));
    }
}

/// 守护：开机 `first` 秒后首检，之后已绑定每 `keepalive` 秒回读一次，未绑定按 15→30→60→120s 退避重试。
pub fn run() -> i32 {
    let cfg = Config::from_env();
    let s = &cfg.schedule;
    sys::log_open();
    sys::install_signal_handlers();
    let mut urc = Urc::open(&cfg.urc_path);

    let mipc = if cfg.dry_run {
        None
    } else {
        match Mipc::open(CLIENT_DAEMON) {
            Ok(m) => Some(m),
            Err(e) => {
                sys::log_err(&format!("mipc_init({}) failed, exit: {}", CLIENT_DAEMON, e));
                drop(urc);
                sys::log_close();
                return 1;
            }
        }
    };
    let client = if cfg.dry_run {
        "dry-run"
    } else {
        CLIENT_DAEMON
    };
    sys::log_info(&format!(
        "atproxy {} started: client={} ps_id=0x{:x} cid={} first={}s keepalive={}s retry={}s",
        VERSION, client, PS_ID, cfg.cid, s.first, s.keepalive, s.retry
    ));

    let dry = DryRun {
        queries: Cell::new(0),
        cid: cfg.cid,
    };
    let mut est = EnsureState::default();
    let mut bo = Backoff::new(s.retry, s.retry_max);
    let mut next_at = sys::monotonic_secs() + s.first;
    let mut reason = "startup";

    loop {
        if !sys::sleep_interruptible(next_at) {
            break;
        }
        let now = sys::monotonic_secs();
        let r = match &mipc {
            Some(m) => at::ensure_bound(&Live(m), cfg.cid, &mut est, now),
            None => at::ensure_bound(&dry, cfg.cid, &mut est, now),
        };
        log_cycle(reason, &r, cfg.cid);
        let bound = r.action.bound();
        persist(&cfg, &mut urc, reason, &r, bound);
        sched::after_cycle(bound, &mut bo);
        let delay = sched::next_delay(bound, &bo, s);
        sys::log_info(&format!(
            "EMBIND next check in {}s (bound={})",
            delay, bound as i32
        ));
        next_at = now + delay;
        reason = if bound { "keepalive" } else { "retry" };
    }

    sys::log_info("atproxy stopping");
    drop(mipc);
    drop(urc);
    sys::log_close();
    0
}

/// `atproxy status`：实时回读；MIPC 不可用或查询失败时回落到状态文件。退出码 0=已绑，1=未绑/未知。
pub fn cli_status() -> i32 {
    let cfg = Config::from_env();
    sys::log_open();
    let mut live: Option<AtOutcome> = None;
    if cfg.dry_run {
        live = Some(
            DryRun {
                queries: Cell::new(0),
                cid: cfg.cid,
            }
            .at("AT+EMBIND?"),
        );
    } else {
        match Mipc::open(CLIENT_CLI) {
            Ok(m) => live = Some(m.at("AT+EMBIND?")),
            Err(e) => sys::log_warn(&format!("mipc_init({}) failed: {}", CLIENT_CLI, e)),
        }
    }
    if let Some(out) = &live {
        log_query(out);
        if !matches!(at::parse_query(out, cfg.cid), Query::Failed(_)) {
            let bound = matches!(at::parse_query(out, cfg.cid), Query::Bound);
            println!(
                "bound={}, cid={}, source=live, why=live, version={}",
                bound as i32, cfg.cid, VERSION
            );
            sys::log_close();
            return if bound { 0 } else { 1 };
        }
    }
    let rc = match state::read(&cfg.state_path) {
        Some(r) => {
            println!(
                "bound={}, cid={}, source=state, why={}, ts={}, version={}",
                r.bound as i32, cfg.cid, r.last_why, r.last_ts, VERSION
            );
            if r.bound {
                0
            } else {
                1
            }
        }
        None => {
            println!("bound=0, cid={}, source=none, version={}", cfg.cid, VERSION);
            1
        }
    };
    sys::log_close();
    rc
}

/// `atproxy once`：立即跑一个周期（也会写状态文件、发 URC，与 2.3.0 一致）。退出码 0=已绑。
pub fn cli_once() -> i32 {
    let cfg = Config::from_env();
    sys::log_open();
    let mut urc = Urc::open(&cfg.urc_path);
    let now = sys::monotonic_secs();
    let mut est = EnsureState::default();
    let r = if cfg.dry_run {
        at::ensure_bound(
            &DryRun {
                queries: Cell::new(0),
                cid: cfg.cid,
            },
            cfg.cid,
            &mut est,
            now,
        )
    } else {
        match Mipc::open(CLIENT_CLI) {
            Ok(m) => at::ensure_bound(&Live(&m), cfg.cid, &mut est, now),
            Err(_) => {
                eprintln!("atproxy: mipc_init failed");
                drop(urc);
                sys::log_close();
                return 1;
            }
        }
    };
    log_cycle("once", &r, cfg.cid);
    let bound = r.action.bound();
    persist(&cfg, &mut urc, "once", &r, bound);
    drop(urc);
    sys::log_close();
    if bound {
        0
    } else {
        1
    }
}
