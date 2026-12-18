//! IMEI / 串号读写。
//!
//! 功能范围：
//!   - 读取：始终可用（`AT+EGMREXT=0,7`），用于展示与备份；
//! - 写入 / 更换：高风险不可逆操作，需同时满足三个准入条件：① UCI
//!   `fm350.main.imei_write` 为 1（默认 0）；② 调用方显式传入
//!   `confirm = true`；③ 目标值为 15 位纯数字（[`valid_format`] 格式校验）。
//!   此外会做 Luhn 校验，但**仅作为风险提示返回 warning，不阻断写入**
//!   （部分厂商 IMEI 不严格符合 Luhn 校验位规则）。
//!   下发前会自动读取并备份当前 IMEI 到 `/etc/fm350/imei.backup`。
//!
//! 命令出处：`AT+EGMREXT` **未被 Fibocom FM350 AT 手册（v2.2 / V2.10）收录**，
//! 属社区与实机验证可用的扩展命令。字面量集中在 [`crate::at::at_cmd`]。
//!
//! 安全边界：写入仅在本模块内构造命令，**不经过通用 AT 透传路径**，以免被误触发。
//! 拦截分两级：`/api/at` 与 CLI `at` 由 [`crate::at::is_imei_write`] **无条件**
//! 拦截全部 IMEI / 串号写形式；`modem` 模块内部 `run()` 则走 [`guard_transparent`]，
//! 在 `imei_write` 未开启时拦截。
//!
//! ## 为什么这里不走 [`crate::log`]
//!
//! 写入 IMEI 是审计级操作，原实现用 `logger -t fm350d` 把痕迹落进**系统日志**
//! （daemon 重启后仍可追溯），而 [`crate::log`] 只写 stderr。为保持行为等价，
//! 本模块继续走 `logger`。

use std::fs;
use std::process::Command;

use crate::at::queue::AtPriority;
use crate::at::{self, at_cmd, AtHandle, AtResult};
use crate::config::Config;

const BACKUP_DIR: &str = "/etc/fm350";
const BACKUP_FILE: &str = "/etc/fm350/imei.backup";

#[derive(Debug, serde::Serialize)]
pub struct ImeiState {
    pub imei: String,
    pub write_enabled: bool,
    pub backup: Option<String>,
}

/// Luhn 校验（IMEI 第 15 位为校验位）。
pub fn luhn_ok(imei: &str) -> bool {
    let digits: Vec<u32> = match imei.chars().map(|c| c.to_digit(10)).collect() {
        Some(v) => v,
        None => return false,
    };
    if digits.len() != 15 {
        return false;
    }
    let mut sum = 0u32;
    for (i, d) in digits.iter().enumerate() {
        // 从右往左第 2 位起，每隔一位乘 2
        if (14 - i) % 2 == 1 {
            let mut v = d * 2;
            if v > 9 {
                v -= 9;
            }
            sum += v;
        } else {
            sum += *d;
        }
    }
    sum.is_multiple_of(10)
}

/// 格式校验：15 位数字。Luhn 校验作为提示（部分厂商 IMEI 不严格符合）。
pub fn valid_format(imei: &str) -> bool {
    imei.len() == 15 && imei.chars().all(|c| c.is_ascii_digit())
}

/// 读取 +EGMREXT 的原始值（引号内内容，可能为空串）。
///
/// 与 [`read_raw`] 的区别：空 IMEI 在维修场景是真实存在的状态
/// （这正是最需要写入的模组），备份路径必须能读到「明确的空」，
/// 不能把空值当解析失败 —— 否则空 IMEI 模组永远无法写入。
/// 响应里没有 +EGMREXT 行也找不到 15 位数字时才报错（带原始响应）。
fn read_raw_text(at: &AtHandle, cfg: &Config) -> AtResult<String> {
    let r = at.run(AtPriority::Normal, cfg, |p, _| {
        p.command(at_cmd::EGMREXT_READ_IMEI)
    })?;
    // 响应形如：+EGMREXT: "861234567890123"
    let mut saw_ext = false;
    for line in r.lines() {
        let l = line.trim();
        if l.starts_with("+EGMREXT") {
            saw_ext = true;
            if let Some(pos) = l.find(':') {
                let v = l[pos + 1..].trim().trim_matches('"').to_string();
                if !v.is_empty() {
                    return Ok(v);
                }
            }
        }
    }
    // 退路：直接取首个 15 位数字串
    for line in r.lines() {
        for tok in line.split(|c: char| !c.is_ascii_digit()) {
            if tok.len() == 15 {
                return Ok(tok.to_string());
            }
        }
    }
    if saw_ext {
        // 模组明确应答了 +EGMREXT: "" —— 空值是合法状态，如实返回
        return Ok(String::new());
    }
    Err(format!(
        "未能解析 IMEI，原始响应: {}",
        r.replace('\n', " | ")
    ))
}

