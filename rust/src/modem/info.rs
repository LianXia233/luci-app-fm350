//! 模组标识信息（`AT+CGMI` / `CGMM` / `CGMR` / `CIMI` / `ICCID` ...）。

use std::collections::BTreeMap;

use super::run;
use crate::at::queue::AtPriority;
use crate::at::{at_cmd, is_ok, AtHandle};
use crate::config::Config;

#[derive(Debug, serde::Serialize)]
pub struct ModemInfo {
    pub manufacturer: String,
    pub model: String,
    pub firmware: String,
    pub imei: String,
    pub imsi: String,
    pub iccid: String,
    pub serial: String,
    pub usb_mode: String,
    pub sim_slot: String,
    pub sms_center: String,
}

/// 采集项与命令的对应表。
///
/// IMEI 走 `AT+EGMREXT=0,7`（首参 0 = 读）：`AT+CGSN` 在部分固件上不回，
/// 而 `+EGMREXT` 是社区与实机都验证可用的扩展读命令。
const FIELDS: &[(&str, &str)] = &[
    ("manufacturer", at_cmd::CGMI),
    ("model", at_cmd::CGMM),
    ("firmware", at_cmd::CGMR),
    ("imei", at_cmd::EGMREXT_READ_IMEI),
    ("imsi", at_cmd::CIMI),
    ("iccid", at_cmd::ICCID),
    ("serial", at_cmd::CGSN),
    ("usb_mode", at_cmd::GTUSBMODE_READ),
    ("sim_slot", at_cmd::GTDUALSIM_READ),
    ("sms_center", at_cmd::CSCA_READ),
];

pub fn info(at: &AtHandle, cfg: &Config) -> ModemInfo {
    let mut map: BTreeMap<String, String> = BTreeMap::new();
    for (key, cmd) in FIELDS {
        let value = if *cmd == at_cmd::CGMR {
            firmware_revision(at, cfg)
        } else {
            let raw = run(at, cfg, cmd).unwrap_or_default();
            if *key == "sms_center" {
                sms_center_value(&raw)
            } else if *key == "sim_slot" {
                sim_slot_value(&raw)
            } else {
                clean_value(&raw, cmd)
            }
        };
        map.insert((*key).to_string(), value);
    }

    // FM350 上 CGSN/GSN 返回的就是 IMEI（与 EGMREXT 相同），USB iSerial 也为空。
    // 序列号必须是真正区别于 IMEI 的串号；拿不到时留空由界面显示 “-”，
    // 绝不能把 IMEI 复制一份冒充序列号。
    let serial = resolve_serial(&map["serial"], &map["imei"]);

    ModemInfo {
        manufacturer: map.remove("manufacturer").unwrap_or_default(),
        model: map.remove("model").unwrap_or_default(),
        firmware: map.remove("firmware").unwrap_or_default(),
        imei: map.remove("imei").unwrap_or_default(),
        imsi: map.remove("imsi").unwrap_or_default(),
        iccid: map.remove("iccid").unwrap_or_default(),
        serial,
        usb_mode: map.remove("usb_mode").unwrap_or_default(),
        sim_slot: map.remove("sim_slot").unwrap_or_default(),
        sms_center: map.remove("sms_center").unwrap_or_default(),
    }
}

/// CGMR 会使部分 FM350 固件泄漏文件描述符，每个 AT 会话只缓存成功读取的版本。
fn firmware_revision(at: &AtHandle, cfg: &Config) -> String {
    at.run(AtPriority::Normal, cfg, |port, _| {
        if let Some(revision) = &port.firmware_revision {
            return Ok(revision.clone());
        }
        let response = port.command(at_cmd::CGMR)?;
        let revision = firmware_value(&response);
        if !revision.is_empty() {
            port.firmware_revision = Some(revision.clone());
        }
        Ok(revision)
    })
    .unwrap_or_default()
}

/// `+CSCA: "86133...",145` 的号码字段：走标准 CSV 字段切分，取第 0 项。
///
/// 旧 `clean_value` 对整段 `"...", 145` 用 `trim_matches('"')`，只会剥最外侧引号，
/// 留下 `86133...", 145` 的半截引号和类型参数，展示在状态页「短信中心」里。
fn sms_center_value(raw: &str) -> String {
    let num =
        crate::at::field(raw, "+CSCA", 0).unwrap_or_else(|| clean_value(raw, at_cmd::CSCA_READ));
    if num.is_empty() {
        return num;
    }
    // 3GPP TS 27.007 TON/NPI=145（0x91）为国际号码：部分运营商下发的 CSCA 只给
    // 数字串（如 "861333..."）不带 '+'，补 '+' 后为规范 E.164 国际格式；
    // 129（0x81 国内号码）或本身已带 '+' 时保持原样。
    let ton = crate::at::field(raw, "+CSCA", 1).unwrap_or_default();
    if ton.trim() == "145"
        && !num.starts_with('+')
        && num
            .chars()
            .next()
            .map(|c| c.is_ascii_digit())
            .unwrap_or(false)
    {
        format!("+{}", num)
    } else {
        num
    }
}

