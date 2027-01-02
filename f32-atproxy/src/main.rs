//! atproxy 3.0.1 —— FM350 AP 域 M-RNDIS 通道“确保绑定”守护（Rust 重写自 atproxy 2.3.0）。
//!
//! 由 AP 域进程经 `libmipc_api.so` 的 `mipc_sys_at_sync()` 在 MD 域内部下发
//! `AT+EMBIND=1,"M-RNDIS",<cid>`（主机侧发同一条 AT 只翻标志位，不生效）。
//! 二进制动态链接固件自带的 musl libc.so 与 libmipc_api.so / libmipc_msg.so（依赖面同 2.3.0；
//! 静态 musl 的 dlopen 只是 stub，不能运行时加载）。
//!
//! 与 2.3.0 的契约保持不变：`atproxy`(守护) / `-V` / `-h` / `status` / `once`，
//! syslog ident `atproxy`、状态文件 `/tmp/atproxy.state`、URC `+GTEMBIND:` → `/dev/ttyGS1`，
//! 守护客户端名 `pciot`（ttyCMIPC12），CLI 客户端名 `fibo_framework_v2`（ttyCMIPC13），ps_id=0x10。
//!
//! 语义修正（相对 2.3.0）：
//! * **只在回读成功且显示 cid 未绑时才下发 bind**；查询失败（MIPC 瞬时错误、MD 无应答）不下发任何 AT，
//!   绝不再像 2.3.0 那样“查询失败也解绑→重绑”——那会拆掉 MD 域 D2RM 的自动绑定。
//! * 绑定表为空（`AT+EMBIND?` 只回 OK）是合法的“未绑定”，不是查询失败。
//! * 调度用 CLOCK_MONOTONIC，不再用会被 NTP/手工跳变打乱的 `time()`。
//! * 保留受限的“解绑→500ms→重绑”兜底：仅当连续 N 次下发 bind 仍未确认时触发，且带冷却时间。
//!
//! 红线：只管绑定不拨号（不下发 CGDCONT / APN / 任何 IMEI 命令）。

// Windows 开发机上守护层（唯一消费者）不编译，纯逻辑模块的 pub 项会触发 dead_code；
// 目标平台（aarch64 musl）上该属性不生效，仍按 -D warnings 严格检查。
#![cfg_attr(not(unix), allow(dead_code))]

mod at;
mod sched;
mod state;

#[cfg(unix)]
mod daemon;
#[cfg(not(unix))]
mod daemon {
    // 非 unix 主机（Windows 开发机）只保证可编译、可跑纯逻辑单测。
    pub fn run() -> i32 {
        eprintln!("atproxy: unix only");
        1
    }
    pub fn cli_status() -> i32 {
        1
    }
    pub fn cli_once() -> i32 {
        1
    }
}
#[cfg(unix)]
mod ffi;
#[cfg(unix)]
mod mipc;
#[cfg(unix)]
mod sys;
#[cfg(unix)]
mod urc;

pub const VERSION: &str = "3.0.1";

const USAGE: &str = "atproxy 3.0.1 -- FM350 AP-side M-RNDIS ensure-bound daemon (MIPC)\n\
  atproxy            run daemon (20s first check, 120s keepalive, 15s..120s retry)\n\
  atproxy -V         print version\n\
  atproxy status     live AT+EMBIND? readback (falls back to /tmp/atproxy.state), print bound/cid\n\
  atproxy once       run one ensure-bound cycle now\n\
  atproxy -h         this help\n\
env: ATPROXY_FIRST/KEEPALIVE/RETRY (seconds), ATPROXY_CID (default 1), ATPROXY_DRY_RUN=1 (no MIPC)";

fn main() {
    let args: Vec<String> = std::env::args().collect();
    std::process::exit(cli(&args));
}

fn cli(args: &[String]) -> i32 {
    let arg = args.get(1).map(String::as_str).unwrap_or("");
    match arg {
        "" => daemon::run(),
        "-V" | "--version" => {
            println!("atproxy {}", VERSION);
            0
        }
        "-h" | "--help" => {
            println!("{}", USAGE);
            0
        }
        "status" => daemon::cli_status(),
        "once" => daemon::cli_once(),
        _ => {
            println!("{}", USAGE);
            2
        }
    }
}