/// 读取当前 IMEI（只读，始终允许）。模组未写入 IMEI 时返回明确错误。
pub fn read_raw(at: &AtHandle, cfg: &Config) -> AtResult<String> {
    let v = read_raw_text(at, cfg)?;
    if v.is_empty() {
        Err("模组未写入 IMEI（+EGMREXT: \"\"）".to_string())
    } else {
        Ok(v)
    }
}

/// 读取状态（IMEI + 写入开关 + 已有备份）。
pub fn state(at: &AtHandle, cfg: &Config) -> ImeiState {
    ImeiState {
        imei: read_raw(at, cfg).unwrap_or_default(),
        write_enabled: cfg.imei_write,
        backup: fs::read_to_string(BACKUP_FILE).ok(),
    }
}

/// 审计日志：落系统日志（见模块头说明）。
fn audit(msg: &str) {
    let _ = Command::new("logger").args(["-t", "fm350d", msg]).status();
}

/// 备份当前 IMEI 到 `/etc/fm350/imei.backup`。
///
/// 当前值为空同样合法（空 IMEI 正是维修写入场景，备份空值本身就是
/// 有效的状态记录）；只有模组完全无响应/响应无法识别才报错。
pub fn backup(at: &AtHandle, cfg: &Config) -> AtResult<String> {
    let current = read_raw_text(at, cfg)?;
    let _ = fs::create_dir_all(BACKUP_DIR);
    let payload = serde_json::json!({
        "imei": current,
        "note": if current.is_empty() {
            "写入前的备份：原值为空（模组出厂/维修状态）"
        } else {
            "写入前的最后一次备份，用于恢复原始串号"
        }
    });
    fs::write(BACKUP_FILE, payload.to_string()).map_err(|e| format!("写入备份失败: {}", e))?;
    audit(&format!(
        "已备份当前 IMEI（原值 {}）到 {}",
        if current.is_empty() {
            "<空>"
        } else {
            &current
        },
        BACKUP_FILE
    ));
    Ok(current)
}

#[derive(Debug, serde::Serialize)]
pub struct WriteResult {
    pub previous: String,
    pub current: String,
    pub backup_file: String,
    pub command: String,
    /// 新值是否通过 Luhn 校验（提示性，不阻断写入）。
    pub luhn_ok: bool,
    /// Luhn 不通过时的提示文案（通过时为 null）。
    pub warning: Option<String>,
}

