//! 路由表：把 HTTP 请求映射到具体业务动作。
//!
//! ## 约定
//!
//! * 一律返回 `{"ok":bool, ...}`；`ok=false` 时带 `error`（信封见 [`super::http`]）。
//! * **不对外暴露任何会改变模组身份的写操作**：IMEI 写入被 `at::is_imei_write`
//!   拦截（`/api/at` 与 CLI 两处都要拦，`AT+EGMREXT=1,7,...` 一旦落下去不可逆）。
//! * AT 口由 daemon 独占持有，所有 AT 操作串行进入 `AtHandle`，本层不做并发。

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::rpc::Method;

use super::http::{at_err, err, ok, Json};
use crate::at::AtHandle;
use crate::config::Config;

/// 模组缺席预检（LuCI 卡死防御第 0 层）。
///
/// 三态判定，避免「配置写错」被误判成「模组不在」而给出误导性提示：
///
///   1. **配置端口可用**（节点存在）→ 放行，交给正常 AT 流程。
///   2. **配置端口不可用，但系统里有 Fibocom 串口** → 这是**配置/端口漂移**
///      问题（用户把 `at_port` 写成不存在的 ttyUSB99，或 USB 重枚举后编号
///      变了）。此时**也要快速失败** —— 实机验证证明：这种情形下旧逻辑放行
///      后，`/api/status` 仍要跑满约 890ms 的完整 AT 流程（每条命令先撞
///      open 失败），经 rpcd 同步转发照样拖慢整个 ubus 通道。错误信息
///      直接给出「发现 N 个候选口」与排障指引，比放行后让用户干等更有用。
///   3. **配置端口不可用且无任何 Fibocom 串口** → 真·模组未识别，提示
///      检查供电与 USB 枚举。
///
/// 成本：一次 metadata + 一次 sysfs 枚举（亚毫秒），远低于任何 AT 往返。
fn modem_absent(cfg: &Config) -> Option<String> {
    if crate::at::configured_port_exists(cfg) {
        return None;
    }

    let cands = crate::at::list_ports(cfg, false);
    let fm350: Vec<&crate::at::PortCandidate> = cands.iter().filter(|p| p.likely_fm350).collect();

    if fm350.is_empty() {
        return Some(format!(
            "模组未识别：配置的 AT 口 {} 不存在，且未发现 FM350（0e8d:7127 / 2cb7）串口。\
请检查模组供电与 USB 枚举，或到「高级配置 → AT 串口管理」重新扫描选择端口",
            cfg.at_port
        ));
    }

    // 有 Fibocom 口，但配置的路径打不开 —— 属于配置错误 / 编号漂移。
    // 快速失败并列出候选，用户可直接照抄去改配置。
    let list = fm350
        .iter()
        .map(|p| {
            if p.stable.is_empty() {
                p.path.clone()
            } else {
                format!("{}（稳定标识 {}）", p.path, p.stable)
            }
        })
        .collect::<Vec<_>>()
        .join("、");
    Some(format!(
        "AT 口不可用：配置的 {} 不存在（模组在线，但可能 USB 重枚举后编号已漂移）。\
当前发现 {} 个 FM350 候选串口：{}。\
请到「高级配置 → AT 串口管理」重新选择端口（推荐选 ★ 稳定路径，编号漂移不受影响）",
        cfg.at_port,
        fm350.len(),
        list
    ))
}

