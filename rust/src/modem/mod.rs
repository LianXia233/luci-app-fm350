//! 模组状态查询与控制。
//!
//! 按职责切成五块，各自只依赖 [`crate::at`] 与 [`crate::config`]：
//!
//! | 子模块 | 职责 |
//! |---|---|
//! | [`info`] | 厂商 / 型号 / 固件 / IMEI / IMSI / ICCID / USB 模式 / SIM 槽 |
//! | [`signal`] | CSQ / CESQ / CEREG / COPS / GTCCINFO / GTCAINFO → 结构化信号 |
//! | [`band`] | GTCCINFO 的频段、带宽编码解码（三套编码）与 ARFCN 反推 |
//! | [`pdp`] | PDP 上下文状态、拨号、去激活、拨号前置体检 |
//! | [`cid`] | 数据 CID 自动识别（排除 IMS 承载、粘性复用已建数据 PDN） |
//! | [`bind`] | `AT+EMBIND` 数据通道绑定体检与改绑（决定数据给主机还是给模组自身） |
//! | [`lock`] | 锁频段 / 锁小区 / 制式优先级 / SIM / CFUN / USB 模式 |
//! | [`temp`] | 温度传感器 |
//!
//! 命令选型依据：
//!   - 《Fibocom FM350 AT Commands v2.2》标准命令（CSQ / CEREG / COPS /
//!     CGDCONT / CGACT / CGPADDR ...）；
//!   - 实机验证过的 FM350 扩展命令（`+GTACT` 锁制式频段、`+EMMCHLCK` 锁小区、
//!     `+GTCCINFO?` 邻区、`+GTSENRDTEMP=0` 温度、`+GTDNS` DNS）；
//!   - F22 原厂固件逆向得到的 MTK 工程命令 `+EMBIND`（`md1rom`
//!     0x16989c0 响应表，`M-CCMNI` / `M-RNDIS` / `M-MBIM` / `M-LHIF`
//!     四条 L2 通道，绑定由 D2RM 管理且随 RAT 变化）。详见 [`bind`]。
//!
//! 所有 IMEI / 串号写入类指令在 [`crate::at::guard`] 处拦截，
//! 只读查询（如 `AT+EGMREXT=0,7`）正常放行。

pub mod band;
pub mod bind;
pub mod cid;
pub mod info;
pub mod lock;
pub mod pdp;
pub mod signal;
pub mod temp;

use crate::at::queue::AtPriority;
use crate::at::{self, AtHandle, AtResult};
use crate::config::Config;

pub use band::{
    bandwidth_text, carrier_from_plmn, is_domestic_operator, lte_band_from_code,
    lte_band_from_earfcn, normalize_plmn, nr_band_from_arfcn, nr_band_from_code, operator_name,
    operator_nr_band_evidence, umts_band_from_code, Carrier,
};
pub use bind::{rebind_to_host, BindState};
pub use info::{info, ModemInfo};
pub use lock::{
    cell_info, lock_band, lock_cell, lock_status, rat_order, reboot, set_cfun, set_rat_order,
    set_sim_slot, set_usb_mode,
};
pub use pdp::{
    apply_auth, cgact_state, dial, hangup, pdp, set_apn, DialOutcome, PdpState, Readiness,
};
pub use signal::{signal, Signal};
pub use temp::{sensor_name, Temperature};

/// 通用 AT 执行：优先走 daemon 持有的独占端口。
///
/// 走 IMEI 守卫（[`crate::imei::guard_transparent`]）：未开启 `imei_write`
/// 时拦截写入形式，开启后放行，便于维护者经内部路径调试。
/// 对外透传路径（`/api/at`、CLI `at`）则是无条件拦截，二者不冲突。
/// 用户页面查询类命令：P2 Normal（见 `at::queue::AtPriority` 分级）。
pub fn run(at: &AtHandle, cfg: &Config, cmd: &str) -> AtResult<String> {
    run_as(at, AtPriority::Normal, cfg, cmd)
}