/// 序列号清洗：为空或等于 IMEI 时返回空串（CGSN 在 FM350 上就是 IMEI）。
fn resolve_serial(raw_serial: &str, imei: &str) -> String {
    let s = raw_serial.trim();
    if s.is_empty() || (!imei.trim().is_empty() && s == imei.trim()) {
        String::new()
    } else {
        s.to_string()
    }
}

/// `+GTDUALSIM: 0,"SUB1","NR"` 整理为干净的逗号分隔串 `0, SUB1, NR`，
/// 避免 `clean_value` 把首尾引号剥掉后留下 `0, "SUB1", "NR` 这种失衡引号。
fn sim_slot_value(raw: &str) -> String {
    let fields = crate::at::first(raw, "+GTDUALSIM");
    if fields.is_empty() {
        clean_value(raw, at_cmd::GTDUALSIM_READ)
    } else {
        fields.join(", ")
    }
}

fn firmware_value(response: &str) -> String {
    if !is_ok(response) {
        return String::new();
    }

    // 迟到的其他命令响应可能出现在同一批数据中，不把它缓存为版本。
    response
        .lines()
        .map(str::trim)
        .filter(|line| match line.strip_prefix('+') {
            Some(rest) => rest.trim_start().starts_with("CGMR:"),
            None => true,
        })
        .map(|line| clean_value(line, at_cmd::CGMR))
        .find(|value| !value.is_empty())
        .unwrap_or_default()
}