/// 派发一次请求。
pub fn dispatch(
    at: &AtHandle,
    cfg: &Config,
    method: &Method,
    path: &str,
    q: &HashMap<String, String>,
    payload: &Json,
) -> Json {
    match path {
        "/api/ping" => {
            ok(serde_json::json!({ "pong": true, "version": env!("CARGO_PKG_VERSION") }))
        }

        // 权威时间源状态：只读内存快照，不碰 AT / UDP，秒回。
        "/api/time" => ok(serde_json::json!({ "time": crate::nettime::status(cfg) })),
        // 手动触发一次尽快同步：后台 task 在 1 秒内响应，接口本身立即返回。
        "/api/time/sync" => {
            if !cfg.ntp_enable {
                err("NTP 时间同步已关闭，请先勾选启用并保存配置")
            } else {
                crate::nettime::request_sync();
                ok(serde_json::json!({
                    "scheduled": true,
                    "time": crate::nettime::status(cfg),
                }))
            }
        }

        "/api/config" => {
            if *method == Method::Post {
                match crate::config::save(payload) {
                    Ok(()) => ok(serde_json::json!({ "config": crate::config::load() })),
                    Err(e) => err(&e),
                }
            } else {
                ok(serde_json::json!({ "config": cfg }))
            }
        }

        // 候选 AT 口枚举 + 当前持有情况。不触碰 AT 数据，仅做独占探测。
        "/api/ports" => {
            let probe = if *method == Method::Post {
                true
            } else {
                q.get("probe").map(|v| v != "0").unwrap_or(true)
            };
            ok(serde_json::json!({
                "ports": crate::at::list_ports(cfg, probe),
                "current": cfg.at_port,
                "stats": at.stats(cfg),
            }))
        }

        // ---- 只读状态 ----
        // AT 依赖类端点统一过模组缺席预检：模组未识别时亚毫秒返回，
        // 绝不进入 AT 串行队列拖住 rpcd。
        // /api/status 是插件「工作状态」入口：无模组时仍返回 ok:true 的
        // 结构化待机状态（modem_present=false / modem_state=absent|port-mismatch），
        // 页面据此明确显示「未检测到模组」，而不是报错或停留在加载骨架。
        "/api/status" => match crate::at::modem_presence(cfg) {
            crate::at::ModemPresence::Present => {
                ok(serde_json::json!({ "status": crate::modem::status(at, cfg) }))
            }
            state => {
                let reason = modem_absent(cfg).unwrap_or_default();
                ok(serde_json::json!({
                    "status": {
                        "modem_present": false,
                        "modem_state": state.as_str(),
                        "at_port": cfg.at_port,
                        "at_ready": false,
                        "info": {},
                        "signal": {},
                        "pdp": {},
                        "temperature": null,
                        "reason": reason,
                    }
                }))
            }
        },
        "/api/info" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => ok(serde_json::json!({ "info": crate::modem::info(at, cfg) })),
        },
        "/api/signal" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => ok(serde_json::json!({
                "signal": crate::modem::signal(at, cfg)
            })),
        },
        "/api/pdp" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => ok(serde_json::json!({
                "pdp": crate::modem::pdp(at, crate::at::queue::AtPriority::Normal, cfg)
            })),
        },
        "/api/net" => ok(serde_json::json!({ "net": crate::net::status(cfg) })),
        "/api/cell" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => ok(serde_json::json!({ "cell": crate::modem::cell_info(at, cfg) })),
        },
        "/api/lock" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => ok(serde_json::json!({ "lock": crate::modem::lock_status(at, cfg) })),
        },
        // EIF 兜底通道状态（f22-atproxy 的 +GT* URC 消费情况）。
        // 未刷修改 rootfs 的设备上 events 恒为 0，前端据此显示「未启用」。
        "/api/eif" => ok(serde_json::json!({ "eif": crate::at::urc::snapshot() })),

        // SSH 转发巡检快照：daemon 侧异步巡检，这里只读共享状态，不做任何
        // shell/adb 动作 —— 请求永远即时返回，绝不阻塞。
        "/api/sshfwd" => ok(serde_json::json!({ "sshfwd": crate::daemon::sshfwd::snapshot() })),

        // 模组 shell 命令执行（ADB / SSH 双通道）。同步执行但有 15s 超时
        // 包裹，adbd 离线时快速失败而非挂死 rpcd 代理。
        "/api/sshfwd/exec" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if *method == Method::Post {
                let channel = arg_str(payload, q, "channel").unwrap_or_default();
                let cmd = arg_str(payload, q, "cmd").unwrap_or_default();
                let r = match channel.as_str() {
                    "adb" => crate::daemon::sshfwd::adb_exec(&cmd),
                    "ssh" => crate::daemon::sshfwd::ssh_exec(cfg, &cmd),
                    _ => Err("channel 必须为 adb 或 ssh".to_string()),
                };
                match r {
                    Ok(v) => ok(serde_json::json!({ "result": v })),
                    Err(e) => err(&e),
                }
            } else {
                err("仅支持 POST")
            }
        }

        // SSH 公钥引导：经 ADB 把 router 公钥注入模组 dropbear 免密清单。
        "/api/sshfwd/bootstrap" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if *method == Method::Post {
                match crate::daemon::sshfwd::ssh_bootstrap() {
                    Ok(v) => ok(serde_json::json!({ "result": v })),
                    Err(e) => err(&e),
                }
            } else {
                err("仅支持 POST")
            }
        }

        // ---- 拨号 / 挂断 ----
        "/api/dial" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => dial(at, cfg, payload),
        },
        "/api/hangup" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let r = crate::modem::hangup(at, cfg);
            let _ = crate::net::teardown_iface(cfg);
            at_err(r)
        }

        // ---- IMEI / 串号 ----
        // 读取始终允许；写入需 imei_write=1 且 confirm=1，执行前自动备份。
        // 守卫在 imei::write 内部，这里只做参数转发。
        "/api/imei" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if imei_write_requested(method, payload, q) {
                let value = arg_str(payload, q, "value").unwrap_or_default();
                let confirm = payload
                    .get("confirm")
                    .map(|v| v == true || v.as_str() == Some("1"))
                    .unwrap_or(false);
                match crate::imei::write(at, cfg, &value, confirm) {
                    Ok(v) => ok(serde_json::json!({ "result": v })),
                    Err(e) => err(&e),
                }
            } else {
                ok(serde_json::json!({ "imei": crate::imei::state(at, cfg) }))
            }
        }
        "/api/imei/backup" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => at_err(crate::imei::backup(at, cfg)),
        },

        // ---- AT 透传（高风险，IMEI 写入类被拦截）----
        "/api/at" => {
            let cmd = arg_str(payload, q, "cmd").unwrap_or_default();
            if cmd.trim().is_empty() {
                return err("缺少 cmd");
            }
            if crate::at::is_imei_write(&cmd) {
                return err(&crate::at::imei_block_reason(&cmd));
            }
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            at_err(
                at.run(crate::at::queue::AtPriority::High, cfg, move |p, _| {
                    p.command(&cmd)
                }),
            )
        }

        // ---- 锁频 / 锁小区 ----
        "/api/lock/band" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => at_err(crate::modem::lock_band(
                at,
                cfg,
                &arg_list(payload, q, "args"),
            )),
        },
        "/api/lock/cell" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => at_err(crate::modem::lock_cell(
                at,
                cfg,
                &arg_list(payload, q, "args"),
            )),
        },

        // ---- 制式 / SIM / 功能等级 ----
        "/api/rat" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if *method == Method::Post {
                // 兼容三种形态：JSON 数组 ["4","2"]、payload 字符串 "4,2"（ucode 传字符串）、
                // query 字符串。注意 is_write_path("/api/rat") 恒为写，经本地 JSON-RPC 时
                // 连读操作也会被映射成 POST，因此空 order 必须回落为读取而不是报错。
                let order = arg_list(payload, q, "order");
                if order.iter().all(|s| s.trim().is_empty()) {
                    at_err(crate::modem::rat_order(at, cfg))
                } else {
                    at_err(crate::modem::set_rat_order(at, cfg, &order))
                }
            } else {
                at_err(crate::modem::rat_order(at, cfg))
            }
        }
        "/api/sim" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let Some(slot) = arg_u32(payload, q, "slot") else {
                return err("slot 参数缺失或非法（应为 0 或 1）");
            };
            at_err(crate::modem::set_sim_slot(at, cfg, slot))
        }
        "/api/cfun" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let Some(mode) = arg_u32(payload, q, "mode") else {
                return err("mode 参数缺失或非法（0=最低功能，1=在线）");
            };
            at_err(crate::modem::set_cfun(at, cfg, mode))
        }
        "/api/usbmode" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let Some(mode) = arg_u32(payload, q, "mode") else {
                return err("mode 参数缺失或非法（应为十进制模式值，如 40）");
            };
            at_err(crate::modem::set_usb_mode(at, cfg, mode))
        }
        "/api/reboot" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => at_err(crate::modem::reboot(at, cfg)),
        },

        // ---- 短信 ----
        "/api/sms/list" => match modem_absent(cfg) {
            Some(e) => err(&e),
            None => match crate::sms::list(at, cfg) {
                Ok(v) => ok(serde_json::json!({ "messages": v })),
                Err(e) => err(&e),
            },
        },
        "/api/sms/send" => {
            let number = arg_str(payload, q, "number").unwrap_or_default();
            let text = arg_str(payload, q, "text").unwrap_or_default();
            if number.is_empty() {
                return err("缺少收件人号码");
            }
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            at_err(crate::sms::send(at, cfg, &number, &text))
        }
        "/api/sms/delete" => match arg_i64(payload, q, "index") {
            Some(i) => match modem_absent(cfg) {
                Some(e) => err(&e),
                None => at_err(crate::sms::delete(at, cfg, i)),
            },
            None => err("缺少 index"),
        },
        "/api/sms/storage" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if *method == Method::Post {
                // 默认值取 "SM"：实机 `AT+CPMS=?` 只返回 ("SM")，"ME" 不在
                // 受支持列表内；与 storage() 解析失败的回落值一致。
                let mem = arg_str(payload, q, "mem").unwrap_or_else(|| "SM".to_string());
                at_err(crate::sms::set_storage(at, cfg, &mem))
            } else {
                match crate::sms::storage(at, cfg) {
                    Ok(v) => ok(serde_json::json!({ "storage": v })),
                    Err(e) => err(&e),
                }
            }
        }
        "/api/sms/smsc" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            if *method == Method::Post {
                let n = arg_str(payload, q, "number").unwrap_or_default();
                at_err(crate::modem::set_sms_center(at, cfg, &n))
            } else {
                at_err(at.run(crate::at::queue::AtPriority::Normal, cfg, |p, _| {
                    p.command(crate::at::at_cmd::CSCA_READ)
                }))
            }
        }

        // ---- 短信聚合动作（MT5700 短信中心前端契约）----
        //
        // 移植的短信中心页通过单一 POST /api/sms 的 `action` 分派（list/send/
        // delete/capacity/session_*/store_*），返回形状与 MT5700 后端一致，
        // 页面数据层不用为两套后端写两套解析。旧细粒度 /api/sms/* 路由保留
        // （CLI 与旧页兼容）。
        "/api/sms" => sms_action(at, cfg, payload, q),

        // 事件增量拉取：URC（+CMTI 新短信等）经 events 环形总线暴露，
        // 契约与前端 rpc.js 一致（{seq, events}），无新事件时 events 为空。
        "/api/events" => {
            let since = arg_str(payload, q, "since")
                .and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(0);
            let (seq, events) = crate::events::since(since);
            ok(serde_json::json!({ "seq": seq, "events": events }))
        }

        // ---- 异步任务管理（设计文档 §6）：长写操作的可选异步通道 ----
        //
        // 提交即回 task_id，任务体经 TaskManager 跑在阻塞池（拨号全流程
        // 不再占住调用方线程）；同步 /api/dial 保留（前端默认交互不变）。
        "/api/task/submit" => {
            let kind = arg_str(payload, q, "kind").unwrap_or_default();
            match kind.as_str() {
                "dial" => {
                    if let Some(e) = modem_absent(cfg) {
                        return err(&e);
                    }
                    let at2 = at.clone();
                    let mut cfg2 = cfg.clone();
                    if let Some(apn) = arg_str(payload, q, "apn") {
                        cfg2.apn = apn;
                    }
                    if let Some(pdp) = arg_str(payload, q, "pdp_type") {
                        cfg2.pdp_type = pdp;
                    }
                    // 与同步 /api/dial 一致：本次覆盖值与配置不同时先落盘，
                    // 避免任务成功后下一轮守护巡检又用回旧 APN/PDP。
                    if cfg2.apn != cfg.apn || cfg2.pdp_type != cfg.pdp_type {
                        let _ = crate::config::save(&serde_json::json!({
                            "apn": cfg2.apn,
                            "pdp_type": cfg2.pdp_type,
                        }));
                    }
                    match crate::async_runtime::global().spawn("dial", move |_cancel| {
                        // 与同步 /api/dial 完全一致的业务体（含 MTU 与网络应用）
                        match crate::modem::dial(&at2, &cfg2) {
                            Ok(st) => {
                                let mut cfg2 = cfg2;
                                cfg2.cid = st.cid;
                                let _ = crate::net::apply_mtu(&cfg2, st.mtu);
                                match crate::net::apply_after_dial(
                                    &cfg2,
                                    &st.ipv4,
                                    &st.ipv6,
                                    &st.dns,
                                    &st.gw4,
                                    &st.netmask4,
                                ) {
                                    Ok(_) => {
                                        Ok(format!("拨号成功 IPv4={} IPv6={}", st.ipv4, st.ipv6))
                                    }
                                    Err(e) => Err(format!("拨号成功但网络配置失败: {}", e)),
                                }
                            }
                            Err(e) => Err(e),
                        }
                    }) {
                        Ok(id) => ok(serde_json::json!({ "task": id })),
                        Err(e) => err(&e),
                    }
                }
                "" => err("缺少 kind"),
                other => err(&format!("未知任务类型: {}", other)),
            }
        }
        // 查询：带 id 返回单个任务，不带返回全部。
        "/api/task" => {
            let id = arg_str(payload, q, "id").unwrap_or_default();
            let tm = crate::async_runtime::global();
            if id.is_empty() {
                let tasks = tm.list();
                ok(serde_json::json!({ "tasks": tasks }))
            } else {
                match tm.status(&id) {
                    Some(info) => ok(serde_json::json!({ "task": info })),
                    None => err(&format!("任务不存在: {}", id)),
                }
            }
        }
        "/api/task/cancel" => {
            let id = arg_str(payload, q, "id").unwrap_or_default();
            if id.is_empty() {
                return err("缺少 id");
            }
            match crate::async_runtime::global().cancel(&id) {
                Ok(info) => ok(serde_json::json!({ "task": info })),
                Err(e) => err(&e),
            }
        }

        // 配置写（旧 CLI `fm350d set` 的路由化）：键名经 ucode 白名单后仍做
        // 一次后端校验；config::save 对未知键有自己的校验，错误原样透出。
        "/api/set" => {
            let key = arg_str(payload, q, "key").unwrap_or_default();
            let val = arg_str(payload, q, "value").unwrap_or_default();
            if key.is_empty() {
                return err("缺少 key");
            }
            let first = key.chars().next().unwrap_or(' ');
            if !(first.is_ascii_lowercase() || first == '_')
                || !key
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
            {
                return err("键名不合法");
            }
            let mut obj = serde_json::Map::new();
            obj.insert(key, Json::String(val));
            match crate::config::save(&Json::Object(obj)) {
                Ok(()) => ok(serde_json::json!({ "config": crate::config::load() })),
                Err(e) => err(&e),
            }
        }

        // 模组 shell 双通道执行（旧 CLI `fm350d modexec` 的路由化）
        "/api/modexec" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let channel = arg_str(payload, q, "channel").unwrap_or_default();
            let cmd = arg_str(payload, q, "cmd").unwrap_or_default();
            if channel != "adb" && channel != "ssh" {
                return err("通道必须是 adb 或 ssh");
            }
            if cmd.trim().is_empty() {
                return err("缺少要执行的命令");
            }
            let r = if channel == "adb" {
                crate::daemon::sshfwd::adb_exec(&cmd)
            } else {
                crate::daemon::sshfwd::ssh_exec(cfg, &cmd)
            };
            match r {
                Ok(v) => ok(serde_json::json!({ "result": v })),
                Err(e) => err(&e),
            }
        }

        _ => err(&format!("未知路径: {}", path)),
    }
}