/// 显式指定优先级的命令下发（写操作 / 巡检按需取级，禁止一律最高）。
pub fn run_as(at: &AtHandle, prio: AtPriority, cfg: &Config, cmd: &str) -> AtResult<String> {
    crate::imei::guard_transparent(cmd, cfg)?;
    // 邮箱任务要求 'static：命令串拷贝进闭包（字符串极短，成本可忽略）
    let owned = cmd.to_string();
    at.run(prio, cfg, move |p, _| p.command(&owned))
}

/// 批量执行并把失败转成可读文本（供「原始命令回显」类接口使用）。
/// 用户页面查询类批量命令：P2 Normal。
pub fn run_list(at: &AtHandle, cfg: &Config, cmds: &[&str]) -> Vec<(String, String)> {
    run_list_as(at, AtPriority::Normal, cfg, cmds)
}

/// 显式优先级的批量命令。
pub fn run_list_as(
    at: &AtHandle,
    prio: AtPriority,
    cfg: &Config,
    cmds: &[&str],
) -> Vec<(String, String)> {
    cmds.iter()
        .map(|c| {
            let r = run_as(at, prio, cfg, c).unwrap_or_else(|e| format!("ERR: {}", e));
            (c.to_string(), r)
        })
        .collect()
}

/// 取响应中 `+XXX:` 后的字段（首个匹配行）。
pub fn f(resp: &str, prefix: &str) -> Vec<String> {
    at::fields(resp, prefix)
}

/// 综合状态（信息 + 信号 + PDP + 温度 + AT 通道）。
#[derive(Debug, serde::Serialize)]
pub struct Status {
    pub info: ModemInfo,
    pub signal: Signal,
    pub pdp: PdpState,
    pub temperature: Option<Temperature>,
    pub at_port: String,
    pub at_ready: bool,
    pub modem_present: bool,
    pub modem_state: String,
}

pub fn status(at: &AtHandle, cfg: &Config) -> Status {
    let ready = at
        .run(AtPriority::Normal, cfg, |p, _| p.command(at::at_cmd::AT))
        .is_ok();
    Status {
        info: info::info(at, cfg),
        signal: signal::signal(at, cfg),
        pdp: pdp::pdp(at, AtPriority::Normal, cfg),
        temperature: temp::temperature(at, cfg),
        at_port: cfg.at_port.clone(),
        at_ready: ready,
        modem_present: true,
        modem_state: "ready".into(),
    }
}

/// 写短信中心号码。
///
/// 号码会以 `AT+CSCA="<number>",<type>` 的形式拼进命令行，因此必须先做
/// 白名单校验：只允许可选的前导 `+` 与 1-20 位数字。否则一个带引号和
/// CRLF 的号码就能在 AT 口上追加任意指令。
pub fn set_sms_center(at: &AtHandle, cfg: &Config, number: &str) -> AtResult<String> {
    let n = number.trim();
    let digits = n.strip_prefix('+').unwrap_or(n);
    if digits.is_empty() || digits.len() > 20 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!(
            "短信中心号码『{}』非法：只允许可选的前导 + 与 1-20 位数字",
            number
        ));
    }
    run_as(at, AtPriority::High, cfg, &at::at_cmd::set_sms_center(n))
}

/// 读一次数据通道绑定方向（`AT+EMBIND?`）。
///
/// 与 [`status`] 分开是有意的：状态刷新是高频路径，而这半双工 AT 通道
/// 每多一条命令就多一次等待。只在两种时机调用它 ——
/// 拨号成功但接口拿不到地址，以及周期性巡检里低频抽查。
/// 返回 `None` 表示命令不可用，调用方按「方向未知」处理，**不要**当成
/// 「方向正确」。
pub fn bind_status(at: &AtHandle, cfg: &Config) -> Option<BindState> {
    bind::read(at, cfg)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 短信中心号码直接拼进 AT 指令，必须挡住引号 / 换行 / 非数字。
    #[test]
    fn sms_center_rejects_injection() {
        let at = AtHandle::new();
        let cfg = Config::default();
        for n in [
            "",
            "abc",
            "+",
            "10086\"\r\nAT+CFUN=0",
            "10086\nAT+CFUN=0",
            "123456789012345678901",
        ] {
            assert!(set_sms_center(&at, &cfg, n).is_err(), "应拒绝: {:?}", n);
        }
    }
}