/// 从原始响应中抽取人类可读的值：优先 `+XXX: value` 行，否则取首个非空非结果码行。
///
/// 无前缀命令（`AT+CGMI` 这类只回裸字符串的命令）直接取该行。
fn clean_value(resp: &str, cmd: &str) -> String {
    let prefix = cmd
        .trim()
        .trim_end_matches('?')
        .trim_start_matches("AT")
        .to_string();
    for line in resp.lines() {
        let l = line.trim();
        if l.is_empty() || l == "OK" || l.starts_with("ERROR") {
            continue;
        }
        // 结果码里的 `+CME ERROR: <text>` / `+CMS ERROR: <text>` **不是值**。
        //
        // 原实现只挡了无前缀的 `ERROR`，于是 `AT+GTSENRDTEMP?`（本模组回
        // `+CME ERROR: phone failure`）这类失败响应会被当成正常取值返回，
        // 前端把 "phone failure" 显示成固件版本/厂商名。这里一并挡掉。
        if l.starts_with("+CME ERROR") || l.starts_with("+CMS ERROR") {
            return String::new();
        }
        if let Some(rest) = l.strip_prefix('+') {
            if let Some(pos) = rest.find(':') {
                let val = rest[pos + 1..].trim().trim_matches('"').to_string();
                if !val.is_empty() {
                    return val;
                }
                continue;
            }
        }
        if prefix.is_empty() || !l.starts_with('+') {
            return l.to_string();
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sms_center_and_sim_slot_strip_quotes_via_csv_fields() {
        assert_eq!(
            sms_center_value("\r\n+CSCA: \"8613334262200\", 145\r\nOK\r\n"),
            "+8613334262200"
        );
        assert_eq!(
            sms_center_value("+CSCA: \"12345678901\",129\nOK"),
            "12345678901"
        );
        assert_eq!(
            sms_center_value("+CSCA: \"+8613800138000\",145\nOK"),
            "+8613800138000"
        );
        assert_eq!(
            sim_slot_value("\r\n+GTDUALSIM: 0,\"SUB1\",\"NR\"\r\nOK\r\n"),
            "0, SUB1, NR"
        );
        assert_eq!(
            sim_slot_value("+GTDUALSIM: \"1\",\"SUB0\",\"NO SERVICE\"\nOK"),
            "1, SUB0, NO SERVICE"
        );
    }

    #[test]
    fn serial_never_falls_back_to_or_duplicates_imei() {
        let imei = "867306000000001";
        assert_eq!(resolve_serial(imei, imei), "");
        assert_eq!(resolve_serial("", imei), "");
        assert_eq!(resolve_serial("  ", imei), "");
        assert_eq!(resolve_serial("FM350SN00012345", imei), "FM350SN00012345");
    }

    #[cfg(unix)]
    #[test]
    fn firmware_cache_is_shared_by_info_and_status_and_reset_on_reconnect() {
        use serialport::SerialPort;
        use std::io::{Read, Write};
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use std::time::Duration;

        let attach = |answers: &'static [&'static str]| {
            let (mut modem, slave) = serialport::TTYPort::pair().unwrap();
            modem.set_timeout(Duration::from_secs(8)).unwrap();
            let cfg = Config {
                at_port: slave.name().unwrap(),
                at_timeout: 1,
                ..Config::default()
            };
            let reads = Arc::new(AtomicUsize::new(0));
            let observed = Arc::clone(&reads);
            let device = std::thread::spawn(move || {
                let mut cmd = String::new();
                let mut byte = [0];
                while modem.read_exact(&mut byte).is_ok() {
                    if byte[0] != b'\r' {
                        cmd.push(byte[0] as char);
                        continue;
                    }
                    let reply = match cmd.as_str() {
                        at_cmd::CGMR => {
                            let index = observed.fetch_add(1, Ordering::Relaxed);
                            answers[index.min(answers.len() - 1)]
                        }
                        "AT+GTSENRDTEMP=0" => "\r\n+GTSENRDTEMP: 10,42000\r\nOK\r\n",
                        _ => "\r\nOK\r\n",
                    };
                    modem.write_all(reply.as_bytes()).unwrap();
                    cmd.clear();
                }
            });
            (cfg, slave, reads, device)
        };

        let (cfg, slave, reads, device) = attach(&[
            "\r\n+CME ERROR: phone failure\r\n",
            "\r\n+GTZONERDMAXTEMP: 1,0\r\n81600.0000.00.29.23.30\r\nOK\r\n",
            "\r\n+ CGMR: \"81600.0000.00.29.23.30\"\r\nOK\r\n",
            "\r\n81600.0000.00.29.23.11\r\nOK\r\n",
            "\r\n81600.0000.00.29.23.28\r\nOK\r\n",
        ]);
        let at = AtHandle::new();
        assert!(info(&at, &cfg).firmware.is_empty());
        assert_eq!(reads.load(Ordering::Relaxed), 1);
        assert_eq!(info(&at, &cfg).firmware, "81600.0000.00.29.23.30");
        for _ in 0..2 {
            let status = crate::modem::status(&at, &cfg);
            assert_eq!(status.info.firmware, "81600.0000.00.29.23.30");
            assert_eq!(status.temperature.and_then(|temp| temp.modem), Some(42.0));
        }
        assert_eq!(reads.load(Ordering::Relaxed), 2);
        assert!(crate::modem::reboot(&at, &cfg).is_ok());
        assert_eq!(info(&at, &cfg).firmware, "81600.0000.00.29.23.30");
        assert_eq!(reads.load(Ordering::Relaxed), 3);
        assert!(crate::modem::set_sim_slot(&at, &cfg, 1).is_ok());
        assert_eq!(info(&at, &cfg).firmware, "81600.0000.00.29.23.11");
        assert_eq!(reads.load(Ordering::Relaxed), 4);
        assert!(crate::modem::set_usb_mode(&at, &cfg, 40).is_ok());
        assert_eq!(info(&at, &cfg).firmware, "81600.0000.00.29.23.28");
        assert_eq!(reads.load(Ordering::Relaxed), 5);
        let (other, other_slave, other_reads, other_device) =
            attach(&["\r\n81600.0000.00.29.24.02\r\nOK\r\n"]);
        assert_eq!(info(&at, &other).firmware, "81600.0000.00.29.24.02");
        assert_eq!(other_reads.load(Ordering::Relaxed), 1);
        at.close();
        drop(slave);
        drop(other_slave);
        device.join().unwrap();
        other_device.join().unwrap();
    }

    #[test]
    fn prefixed_values_are_extracted() {
        assert_eq!(clean_value("+CGMI: Fibocom\nOK", "AT+CGMI"), "Fibocom");
        assert_eq!(clean_value("+GTUSBMODE: 40\nOK", "AT+GTUSBMODE?"), "40");
    }

    #[test]
    fn bare_responses_are_taken_as_is() {
        // AT+CGMM 只回裸字符串，没有 +XXX: 前缀
        assert_eq!(clean_value("FM350-GL\nOK", "AT+CGMM"), "FM350-GL");
    }

    /// 错误响应必须返回空串，不能被当成值（原实现会把 "phone failure" 当值返回）。
    #[test]
    fn empty_and_error_responses_yield_empty_string() {
        assert_eq!(clean_value("", "AT+CGMI"), "");
        assert_eq!(clean_value("+CME ERROR: phone failure", "AT+CGMR"), "");
        assert_eq!(clean_value("+CMS ERROR: 500", "AT+CGMR"), "");
        assert_eq!(clean_value("ERROR", "AT+CGMR"), "");
        assert_eq!(clean_value("OK", "AT+CGMR"), "");
    }
}