// ---------------------------------------------------------------- 短信聚合动作

/// 重复提交保护：同一 dedup_key 在窗口内只接受一次。
fn sms_dedup() -> &'static std::sync::Mutex<std::collections::HashMap<String, std::time::Instant>> {
    static S: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<String, std::time::Instant>>,
    > = std::sync::OnceLock::new();
    S.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

const SMS_DEDUP_WINDOW: Duration = Duration::from_secs(10);
const SMS_SESSION_MAX_TTL: Duration = Duration::from_secs(300);

/// 把模组短信条目适配成 MT5700 短信中心的 entry 契约。
fn sms_entry(m: &crate::sms::Sms) -> Json {
    // CMGL status：0/1 = 收到的（未读/已读），2/3 = 存储的发出
    let direction = if m.status >= 2 { "sent" } else { "received" };
    serde_json::json!({
        "index": m.index,
        "content": m.text,
        "number": m.sender,
        "time": if m.timestamp.is_empty() { Json::Null } else { Json::String(m.timestamp.clone()) },
        "timeApprox": false,
        "direction": direction,
        "concat": match &m.concat {
            Some(c) => serde_json::json!({
                "reference": c.reference,
                "partsCount": c.parts_count,
                "partNumber": c.part_number,
            }),
            None => Json::Null,
        },
        "error": Json::Null,
    })
}

