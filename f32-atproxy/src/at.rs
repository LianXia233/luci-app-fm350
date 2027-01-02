//! EMBIND 回读解析与“确保绑定”决策——纯逻辑，不碰 FFI/文件/时钟，全部可单测。
//!
//! 2.3.0 的问题在这里被修正：
//! * 它只要 `AT+EMBIND?` 没给出“已绑”的结论（包括 MIPC 本身出错）就下发 解绑→重绑；
//!   现在只有回读**成功且显示未绑**才下发 bind，查询失败一律不动 MD。
//! * 它把“绑定表为空（只回 OK）”当成查询失败；现在这是合法的 `Empty`。
//! * 它靠 `strstr("M-RNDIS")` 后面跟个非零数字判定“已绑”（把 cid 当状态位）；
//!   现在按 `+EMBIND: <state>,"<L2P>",<cid>` 严格判定 state==1 && L2P==M-RNDIS && cid==目标。

pub const L2P: &str = "M-RNDIS";

/// `mipc_sys_at_sync` 的一次结果（对应 2.3.0 日志里的 lib_rc / at_res / resp）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtOutcome {
    /// `mipc_sys_at_sync()` 的返回值，0 表示 MIPC 层成功
    pub lib_rc: i32,
    /// `mipc_sys_at_struct.at_ret`，MD 侧 AT 结果码，0 表示 OK
    pub at_ret: i32,
    /// `mipc_sys_at_struct.at_res[]` 原始文本（截到第一个 NUL）
    pub raw: Vec<u8>,
}

impl AtOutcome {
    /// 日志用单行：可打印字符保留，CR/LF 折成空格，最多 511 字节（与 2.3.0 一致）。
    pub fn text(&self) -> String {
        sanitize(&self.raw)
    }

    /// 2.3.0 日志里的 `arc`：lib_rc 非零取 lib_rc，否则取 at_ret。
    pub fn arc(&self) -> i32 {
        if self.lib_rc != 0 {
            self.lib_rc
        } else {
            self.at_ret
        }
    }
}