/// 写入（更换）IMEI。
///
/// 必须 `confirm = true` 且配置项 `imei_write` 已开启。
pub fn write(at: &AtHandle, cfg: &Config, value: &str, confirm: bool) -> AtResult<WriteResult> {
    let imei = value.trim();

    if !confirm {
        return Err("拒绝执行：缺少二次确认（需 confirm=1）".to_string());
    }
    if !cfg.imei_write {
        return Err("拒绝执行：IMEI 写入功能未开启，请先在设置中开启 imei_write".to_string());
    }
    if !valid_format(imei) {
        return Err(format!(
            "IMEI 格式无效：必须为 15 位数字，收到 {} 位",
            imei.len()
        ));
    }

    // Luhn 校验：仅作提示（部分厂商 IMEI 不严格符合），不阻断写入
    let luhn = luhn_ok(imei);
    let warning = if luhn {
        None
    } else {
        Some(
            "新 IMEI 未通过 Luhn 校验位验证，多数运营商网元会据此拒绝入网，请确认输入无误"
                .to_string(),
        )
    };
    if let Some(w) = &warning {
        audit(&format!("IMEI 写入提示: {}", w));
    }

    // 备份当前值
    let previous = backup(at, cfg)?;

    let cmd = at_cmd::egmrext_write_imei(imei);
    audit(&format!(
        "准备写入 IMEI（原值 {}，新值 {}）",
        previous, imei
    ));

    // 邮箱任务要求 'static：命令串克隆给闭包，原 cmd 仍用于结果展示
    let resp = {
        let cmd_for_at = cmd.clone();
        at.run(AtPriority::High, cfg, move |p, _| p.command(&cmd_for_at))?
    };
    if resp.contains("ERROR") {
        audit(&format!("IMEI 写入失败: {}", resp.replace('\n', " | ")));
        return Err(format!("模组返回错误: {}", resp.replace('\n', " | ")));
    }

    // 回读确认（读不到/为空不算失败：部分固件写入后需重启模组才可读）
    let current = read_raw_text(at, cfg).unwrap_or_default();
    audit(&format!(
        "IMEI 写入完成，回读值 {}",
        if current.is_empty() {
            "<空>"
        } else {
            &current
        }
    ));

    let warning = if current.is_empty() {
        let tip = "写入命令已下发且模组未报错误，但回读仍为空 —— 请重启模组（fm350d reboot）后重新查询确认是否生效".to_string();
        Some(match warning {
            Some(w) => format!("{}；{}", w, tip),
            None => tip,
        })
    } else {
        warning
    };

    Ok(WriteResult {
        previous,
        current,
        backup_file: BACKUP_FILE.to_string(),
        command: cmd,
        luhn_ok: luhn,
        warning,
    })
}

/// 通用 AT 透传路径的守卫：写入类 IMEI 指令在未开启 `imei_write` 时拒绝。
///
/// 与 [`crate::at::is_imei_write`] 直接拦截的区别：
///   - `api.rs`（`/api/at`）与 CLI `at` **无条件**拦截写形式，即使开启了
///     `imei_write` 也不放行，写操作只能走 IMEI 专用接口；
///   - 本函数用于 `modem` 内部 `run()`，在 `imei_write` 未开启时拦截，开启后
///     放行，便于维护者在明确授权后经内部路径调试。
pub fn guard_transparent(cmd: &str, cfg: &Config) -> Result<(), String> {
    if at::is_imei_write(cmd) && !cfg.imei_write {
        return Err(format!(
            "已拒绝 `{}`：IMEI 写入需在设置中开启 imei_write 后，通过 IMEI 专用接口执行",
            cmd.trim()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn luhn_of_valid_imei() {
        assert!(luhn_ok("490154203237518"));
    }

    #[test]
    fn luhn_rejects_bad_checksum() {
        assert!(!luhn_ok("490154203237519"));
    }

    #[test]
    fn luhn_requires_exactly_15_digits() {
        assert!(!luhn_ok("49015420323751"));
        assert!(!luhn_ok("4901542032375188"));
        assert!(!luhn_ok("49015420323751X"));
    }

    #[test]
    fn format_check() {
        assert!(valid_format("490154203237518"));
        assert!(!valid_format("49015420323751"));
        assert!(!valid_format("49015420323751X"));
        assert!(!valid_format(""));
    }

    #[test]
    fn imei_command_literals_are_centralized() {
        assert_eq!(at_cmd::EGMREXT_READ_IMEI, "AT+EGMREXT=0,7");
        assert_eq!(
            at_cmd::egmrext_write_imei("490154203237518"),
            "AT+EGMREXT=1,7,\"490154203237518\""
        );
        // 写形式必须被透传守卫识别，否则安全边界形同虚设
        assert!(at::is_imei_write(&at_cmd::egmrext_write_imei(
            "490154203237518"
        )));
        assert!(!at::is_imei_write(at_cmd::EGMREXT_READ_IMEI));
    }

    #[test]
    fn transparent_guard_blocks_writes_until_enabled() {
        let mut cfg = Config::default();
        let w = at_cmd::egmrext_write_imei("490154203237518");
        cfg.imei_write = false;
        assert!(guard_transparent(&w, &cfg).is_err());
        cfg.imei_write = true;
        assert!(guard_transparent(&w, &cfg).is_ok());
        assert!(guard_transparent(at_cmd::EGMREXT_READ_IMEI, &cfg).is_ok());
    }
}