/// 按动作分派短信操作（POST /api/sms）。
fn sms_action(at: &AtHandle, cfg: &Config, payload: &Json, q: &HashMap<String, String>) -> Json {
    let action = arg_str(payload, q, "action").unwrap_or_default();
    match action.as_str() {
        "list" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            match crate::sms::list_with_storage(at, cfg) {
                Ok((v, st, raw_lines)) => {
                    let entries: Vec<Json> = v.iter().map(sms_entry).collect();
                    let storage = st
                        .map(|s| serde_json::json!({ "used": s.used, "total": s.total }))
                        .unwrap_or(Json::Null);
                    ok(serde_json::json!({
                        "entries": entries,
                        "totalLines": raw_lines,
                        "storage": storage,
                    }))
                }
                Err(e) => err(&e),
            }
        }
        "send" => {
            let number = arg_str(payload, q, "destination").unwrap_or_default();
            let text = arg_str(payload, q, "message").unwrap_or_default();
            if number.is_empty() || text.is_empty() {
                return err("缺少收件人号码或短信内容");
            }
            // 重复提交保护：同一号码+正文 10s 内只接受一次（覆盖浏览器重试、
            // 用户连点、按钮置灰前的第三击）。返回明确错误而非静默吞掉。
            let dedup_key =
                arg_str(payload, q, "dedup_key").unwrap_or_else(|| format!("{}|{}", number, text));
            {
                let mut m = sms_dedup().lock().unwrap_or_else(|p| p.into_inner());
                let now = Instant::now();
                m.retain(|_, v| now.duration_since(*v) < SMS_DEDUP_WINDOW);
                if m.contains_key(&dedup_key) {
                    return err("相同短信刚已提交（10 秒防重复窗口），请勿重复点击");
                }
                m.insert(dedup_key, now);
            }
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            match crate::sms::send(at, cfg, &number, &text) {
                Ok(r) => {
                    // 模组确认（+CMGS 回执）才归档；写盘失败不影响结论
                    crate::sms::archive::record_sent(&number, &text);
                    ok(serde_json::json!({
                        "outcome": "accepted",
                        "reference": r,
                        "parts": [{ "partNumber": 1, "partsCount": 1, "outcome": "accepted" }],
                        "message": "模组已确认提交",
                    }))
                }
                Err(e) => {
                    // 分类与 MT5700 一致：网络侧明确拒绝 = rejected；
                    // 超时静默（结果不明，可能已发走）= unknown，前端绝不自动重发。
                    let rejected = e.contains("+CMS ERROR") || e.contains("CMS ERROR");
                    let unknown = e.contains("超时") || e.contains("无应答");
                    let outcome = if rejected {
                        "rejected"
                    } else if unknown {
                        "unknown"
                    } else {
                        "rejected"
                    };
                    ok(serde_json::json!({
                        "outcome": outcome,
                        "parts": [{ "partNumber": 1, "partsCount": 1, "outcome": outcome }],
                        "message": e,
                    }))
                }
            }
        }
        "delete" => {
            let Some(indices) = payload.get("indices").and_then(|v| v.as_array()) else {
                return err("缺少 indices");
            };
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            let mut deleted = 0u32;
            let mut failed: Vec<Json> = Vec::new();
            for ix in indices {
                let Some(i) = ix.as_i64() else { continue };
                match crate::sms::delete(at, cfg, i) {
                    Ok(_) => deleted += 1,
                    Err(e) => failed.push(serde_json::json!({ "index": i, "error": e })),
                }
            }
            ok(serde_json::json!({ "deleted": deleted, "failed": failed }))
        }
        "capacity" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            match crate::sms::storage(at, cfg) {
                Ok(s) => ok(serde_json::json!({
                    "storage": { "mem": s.mem, "used": s.used, "total": s.total }
                })),
                Err(e) => err(&e),
            }
        }
        "get_smsc" => {
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            at_err(at.run(crate::at::queue::AtPriority::Normal, cfg, |p, _| {
                p.command(crate::at::at_cmd::CSCA_READ)
            }))
        }
        "set_smsc" => {
            let n = arg_str(payload, q, "number").unwrap_or_default();
            if n.is_empty() {
                return err("缺少短信中心号码");
            }
            if let Some(e) = modem_absent(cfg) {
                return err(&e);
            }
            at_err(crate::modem::set_sms_center(at, cfg, &n))
        }
        "session_open" | "session_renew" => {
            let ttl = payload
                .get("ttl_ms")
                .and_then(|v| v.as_u64())
                .map(Duration::from_millis)
                .unwrap_or(Duration::from_secs(60))
                .min(SMS_SESSION_MAX_TTL);
            if action == "session_open" {
                let id = crate::sms_mode::open(ttl);
                ok(serde_json::json!({
                    "sessionId": id,
                    "session_id": id,
                    "ttlMs": ttl.as_millis() as u64,
                    "renewed": true,
                }))
            } else {
                let id = payload
                    .get("session_id")
                    .and_then(|v| v.as_u64())
                    .or_else(|| payload.get("sessionId").and_then(|v| v.as_u64()))
                    .unwrap_or(0);
                if crate::sms_mode::renew(id, ttl) {
                    ok(serde_json::json!({
                        "sessionId": id,
                        "session_id": id,
                        "ttlMs": ttl.as_millis() as u64,
                        "renewed": true,
                    }))
                } else {
                    err("会话不存在或已过期")
                }
            }
        }
        "session_release" => {
            let id = payload
                .get("session_id")
                .and_then(|v| v.as_u64())
                .or_else(|| payload.get("sessionId").and_then(|v| v.as_u64()))
                .unwrap_or(0);
            crate::sms_mode::release(id);
            ok(Json::Null)
        }
        "store_stats" => {
            let st = crate::sms::archive::stats();
            ok(serde_json::json!({
                "count": st.count,
                "totalBytes": st.total_bytes,
                "maxBytes": st.max_bytes,
                "conversations": st.conversations,
            }))
        }
        "store_read" => {
            let number = arg_str(payload, q, "number").unwrap_or_default();
            if number.is_empty() {
                return err("缺少 number");
            }
            let recs = crate::sms::archive::read_records(&number);
            ok(serde_json::json!({ "entries": recs, "count": recs.len() }))
        }
        "store_drop" => {
            let number = arg_str(payload, q, "number").unwrap_or_default();
            if number.is_empty() {
                return err("缺少 number");
            }
            let all = payload
                .get("all")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            // 前端回传原始字段（direction/content/time），指纹由后端统一计算
            let fps: Vec<String> = payload
                .get("items")
                .and_then(|v| v.as_array())
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|it| {
                            let d = it.get("direction")?.as_str()?;
                            let c = it.get("content")?.as_str()?;
                            let t = it.get("time").and_then(|x| x.as_str());
                            Some(crate::sms::archive::fingerprint(d, &number, t, c))
                        })
                        .collect()
                })
                .unwrap_or_default();
            let n = crate::sms::archive::drop(&number, &fps, all);
            ok(serde_json::json!({ "dropped": if n == usize::MAX { -1 } else { n as i64 } }))
        }
        "" => err("缺少 action"),
        other => err(&format!("未知短信动作: {}", other)),
    }
}