/// 与 2.3.0 相同的响应清洗：0x20..=0x7e 保留，CR/LF → 空格，其余控制字符丢弃，首个 NUL 截断。
pub fn sanitize(raw: &[u8]) -> String {
    let mut out: Vec<u8> = Vec::with_capacity(raw.len().min(511));
    for &b in raw {
        if out.len() >= 511 {
            break;
        }
        match b {
            0 => break,
            b'\r' | b'\n' => out.push(b' '),
            0x20..=0x7e => out.push(b),
            _ => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `AT+EMBIND?` 回读中的一条绑定：`+EMBIND: <state>,"<L2P>",<cid>`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmbindEntry {
    pub state: i32,
    pub l2p: String,
    pub cid: u32,
}

/// 回读结论。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Query {
    /// 目标 cid 已绑定到 M-RNDIS
    Bound,
    /// 应答正常，但没有任何 `+EMBIND:` 条目（绑定表为空，只回 OK）
    Empty,
    /// 应答正常，有条目，但目标 cid 未绑到 M-RNDIS
    NotBound(Vec<EmbindEntry>),
    /// 查询本身失败（lib_rc/at_ret 非零、回 ERROR、条目畸形）——不得据此下发任何 AT
    Failed(String),
}

/// 解析一行 `+EMBIND: ...`；格式不符返回 `None`。
pub fn parse_embind_line(line: &str) -> Option<EmbindEntry> {
    let body = line.trim().strip_prefix("+EMBIND:")?.trim();
    if body.starts_with('(') {
        // `AT+EMBIND=?` 的测试命令格式 (0,1),(...)，不是绑定表
        return None;
    }
    let mut it = body.split(',');
    let state = it.next()?.trim().parse::<i32>().ok()?;
    // L2P 字段必须带引号（`+EMBIND: <state>,"<L2P>",<cid>`）；不带引号的畸形行（如
    // `+EMBIND: 1,M-RNDIS,1`）会被当成"已绑"而跳过 bind，按文档格式拒绝（codex review P2）。
    let l2p_field = it.next()?.trim();
    let l2p = match l2p_field
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
    {
        Some(inner) if !inner.is_empty() => inner.trim().to_ascii_uppercase(),
        _ => return None,
    };
    let cid = it.next()?.trim().parse::<u32>().ok()?;
    Some(EmbindEntry { state, l2p, cid })
}

/// F32 的短响应：`+EMBIND: <state>`，只有状态码、没有 L2P/cid（未绑定时实测回 `+EMBIND: 0`）。
/// 不是短响应返回 `None`。
pub fn parse_embind_state_only(line: &str) -> Option<i32> {
    let body = line.trim().strip_prefix("+EMBIND:")?.trim();
    if body.is_empty() || body.contains(',') || body.starts_with('(') {
        return None;
    }
    body.parse::<i32>().ok()
}

/// 把一次 `AT+EMBIND?` 的结果归类。
pub fn parse_query(out: &AtOutcome, cid: u32) -> Query {
    if out.lib_rc != 0 || out.at_ret != 0 {
        return Query::Failed(format!("lib_rc={} at_ret={}", out.lib_rc, out.at_ret));
    }
    let text = String::from_utf8_lossy(&out.raw).into_owned();
    let mut entries: Vec<EmbindEntry> = Vec::new();
    let mut state_only: Option<i32> = None;
    let mut malformed = false;
    for line in text.split(['\r', '\n']) {
        let l = line.trim();
        if l == "ERROR" {
            return Query::Failed("ERROR in response".into());
        }
        if l.starts_with("+EMBIND:") {
            if let Some(e) = parse_embind_line(l) {
                entries.push(e);
            } else if let Some(s) = parse_embind_state_only(l) {
                state_only = Some(s);
            } else {
                malformed = true;
            }
        }
    }
    if entries.is_empty() {
        if malformed {
            return Query::Failed("malformed +EMBIND line".into());
        }
        if let Some(s) = state_only {
            // 2.3.0 的实机经验：F32 绑定表为空时回 `+EMBIND: 0`（短响应），这是合法的“未绑”，
            // 必须走正常 bind；把它当查询失败会让守护永远不绑。裸的非零状态码语义不明，
            // 既不能确认目标 cid 已绑，也不该据此下发任何 AT。
            return if s == 0 {
                Query::NotBound(Vec::new())
            } else {
                Query::Failed(format!("state-only +EMBIND: {}", s))
            };
        }
        return Query::Empty;
    }
    if entries
        .iter()
        .any(|e| e.state == 1 && e.l2p == L2P && e.cid == cid)
    {
        Query::Bound
    } else {
        Query::NotBound(entries)
    }
}

/// 一次 ensure-bound 周期的结论（写入状态文件的 `last_action`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// 回读已绑定，未下发任何 AT（2.3.0 同名）
    Confirm,
    /// 下发 bind 并回读确认（新增；2.3.0 此情形也叫 "rebind"）
    Bind,
    /// 下发 bind 但回读未确认（新增；2.3.0 叫 "rebind-unconfirmed"）
    BindUnconfirmed,
    /// 走了受限兜底 解绑→500ms→重绑 并确认（2.3.0 同名）
    Rebind,
    /// 走了受限兜底 解绑→500ms→重绑 但未确认（2.3.0 同名）
    RebindUnconfirmed,
    /// 查询失败，未下发任何 AT（新增）
    QueryFailed,
}

impl Action {
    pub fn label(self) -> &'static str {
        match self {
            Action::Confirm => "confirm",
            Action::Bind => "bind",
            Action::BindUnconfirmed => "bind-unconfirmed",
            Action::Rebind => "rebind",
            Action::RebindUnconfirmed => "rebind-unconfirmed",
            Action::QueryFailed => "query-failed",
        }
    }

    /// 周期结束时目标 cid 是否处于已绑定状态。
    pub fn bound(self) -> bool {
        matches!(self, Action::Confirm | Action::Bind | Action::Rebind)
    }
}

/// AT 通路抽象：守护用 MIPC 实现，单测用脚本化的假实现。
pub trait Transport {
    fn at(&self, cmd: &str) -> AtOutcome;
    fn sleep_ms(&self, ms: u64);
}

/// 跨周期计数：连续“下发未确认”的次数与上次兜底的时间，用于限制 解绑→重绑 的触发。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EnsureState {
    pub consecutive_unconfirmed: u32,
    pub last_arc_at: Option<u64>,
}

/// 连续多少次下发 bind 未确认后才允许走一次 解绑→重绑 兜底。
pub const ARC_THRESHOLD: u32 = 3;
/// 两次兜底之间的最小间隔（秒）。
pub const ARC_COOLDOWN_SECS: u64 = 600;
/// 下发 AT 后等待 MD 侧生效的时间（与 2.3.0 一致）。
pub const SETTLE_MS: u64 = 500;

/// 一次周期的完整报告，供守护层按 2.3.0 的日志格式输出。
#[derive(Debug, Clone)]
pub struct CycleReport {
    pub action: Action,
    pub query: AtOutcome,
    pub unbind: Option<AtOutcome>,
    pub bind: Option<AtOutcome>,
    pub requery: Option<AtOutcome>,
}

impl CycleReport {
    /// URC `+GTEMBIND: rc=` 用的 rc：最后一次 AT 调用的 lib_rc（与 2.3.0 一致）。
    pub fn last_lib_rc(&self) -> i32 {
        self.requery
            .as_ref()
            .or(self.bind.as_ref())
            .unwrap_or(&self.query)
            .lib_rc
    }

    pub fn last_at_ret(&self) -> i32 {
        self.requery
            .as_ref()
            .or(self.bind.as_ref())
            .unwrap_or(&self.query)
            .at_ret
    }
}

pub fn bind_cmd(cid: u32) -> String {
    format!("AT+EMBIND=1,\"{}\",{}", L2P, cid)
}

pub fn unbind_cmd(cid: u32) -> String {
    format!("AT+EMBIND=0,\"{}\",{}", L2P, cid)
}