// ---------------------------------------------------------------- 参数提取

/// 取字符串参数：优先 body，其次 query。空串视为未提供（让调用方走默认值）。
fn arg_str(payload: &Json, q: &HashMap<String, String>, key: &str) -> Option<String> {
    payload
        .get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| q.get(key).filter(|s| !s.is_empty()).map(|s| s.as_str()))
        .map(str::to_string)
}

/// `/api/imei` 只有 POST 且显式携带非空 `value` 才算写入请求。
///
/// ucode 代理的 `rpc_cached('imei', {}, ...)` 读操作也是走 HTTP POST 发送
/// 空 JSON `{}`；旧实现只看 `method == Post` 就进写入分支，导致读 IMEI
/// 永远拿到「拒绝执行：缺少二次确认（需 confirm=1）」错误，`api.imeiRead()`
/// 恒失败、设置页「当前生效 IMEI」恒显示「读取失败」。
/// 写入的三重门禁（15 位校验、`imei_write` 开关、`confirm`）仍在 `imei::write` 内。
fn imei_write_requested(method: &Method, payload: &Json, q: &HashMap<String, String>) -> bool {
    *method == Method::Post && arg_str(payload, q, "value").is_some()
}

/// 取无符号整数参数。
fn arg_u64(payload: &Json, q: &HashMap<String, String>, key: &str) -> Option<u64> {
    payload
        .get(key)
        .and_then(|v| v.as_u64())
        .or_else(|| q.get(key).and_then(|s| s.parse().ok()))
}

/// 取 u32 参数：超出范围的值必须报错，而不是截断后照常下发给模组。
fn arg_u32(payload: &Json, q: &HashMap<String, String>, key: &str) -> Option<u32> {
    arg_u64(payload, q, key).and_then(|v| u32::try_from(v).ok())
}

/// 取有符号整数参数（短信序号等可能为负）。
fn arg_i64(payload: &Json, q: &HashMap<String, String>, key: &str) -> Option<i64> {
    payload
        .get(key)
        .and_then(|v| v.as_i64())
        .or_else(|| q.get(key).and_then(|s| s.parse().ok()))
}

/// 取字符串数组参数：body 里是数组，query 里退化为逗号分隔。
fn arg_list(payload: &Json, q: &HashMap<String, String>, key: &str) -> Vec<String> {
    payload
        .get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .map(|x| match x {
                    Json::String(s) => s.clone(),
                    other => other.to_string(),
                })
                .collect()
        })
        .or_else(|| {
            payload
                .get(key)
                .and_then(|v| v.as_str())
                .map(|s| s.split(',').map(str::to_string).collect())
        })
        .or_else(|| {
            q.get(key)
                .map(|s| s.split(',').map(str::to_string).collect())
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------- 拨号

/// 拨号：允许本次调用覆盖 APN / PDP 类型，覆盖值立即落盘。
fn dial(at: &AtHandle, cfg: &Config, payload: &Json) -> Json {
    let apn = payload
        .get("apn")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&cfg.apn)
        .to_string();
    let pdp = payload
        .get("pdp_type")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&cfg.pdp_type)
        .to_string();

    let mut c2 = cfg.clone();
    c2.apn = apn;
    c2.pdp_type = pdp;
    // APN 变更时落盘：否则下次 daemon 巡检又会用回旧值，表现为「改了没生效」。
    if c2.apn != cfg.apn || c2.pdp_type != cfg.pdp_type {
        let _ = crate::config::save(&serde_json::json!({
            "apn": c2.apn,
            "pdp_type": c2.pdp_type,
        }));
    }

    match crate::modem::dial(at, &c2) {
        Ok(st) => {
            let mut c2 = c2;
            c2.cid = st.cid;
            // 模组上报 MTU 先落 UCI，随后的 ifup 一次性带上。
            let _ = crate::net::apply_mtu(&c2, st.mtu);
            // 不再用 .ok() 吞掉错误：网络配置失败必须让调用方看见原因，
            // 否则前端只能看到 net:null 而完全无从排查（实测踩过）。
            match crate::net::apply_after_dial(
                &c2,
                &st.ipv4,
                &st.ipv6,
                &st.dns,
                &st.gw4,
                &st.netmask4,
            ) {
                Ok(n) => ok(serde_json::json!({ "pdp": st, "net": n })),
                Err(e) => ok(serde_json::json!({
                    "pdp": st,
                    "net": serde_json::Value::Null,
                    "net_error": e,
                })),
            }
        }
        Err(e) => {
            // 拨号失败时补一条 `AT+EMBIND?` 体检结论。
            //
            // 逆向结论：主机侧之所以有 RNDIS，是因为 cid 被绑到了 `M-RNDIS`
            // （或 `M-MBIM`）。若绑定落在 `M-CCMNI`，数据面直接进模组自己的
            // OpenWrt，主机**必然拿不到地址** —— 而此时拨号流程会一路"成功"，
            // 只有地址始终为空。没有这条提示，现场只能靠猜。
            let mut msg = e;
            if let Some(b) = crate::modem::bind_status(at, &c2) {
                if !b.host_bound() {
                    msg.push_str(&format!("；数据通道体检：{}", b.verdict()));
                }
            }
            err(&msg)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_q() -> HashMap<String, String> {
        HashMap::new()
    }

    #[test]
    fn imei_write_requested_distinguishes_read_from_write() {
        let m = HashMap::new();
        assert!(!imei_write_requested(
            &Method::Post,
            &serde_json::json!({}),
            &m
        ));
        assert!(!imei_write_requested(
            &Method::Post,
            &serde_json::json!({ "value": "" }),
            &m
        ));
        assert!(!imei_write_requested(
            &Method::Get,
            &serde_json::json!({ "value": "490154203237518" }),
            &m
        ));
        assert!(imei_write_requested(
            &Method::Post,
            &serde_json::json!({ "value": "490154203237518", "confirm": true }),
            &m
        ));
    }

    #[test]
    fn arg_str_prefers_body_over_query() {
        let p = serde_json::json!({ "cmd": "AT+CSQ" });
        let mut q = HashMap::new();
        q.insert("cmd".to_string(), "AT+CEREG?".to_string());
        assert_eq!(arg_str(&p, &q, "cmd"), Some("AT+CSQ".to_string()));
    }

    #[test]
    fn arg_str_treats_empty_as_absent() {
        let p = serde_json::json!({ "cmd": "" });
        let mut q = HashMap::new();
        q.insert("cmd".to_string(), "AT+CSQ".to_string());
        assert_eq!(arg_str(&p, &q, "cmd"), Some("AT+CSQ".to_string()));
    }

    #[test]
    fn arg_u64_reads_both_sources() {
        let p = serde_json::json!({ "slot": 1 });
        assert_eq!(arg_u64(&p, &empty_q(), "slot"), Some(1));
        let mut q = HashMap::new();
        q.insert("mode".to_string(), "0".to_string());
        assert_eq!(arg_u64(&Json::Null, &q, "mode"), Some(0));
        assert_eq!(arg_u64(&Json::Null, &empty_q(), "mode"), None);
    }

    /// u32 参数越界必须判为非法：旧实现 `as u32` 会把 2^32+1 截成 1。
    #[test]
    fn arg_u32_rejects_overflow_and_negative() {
        let p = serde_json::json!({ "slot": 4294967296u64 });
        assert_eq!(arg_u32(&p, &empty_q(), "slot"), None);
        let p = serde_json::json!({ "slot": 1 });
        assert_eq!(arg_u32(&p, &empty_q(), "slot"), Some(1));
        let mut q = HashMap::new();
        q.insert("mode".to_string(), "-1".to_string());
        assert_eq!(arg_u32(&Json::Null, &q, "mode"), None);
    }

    #[test]
    fn arg_list_splits_query_by_comma() {
        let mut q = HashMap::new();
        q.insert("args".to_string(), "20,6,3".to_string());
        assert_eq!(arg_list(&Json::Null, &q, "args"), vec!["20", "6", "3"]);
    }

    #[test]
    fn arg_list_accepts_payload_string_for_rpc_bridge() {
        let p = serde_json::json!({ "order": "4,128" });
        let q = HashMap::new();
        assert_eq!(arg_list(&p, &q, "order"), vec!["4", "128"]);
        let p2 = serde_json::json!({ "order": ["4", "2"] });
        assert_eq!(arg_list(&p2, &q, "order"), vec!["4", "2"]);
    }

    /// `/api/time` 必须秒回内存快照，且默认服务器列表与 NTP 开关正确暴露。
    #[test]
    fn time_endpoint_returns_authority_snapshot() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let j = dispatch(
            &at,
            &cfg,
            &Method::Get,
            "/api/time",
            &empty_q(),
            &Json::Null,
        );
        assert_eq!(j["ok"], Json::Bool(true));
        let t = &j["time"];
        assert!(t["nowMs"].as_u64().unwrap_or(0) > 1_700_000_000_000);
        assert_eq!(t["nowLocal"].as_str().unwrap_or("").len(), 19);
        assert!(t["timezone"].as_str().is_some_and(|v| !v.is_empty()));
        assert!(t["timezoneSource"] == "system" || t["timezoneSource"] == "default");
        assert!(t["utcOffsetMinutes"].as_i64().is_some());
        assert_eq!(t["enabled"], Json::Bool(true));
        assert!(t["source"] == "ntp" || t["source"] == "device");
        let servers = t["servers"].as_array().expect("servers 应为数组");
        assert!(servers.iter().any(|v| v == "ntp.tencent.com"));
        assert!(servers.iter().any(|v| v == "time.cloudflare.com"));
        assert!(servers.iter().any(|v| v == "ntp.aliyun.com"));

        let off = Config {
            ntp_enable: false,
            ..Default::default()
        };
        let j = dispatch(
            &at,
            &off,
            &Method::Post,
            "/api/time/sync",
            &empty_q(),
            &Json::Null,
        );
        assert_eq!(j["ok"], Json::Bool(false));
        assert!(j["error"].as_str().unwrap_or("").contains("NTP"));
    }

    /// 模组缺席预检：沙箱环境无串口设备，默认配置必然命中「端口不存在且
    /// 无 FM350 候选」→ 必须返回带指引的错误；这是 LuCI 防卡死的核心分支。
    #[test]
    fn modem_absent_reports_when_no_fm350_anywhere() {
        let cfg = Config::default();
        let r = modem_absent(&cfg);
        let msg = r.expect("无串口环境下必须判为模组缺席");
        assert!(msg.contains("模组未识别"), "错误信息: {}", msg);
        assert!(msg.contains(&cfg.at_port), "必须带上当前配置端口: {}", msg);
    }

    /// AT 透传在模组缺席时必须被预检拦截（不得进入 AT 串行队列）。
    #[test]
    fn at_passthrough_fast_fails_when_modem_absent() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let payload = serde_json::json!({ "cmd": "AT+CSQ" });
        let j = dispatch(&at, &cfg, &Method::Post, "/api/at", &empty_q(), &payload);
        assert_eq!(j["ok"], Json::Bool(false));
        assert!(
            j["error"].as_str().unwrap().contains("模组未识别"),
            "错误信息: {}",
            j["error"]
        );
    }

    /// 端口枚举不受预检影响：模组缺席时它恰恰是用户排障的入口。
    #[test]
    fn ports_endpoint_bypasses_modem_absence_guard() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let j = dispatch(
            &at,
            &cfg,
            &Method::Get,
            "/api/ports",
            &empty_q(),
            &Json::Null,
        );
        assert_eq!(j["ok"], Json::Bool(true));
    }

    #[test]
    fn unknown_path_is_rejected() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let j = dispatch(
            &at,
            &cfg,
            &Method::Get,
            "/api/nope",
            &empty_q(),
            &Json::Null,
        );
        assert_eq!(j["ok"], Json::Bool(false));
        assert!(j["error"].as_str().unwrap().contains("未知路径"));
    }

    /// IMEI 写入必须被拦在 AT 透传口之外 —— 这是不可逆操作。
    #[test]
    fn at_passthrough_blocks_imei_write() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let payload = serde_json::json!({ "cmd": "AT+EGMREXT=1,7,\"123456789012345\"" });
        let j = dispatch(&at, &cfg, &Method::Post, "/api/at", &empty_q(), &payload);
        assert_eq!(j["ok"], Json::Bool(false), "IMEI 写入必须被拒绝");
        assert!(j["error"].as_str().unwrap().contains("IMEI"));
    }

    #[test]
    fn at_passthrough_requires_cmd() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let j = dispatch(&at, &cfg, &Method::Post, "/api/at", &empty_q(), &Json::Null);
        assert_eq!(j["error"], Json::String("缺少 cmd".into()));
    }

    #[test]
    fn events_endpoint_returns_incremental_bus_data() {
        let at = AtHandle::new();
        let cfg = Config::default();
        crate::events::publish("test_event", serde_json::json!({ "n": 1 }));
        let mut q = empty_q();
        q.insert("since".into(), "0".into());
        let j = dispatch(&at, &cfg, &Method::Get, "/api/events", &q, &Json::Null);
        assert_eq!(j["ok"], Json::Bool(true));
        assert!(j["seq"].as_u64().unwrap_or(0) > 0);
        assert!(j["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| { e["type"] == "test_event" && e["data"]["n"] == 1 }));

        // since 大于任何已分配序号时必为空增量（用 u64::MAX 避免并行测试
        // 发布事件干扰空列表断言）；非法 since 按 0 处理但不报错。
        let mut q2 = empty_q();
        q2.insert("since".into(), u64::MAX.to_string());
        let j2 = dispatch(&at, &cfg, &Method::Get, "/api/events", &q2, &Json::Null);
        assert!(j2["events"].as_array().unwrap().is_empty());
        let mut q_bad = empty_q();
        q_bad.insert("since".into(), "not-a-number".into());
        let j3 = dispatch(&at, &cfg, &Method::Get, "/api/events", &q_bad, &Json::Null);
        assert_eq!(j3["ok"], Json::Bool(true));
    }

    #[test]
    fn sms_session_route_uses_lease_registry() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let open = dispatch(
            &at,
            &cfg,
            &Method::Post,
            "/api/sms",
            &empty_q(),
            &serde_json::json!({ "action": "session_open", "ttl_ms": 60000 }),
        );
        assert_eq!(open["ok"], Json::Bool(true));
        let id = open["sessionId"].as_u64().expect("sessionId");
        let renew = dispatch(
            &at,
            &cfg,
            &Method::Post,
            "/api/sms",
            &empty_q(),
            &serde_json::json!({ "action": "session_renew", "session_id": id, "ttl_ms": 60000 }),
        );
        assert_eq!(renew["ok"], Json::Bool(true));
        let rel = dispatch(
            &at,
            &cfg,
            &Method::Post,
            "/api/sms",
            &empty_q(),
            &serde_json::json!({ "action": "session_release", "session_id": id }),
        );
        assert_eq!(rel["ok"], Json::Bool(true));
        let renew_after = dispatch(
            &at,
            &cfg,
            &Method::Post,
            "/api/sms",
            &empty_q(),
            &serde_json::json!({ "action": "session_renew", "session_id": id, "ttl_ms": 60000 }),
        );
        assert_eq!(renew_after["ok"], Json::Bool(false));
    }
    #[test]
    fn status_returns_explicit_standby_when_modem_absent() {
        let at = AtHandle::new();
        let cfg = Config {
            at_port: "/dev/fm350-not-exist-status".into(),
            ..Default::default()
        };
        if crate::at::any_fm350_present(&cfg) {
            return; // 带真实模组的开发机跳过
        }
        let j = dispatch(
            &at,
            &cfg,
            &Method::Get,
            "/api/status",
            &empty_q(),
            &Json::Null,
        );
        assert_eq!(j["ok"], Json::Bool(true));
        assert_eq!(j["status"]["modem_present"], Json::Bool(false));
        assert_eq!(j["status"]["modem_state"], Json::String("absent".into()));
        assert_eq!(j["status"]["at_ready"], Json::Bool(false));
        assert!(j["status"]["reason"]
            .as_str()
            .unwrap()
            .contains("模组未识别"));
    }

    #[test]
    fn task_submit_dial_fast_fails_when_modem_absent() {
        let at = AtHandle::new();
        let cfg = Config {
            at_port: "/dev/fm350-not-exist-task".into(),
            ..Default::default()
        };
        if crate::at::any_fm350_present(&cfg) {
            return;
        }
        let payload = serde_json::json!({ "kind": "dial" });
        let j = dispatch(
            &at,
            &cfg,
            &Method::Post,
            "/api/task/submit",
            &empty_q(),
            &payload,
        );
        assert_eq!(j["ok"], Json::Bool(false));
        assert!(j["error"].as_str().unwrap().contains("模组未识别"));
    }

    #[test]
    fn sms_smsc_actions_fast_fail_when_modem_absent() {
        let at = AtHandle::new();
        let cfg = Config {
            at_port: "/dev/fm350-not-exist-smsc".into(),
            ..Default::default()
        };
        if crate::at::any_fm350_present(&cfg) {
            return;
        }
        for action in ["get_smsc", "set_smsc"] {
            let payload = serde_json::json!({ "action": action, "number": "+8613800000000" });
            let j = dispatch(&at, &cfg, &Method::Post, "/api/sms", &empty_q(), &payload);
            assert_eq!(j["ok"], Json::Bool(false), "action={}", action);
            assert!(
                j["error"].as_str().unwrap().contains("模组未识别"),
                "action={}",
                action
            );
        }
    }
}