/// 执行一个 ensure-bound 周期。
///
/// 1. 回读 `AT+EMBIND?`：已绑 → `Confirm`；查询失败 → `QueryFailed`（不发任何 AT）。
/// 2. 未绑（含空表）→ 视计数决定是否先 解绑（受限兜底），再下发 bind，等待 SETTLE_MS 后回读确认。
pub fn ensure_bound(t: &dyn Transport, cid: u32, st: &mut EnsureState, now: u64) -> CycleReport {
    let query = t.at("AT+EMBIND?");
    match parse_query(&query, cid) {
        Query::Bound => {
            st.consecutive_unconfirmed = 0;
            return CycleReport {
                action: Action::Confirm,
                query,
                unbind: None,
                bind: None,
                requery: None,
            };
        }
        Query::Failed(_) => {
            return CycleReport {
                action: Action::QueryFailed,
                query,
                unbind: None,
                bind: None,
                requery: None,
            };
        }
        Query::Empty | Query::NotBound(_) => {}
    }

    let use_arc = st.consecutive_unconfirmed >= ARC_THRESHOLD
        && st
            .last_arc_at
            .is_none_or(|last| now.saturating_sub(last) >= ARC_COOLDOWN_SECS);
    let unbind = if use_arc {
        st.last_arc_at = Some(now);
        let out = t.at(&unbind_cmd(cid));
        t.sleep_ms(SETTLE_MS);
        Some(out)
    } else {
        None
    };

    let bind = t.at(&bind_cmd(cid));
    t.sleep_ms(SETTLE_MS);
    let requery = t.at("AT+EMBIND?");
    let confirmed = matches!(parse_query(&requery, cid), Query::Bound);
    let action = match (use_arc, confirmed) {
        (false, true) => Action::Bind,
        (false, false) => Action::BindUnconfirmed,
        (true, true) => Action::Rebind,
        (true, false) => Action::RebindUnconfirmed,
    };
    if confirmed {
        st.consecutive_unconfirmed = 0;
    } else {
        st.consecutive_unconfirmed = st.consecutive_unconfirmed.saturating_add(1);
    }
    CycleReport {
        action,
        query,
        unbind,
        bind: Some(bind),
        requery: Some(requery),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn ok(text: &str) -> AtOutcome {
        AtOutcome {
            lib_rc: 0,
            at_ret: 0,
            raw: text.as_bytes().to_vec(),
        }
    }

    fn fail(lib_rc: i32, at_ret: i32) -> AtOutcome {
        AtOutcome {
            lib_rc,
            at_ret,
            raw: vec![],
        }
    }

    /// 脚本化假通路：按顺序返回预设应答，并记录收到的命令。
    struct Script {
        answers: RefCell<Vec<AtOutcome>>,
        sent: RefCell<Vec<String>>,
        slept: RefCell<Vec<u64>>,
    }

    impl Script {
        fn new(answers: Vec<AtOutcome>) -> Self {
            Script {
                answers: RefCell::new(answers),
                sent: RefCell::new(Vec::new()),
                slept: RefCell::new(Vec::new()),
            }
        }
    }

    impl Transport for Script {
        fn at(&self, cmd: &str) -> AtOutcome {
            self.sent.borrow_mut().push(cmd.to_string());
            // 按顺序消费：脚本的第一条应答对应第一条命令
            let mut answers = self.answers.borrow_mut();
            if answers.is_empty() {
                return fail(-1, -1);
            }
            answers.remove(0)
        }
        fn sleep_ms(&self, ms: u64) {
            self.slept.borrow_mut().push(ms);
        }
    }

    #[test]
    fn sanitize_matches_2_3_0_rules() {
        assert_eq!(
            sanitize(b"\r\n+EMBIND: 1,\"M-RNDIS\",1\r\n\r\nOK\r\n\x01\x7f"),
            "  +EMBIND: 1,\"M-RNDIS\",1    OK  "
        );
        assert_eq!(sanitize(b"abc\0def"), "abc");
        assert_eq!(sanitize(&vec![b'x'; 2000]).len(), 511);
    }

    #[test]
    fn parse_line_strict() {
        assert_eq!(
            parse_embind_line("+EMBIND: 1,\"M-RNDIS\",1"),
            Some(EmbindEntry {
                state: 1,
                l2p: "M-RNDIS".into(),
                cid: 1
            })
        );
        assert_eq!(
            parse_embind_line("  +EMBIND: 0, \"m-ccmni\" ,7 "),
            Some(EmbindEntry {
                state: 0,
                l2p: "M-CCMNI".into(),
                cid: 7
            })
        );
        // 多出的尾字段（rat 等）容忍
        assert!(parse_embind_line("+EMBIND: 1,\"M-RNDIS\",1,2").is_some());
        // L2P 必须带引号：不带引号 / 引号不成对 / 引号内为空 都算畸形（codex review P2）
        assert!(parse_embind_line("+EMBIND: 1,M-RNDIS,1").is_none());
        assert!(parse_embind_line("+EMBIND: 1,\"M-RNDIS,1").is_none());
        assert!(parse_embind_line("+EMBIND: 1,\"\",1").is_none());
        // 测试命令格式 / 垃圾
        assert!(parse_embind_line("+EMBIND: (0,1),(list of supported <L2P>s),(1-16)").is_none());
        assert!(parse_embind_line("OK").is_none());
        assert!(parse_embind_line("+EMBIND: abc").is_none());
    }

    #[test]
    fn query_classification() {
        assert_eq!(
            parse_query(&ok("\r\n+EMBIND: 1,\"M-RNDIS\",1\r\n\r\nOK\r\n"), 1),
            Query::Bound
        );
        assert_eq!(parse_query(&ok("\r\nOK\r\n"), 1), Query::Empty);
        assert_eq!(parse_query(&ok(""), 1), Query::Empty);
        // 绑在别的 cid / 别的 L2P / state=0 都不算已绑
        assert!(matches!(
            parse_query(&ok("+EMBIND: 1,\"M-RNDIS\",2\r\nOK"), 1),
            Query::NotBound(_)
        ));
        assert!(matches!(
            parse_query(&ok("+EMBIND: 1,\"M-CCMNI\",1\r\nOK"), 1),
            Query::NotBound(_)
        ));
        assert!(matches!(
            parse_query(&ok("+EMBIND: 0,\"M-RNDIS\",1\r\nOK"), 1),
            Query::NotBound(_)
        ));
        // 2.3.0 会把这条误判为“已绑”：它只看 M-RNDIS 后面是不是非零数字
        assert!(matches!(
            parse_query(&ok("+EMBIND: 0,\"M-RNDIS\",1\r\nOK"), 1),
            Query::NotBound(_)
        ));
        // 查询本身失败
        assert!(matches!(parse_query(&fail(5, 0), 1), Query::Failed(_)));
        assert!(matches!(
            parse_query(&fail(0, 0xfa00041), 1),
            Query::Failed(_)
        ));
        assert!(matches!(
            parse_query(&ok("\r\nERROR\r\n"), 1),
            Query::Failed(_)
        ));
        assert!(matches!(
            parse_query(&ok("+EMBIND: garbage\r\nOK"), 1),
            Query::Failed(_)
        ));
        // 不带引号 L2P 的行按畸形整包处理，不能被当成"已绑"
        assert!(matches!(
            parse_query(&ok("+EMBIND: 1,M-RNDIS,1\r\nOK"), 1),
            Query::Failed(_)
        ));
        // F32 实机短响应：绑定表为空时只回 `+EMBIND: 0`（没有 L2P/cid）——合法的“未绑”
        assert_eq!(
            parse_query(&ok("\r\n+EMBIND: 0\r\n\r\nOK\r\n"), 1),
            Query::NotBound(Vec::new())
        );
        // 裸的非零状态码语义不明：不能确认已绑，也不据此下发任何 AT
        assert!(matches!(
            parse_query(&ok("+EMBIND: 1\r\nOK"), 1),
            Query::Failed(_)
        ));
    }

    #[test]
    fn state_only_line_parser() {
        assert_eq!(parse_embind_state_only("+EMBIND: 0"), Some(0));
        assert_eq!(parse_embind_state_only("  +EMBIND: 2 "), Some(2));
        assert!(parse_embind_state_only("+EMBIND: 1,\"M-RNDIS\",1").is_none());
        assert!(parse_embind_state_only("+EMBIND: (0,1)").is_none());
        assert!(parse_embind_state_only("+EMBIND: ").is_none());
        assert!(parse_embind_state_only("OK").is_none());
    }

    #[test]
    fn f32_short_unbound_response_binds_then_confirms() {
        // 2.3.0 的实机记录：F32 未绑定时 `AT+EMBIND?` 只回 `+EMBIND: 0`。
        // 3.0.0 曾把它判成“回包畸形 → 查询失败”，守护将永远不会下发 bind。
        let t = Script::new(vec![
            ok("\r\n+EMBIND: 0\r\n\r\nOK\r\n"),
            ok(""),
            ok("\r\n+EMBIND: 1,\"M-RNDIS\",1\r\n\r\nOK\r\n"),
        ]);
        let mut st = EnsureState::default();
        let r = ensure_bound(&t, 1, &mut st, 0);
        assert_eq!(r.action, Action::Bind);
        assert_eq!(
            *t.sent.borrow(),
            vec![
                "AT+EMBIND?".to_string(),
                "AT+EMBIND=1,\"M-RNDIS\",1".to_string(),
                "AT+EMBIND?".to_string()
            ]
        );
        assert!(r.unbind.is_none());
        assert_eq!(st.consecutive_unconfirmed, 0);
    }

    #[test]
    fn state_only_nonzero_sends_nothing() {
        let t = Script::new(vec![ok("+EMBIND: 1\r\nOK")]);
        let mut st = EnsureState {
            consecutive_unconfirmed: 99,
            last_arc_at: None,
        };
        let r = ensure_bound(&t, 1, &mut st, 0);
        assert_eq!(r.action, Action::QueryFailed);
        assert_eq!(*t.sent.borrow(), vec!["AT+EMBIND?".to_string()]);
        assert!(t.slept.borrow().is_empty());
    }

    #[test]
    fn already_bound_sends_only_the_query() {
        let t = Script::new(vec![ok("+EMBIND: 1,\"M-RNDIS\",1\r\nOK")]);
        let mut st = EnsureState::default();
        let r = ensure_bound(&t, 1, &mut st, 0);
        assert_eq!(r.action, Action::Confirm);
        assert_eq!(*t.sent.borrow(), vec!["AT+EMBIND?".to_string()]);
        assert!(t.slept.borrow().is_empty());
    }

    #[test]
    fn query_failure_never_touches_the_modem() {
        // 2.3.0 在这里会解绑再重绑；现在必须一条写命令都不发
        for ans in [fail(-1, 0), fail(0, 0xfa00041), ok("\r\nERROR\r\n")] {
            let t = Script::new(vec![ans]);
            let mut st = EnsureState {
                consecutive_unconfirmed: 99,
                last_arc_at: None,
            };
            let r = ensure_bound(&t, 1, &mut st, 0);
            assert_eq!(r.action, Action::QueryFailed);
            assert_eq!(*t.sent.borrow(), vec!["AT+EMBIND?".to_string()]);
            assert_eq!(st.consecutive_unconfirmed, 99, "查询失败不计入未确认");
        }
    }

    #[test]
    fn empty_table_binds_then_confirms() {
        let t = Script::new(vec![
            ok("\r\nOK\r\n"),
            ok(""),
            ok("+EMBIND: 1,\"M-RNDIS\",1\r\nOK"),
        ]);
        let mut st = EnsureState::default();
        let r = ensure_bound(&t, 1, &mut st, 0);
        assert_eq!(r.action, Action::Bind);
        assert_eq!(
            *t.sent.borrow(),
            vec![
                "AT+EMBIND?".to_string(),
                "AT+EMBIND=1,\"M-RNDIS\",1".to_string(),
                "AT+EMBIND?".to_string()
            ]
        );
        assert_eq!(*t.slept.borrow(), vec![500]);
        assert!(r.unbind.is_none());
        assert_eq!(st.consecutive_unconfirmed, 0);
    }

    #[test]
    fn unconfirmed_bind_backs_off_and_only_then_uses_the_arc() {
        let answers = |n: usize| {
            let mut v = Vec::new();
            for _ in 0..n {
                v.push(ok("\r\nOK\r\n")); // 未绑
                v.push(ok("")); // bind 本身的回包
                v.push(ok("\r\nOK\r\n")); // 回读仍未确认
            }
            v
        };
        let mut st = EnsureState::default();
        // 第 1..3 次：只 bind，不解绑
        for i in 1..=3 {
            let t = Script::new(answers(1));
            let r = ensure_bound(&t, 1, &mut st, 1000);
            assert_eq!(r.action, Action::BindUnconfirmed, "round {}", i);
            assert!(r.unbind.is_none(), "round {} must not unbind", i);
            assert_eq!(st.consecutive_unconfirmed, i);
        }
        // 第 4 次：达到阈值 → 解绑→500ms→重绑→500ms→回读，仍未确认
        let t = Script::new(answers(1));
        let r = ensure_bound(&t, 1, &mut st, 1000);
        assert_eq!(r.action, Action::RebindUnconfirmed);
        assert!(r.unbind.is_some());
        assert_eq!(
            *t.sent.borrow(),
            vec![
                "AT+EMBIND?".to_string(),
                "AT+EMBIND=0,\"M-RNDIS\",1".to_string(),
                "AT+EMBIND=1,\"M-RNDIS\",1".to_string(),
                "AT+EMBIND?".to_string()
            ]
        );
        assert_eq!(*t.slept.borrow(), vec![500, 500]);
        // 冷却期内（600s）即使再达阈值也不再用兜底
        let t = Script::new(answers(1));
        let r = ensure_bound(&t, 1, &mut st, 1000 + ARC_COOLDOWN_SECS - 1);
        assert_eq!(r.action, Action::BindUnconfirmed);
        assert!(r.unbind.is_none());
        // 冷却期满后可用，且这次确认成功 → Rebind，计数清零
        let t = Script::new(vec![
            ok("\r\nOK\r\n"),
            ok(""),
            ok(""),
            ok("+EMBIND: 1,\"M-RNDIS\",1\r\nOK"),
        ]);
        let r = ensure_bound(&t, 1, &mut st, 1000 + ARC_COOLDOWN_SECS);
        assert_eq!(r.action, Action::Rebind);
        assert!(r.unbind.is_some());
        assert_eq!(st.consecutive_unconfirmed, 0);
    }

    #[test]
    fn bound_after_confirm_resets_counter() {
        let mut st = EnsureState {
            consecutive_unconfirmed: 5,
            last_arc_at: Some(9),
        };
        let t = Script::new(vec![ok("+EMBIND: 1,\"M-RNDIS\",1")]);
        assert_eq!(ensure_bound(&t, 1, &mut st, 50).action, Action::Confirm);
        assert_eq!(st.consecutive_unconfirmed, 0);
    }

    #[test]
    fn report_rc_follows_last_call() {
        let t = Script::new(vec![ok("OK"), fail(7, 0), ok("+EMBIND: 1,\"M-RNDIS\",1")]);
        let mut st = EnsureState::default();
        let r = ensure_bound(&t, 1, &mut st, 0);
        assert_eq!(r.action, Action::Bind);
        assert_eq!(r.last_lib_rc(), 0, "最后一次调用是回读");
        assert_eq!(r.bind.as_ref().unwrap().arc(), 7);
    }
}
