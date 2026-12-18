//! 设备探测、数据面健康度与公网连通性探测。
//!
//! 只做**观测**，不做任何写操作。三个观测维度对应三类不同性质的故障：
//!
//! | 维度 | 回答的问题 | 典型故障 |
//! |---|---|---|
//! | [`detect_dev`] | 数据网卡还在不在 | USB 重枚举、模组掉电、USB 模式切换 |
//! | [`data_plane_stalled`] | 端点有没有卡死 | 与其它 modem 插件争抢导致的 URB stall |
//! | [`check_connectivity4`] / [`check_connectivity6`] | 真能出公网吗 | 基带附着但核心网承载丢失 |

use super::shell::{real, sq};
use crate::at::{find_usb_attr, looks_like_fm350_usb};
use crate::config::Config;
use std::fs;
use std::path::PathBuf;

/// 可能的 RNDIS / ECM / NCM / MBIM 数据通道驱动。
///
/// 注意这里**没有** `ccmni`：那是模组内部 AP 域的 CCCI 网卡，主机侧不存在
/// （详见 `modem::bind` 的逆向结论）。
pub const DATA_DRIVERS: &[&str] = &["rndis_host", "cdc_ether", "cdc_ncm", "qmi_wwan", "mbim"];

/// 读取网卡对应 USB 设备的 sysfs 属性（逐级向上）。
fn dev_usb_attr(name: &str, attr: &str) -> Option<String> {
    find_usb_attr(
        &PathBuf::from(format!("/sys/class/net/{}/device", name)),
        attr,
    )
}

fn is_fm350_data_dev(name: &str) -> bool {
    let vid = dev_usb_attr(name, "idVendor").unwrap_or_default();
    let pid = dev_usb_attr(name, "idProduct").unwrap_or_default();
    let vendor = dev_usb_attr(name, "manufacturer").unwrap_or_default();
    let product = dev_usb_attr(name, "product").unwrap_or_default();
    looks_like_fm350_usb(&vid, &pid, &vendor, &product)
}

/// 探测数据通道网卡名。
///
/// `data_dev=auto` 只接受 USB 描述符匹配 FM350 的网卡：同机可能挂着
/// 手机 USB 共享网络、其它厂商的 RNDIS/CDC 设备，甚至普通以太网口。旧实现
/// 会退而选择任意 CDC 网卡或按 `eth2/eth3/wwan0/usb0` 猜名，导致无模组时
/// 插件把宿主 WAN/LAN 网口当成 FM350 数据网卡，参与路由守卫/数据面自愈，
/// 反而拖死路由器网络。
///
/// 实机 FM350-GL 枚举为 MediaTek `0e8d:7127`（`product=FM350-GL`，
/// `manufacturer=Fibocom Wireless Inc.`），部分固件为 Fibocom `2cb7`；
/// 两种 VID 都必须识别。明确配置 `data_dev` 时仍要求网卡确实存在。
pub fn detect_dev(cfg: &Config) -> Option<String> {
    if cfg.data_dev != "auto" && !cfg.data_dev.is_empty() {
        let exists = fs::metadata(format!("/sys/class/net/{}", cfg.data_dev)).is_ok();
        return exists.then(|| cfg.data_dev.clone());
    }
    let entries = fs::read_dir("/sys/class/net").ok()?;
    let mut candidates: Vec<String> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let driver = fs::read_link(entry.path().join("device/driver"))
            .map(|p| {
                p.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string()
            })
            .unwrap_or_default();
        if DATA_DRIVERS.iter().any(|d| driver.contains(d)) && is_fm350_data_dev(&name) {
            candidates.push(name);
        }
    }
    // readdir 顺序不稳定，排序保证同构环境行为可复现
    candidates.sort();
    candidates.into_iter().next()
}

// ---------------------------------------------------------------- 防火墙区

/// 定位 wan 防火墙区的下标。
///
/// 原先硬编码 `firewall.@zone[0]`，但 `@zone[N]` 是**按配置文件出现顺序**取的，
/// 并非一定是 wan 区（实验固件的 `@zone[0]` 就是 lan 区，wan 区在
/// `@zone[1]`）。把蜂窝接口登记进 lan 区会让 fw4 把它并入 LAN 规则
/// （input/forward 全 ACCEPT），既拿不到 masq 又与 wan 区配置自相矛盾。
///
/// 优先匹配 `name='wan'`；少数配置没有 name，则以 network 列表含 `wan`/`wan6` 兜底。
pub fn wan_zone_index() -> Option<usize> {
    let (ok, out) = real("uci show firewall 2>/dev/null | grep -c '=zone$'");
    if !ok {
        return None;
    }
    let n: usize = out.trim().parse().unwrap_or(0);
    let mut fallback: Option<usize> = None;
    for i in 0..n {
        let (ok_name, name) = real(&format!("uci -q get firewall.@zone[{}].name", i));
        if ok_name && name.trim() == "wan" {
            return Some(i);
        }
        if fallback.is_none() {
            let (ok_nets, nets) = real(&format!("uci -q get firewall.@zone[{}].network", i));
            if ok_nets && nets.split_whitespace().any(|x| x == "wan" || x == "wan6") {
                fallback = Some(i);
            }
        }
    }
    fallback
}

/// 判断某个 uci 列表是否已包含指定项（用于让 add_list 幂等）。
pub fn uci_list_contains(key: &str, item: &str) -> bool {
    let (ok, out) = real(&format!("uci -q get {}", key));
    ok && out.split_whitespace().any(|x| x == item)
}

/// 找出同样绑定在该数据网卡上的**非本插件** uci 接口。
///
/// 典型场景：设备上另装了其它 modem 管理插件（如 ModemManager），它们也会
/// 在同一个网卡上建接口并周期性拨号、改写接口。两个守护同时操作一块模组会
/// 互相打断（接口反复 down/up、AT 口争用），最终把数据端点打到 stall ——
/// 表现为「配置全对却就是上不了网」。
pub fn foreign_ifaces_on_dev(cfg: &Config, dev: &str) -> Vec<String> {
    let script = format!(
        "for s in $(uci -q show network 2>/dev/null | sed -n 's/^network\\.\\([^.=]*\\)=interface$/\\1/p'); do \
         d=$(uci -q get network.$s.device 2>/dev/null); \
         [ -z \"$d\" ] && d=$(uci -q get network.$s.ifname 2>/dev/null); \
         [ \"$d\" = {} ] && echo \"$s\"; \
         done",
        sq(dev)
    );
    let (_, out) = real(&script);
    out.lines()
        .map(|l| l.trim().to_string())
        .filter(|n| !n.is_empty() && n != &cfg.iface && n != &cfg.iface_v6)
        .collect()
}

// ---------------------------------------------------------------- 数据面健康

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DataHealth {
    pub rx_packets: u64,
    pub tx_packets: u64,
    pub tx_errors: u64,
    /// 本次采样前是否**主动发过**探测包。
    ///
    /// 只有它为 true 时，才允许判定「冻结」形态的 stall —— 详见
    /// [`data_plane_stalled`] 对两种形态的说明。
    pub probe_sent: bool,
}

/// 读取数据网卡收发统计（走 sysfs，成本极低，可每轮调用）。
///
/// `probe = true` 时先向 [`NET_CHECK_TARGETS_V4`] 发一个 ICMP 再采样，制造一次
/// **确定的发包尝试**。冻结形态的 stall 在计数上与「链路空闲」长得一模一样
/// （两个计数器都不动），不主动发包就无法区分；而漏判的代价是整条链路持续
/// 不通，一个包的开销可以忽略。
pub fn data_health(dev: &str, probe: bool) -> Option<DataHealth> {
    let mut sent = false;
    if probe {
        if let Some(target) = NET_CHECK_TARGETS_V4.first() {
            // 只发一个包、短超时：目的是制造一次 xmit 尝试，不关心是否收到回应。
            let _ = real(&format!(
                "ping -c 1 -W 2 -I {} {} >/dev/null 2>&1",
                dev, target
            ));
            sent = true;
        }
    }
    let rd = |n: &str| -> Option<u64> {
        fs::read_to_string(format!("/sys/class/net/{}/statistics/{}", dev, n))
            .ok()
            .and_then(|s| s.trim().parse().ok())
    };
    Some(DataHealth {
        rx_packets: rd("rx_packets")?,
        tx_packets: rd("tx_packets")?,
        tx_errors: rd("tx_errors")?,
        probe_sent: sent,
    })
}

/// 判定数据面是否卡死。
///
/// USB 数据端点 stall 有两种形态，都必须覆盖 —— 只认第一种会在故障**最严重**
/// 的阶段反而检测不到：
///
/// | 形态 | 表现 | 成因 |
/// |---|---|---|
/// | A 挣扎期 | `tx_errors` 涨而 `tx_packets` 不动 | 端点 halted，每次提交 URB 都记一次错误、包却发不出去 |
/// | B 冻结期 | `tx_errors` 与 `tx_packets` **同时**不再变化 | 队列已被 `netif_stop_queue` 永久停止，连提交机会都没有 |
///
/// 实机（FM350-GL）连续观测到的演进：A 阶段 `tx_packets` 停在 1、`tx_errors`
/// 从百级涨到 787；随后进入 B 阶段，两个计数器 30 秒内全部零增量，此时
/// `rx_packets` 恒为 0、ARP 停在 INCOMPLETE。旧判据只认 A，于是 B 阶段
/// `data_guard` 全程静默（日志零条），只能靠 `net_guard` 反复重拨，而重拨
/// 根本不碰 USB 层，最终一路升到第 7 级仍无效。
///
/// 形态 B 的判定**必须**以 `cur.probe_sent` 为前提：不先制造发包尝试，它与
/// 「链路空闲」在数值上无法区分，会把空闲误判成卡死。
///
/// 不用「RX 不增长」作判据：空闲链路上本来就没有下行流量。
pub fn data_plane_stalled(prev: &DataHealth, cur: &DataHealth) -> bool {
    let struggling = cur.tx_errors > prev.tx_errors && cur.tx_packets <= prev.tx_packets;
    let frozen =
        cur.probe_sent && cur.tx_packets <= prev.tx_packets && cur.tx_errors <= prev.tx_errors;
    struggling || frozen
}

/// 判定「模组侧 RNDIS 未绑定」形态：**主机确实在发包，却从未收到任何下行帧**。
///
/// 与 [`data_plane_stalled`] 的区别：stall 是主机 USB 端点卡死（TX 发不出去，
/// `tx_errors` 涨或 TX 冻结）；本判据是 TX 稳定增长、`tx_errors` 不动，但
/// `rx_packets` 恒为 0 —— 帧已经送到模组，MD 侧没有把 PDN 绑定到 RNDIS
/// 实例上。逆向 `modem.img` 可见 D2RM 绑定状态机（`state = bind, ignore`、
/// `action_going`、`can not bind, drop`），绑定结果由 `+EMBIND: %d` URC 上报。
///
/// 这类故障在主机侧无解：重建接口、去激活重拨、复位 USB 端点都不触碰 MD
/// 内部绑定，实机表现为 `net_guard` 反复升级、`fm350v6` 每 40 秒刷新却始终
/// 无下行。必须由固件侧 `atproxy` 在模组内部下发 `AT+EMBIND`。
///
/// 但「主机侧自愈无解」只成立于**已刷配套固件**的设备：本判据只说明当前
/// 没有下行帧，无法证明设备刷了会自动绑定的 rootfs。插件侧因此保留
/// [`crate::daemon::guard::UnboundPolicy`] 兜底（`auto` 超时回落 /
/// `legacy` 不抑制），让未刷配套固件的设备继续按冷却分级自愈。
///
/// 判据要求 `cur.probe_sent`（本轮确实主动发过一个探测包）且连续两轮
/// `rx_packets == 0`，避免把空闲链路误判为未绑定；一旦出现任何下行帧即解除。
pub fn downlink_unbound(prev: &DataHealth, cur: &DataHealth) -> bool {
    cur.probe_sent
        && cur.rx_packets == 0
        && prev.rx_packets == 0
        && cur.tx_packets > prev.tx_packets
        && cur.tx_errors <= prev.tx_errors
}

// ---------------------------------------------------------------- 公网连通性

/// IPv4 连通性探测目标（任一可达即判定该栈连通）。
///
/// 选型依据：双公共 DNS 的 ICMP 在国内蜂窝/宽带链路上基本恒可达，两者同时
/// 失联基本可断定是本机链路问题而非目标故障；仅当全部目标在超时内无应答
/// 才判定该栈断网，避免单目标抖动误触发恢复动作。
pub const NET_CHECK_TARGETS_V4: &[&str] = &["223.5.5.5", "119.29.29.29"];

/// IPv6 连通性探测目标（与 v4 同构的双目标设计）。
pub const NET_CHECK_TARGETS_V6: &[&str] = &["2400:3200::1", "2402:4e00::"];

/// 探测单个目标：ICMP echo，绑定数据网卡发出。
///
/// 为什么绑定 `-I <dev>`：多 WAN 场景下 IPv4 默认路由可能指向别的接口
/// （metric 更优），不绑定网卡会把「别的 WAN 通」误判成蜂窝链路通。
/// BusyBox ping 的 `-I` 接受网卡名；IPv6 目标优先走 `ping`，老固件的
/// BusyBox 未合并 ping6 应用时回退 `ping6`。
fn ping_iface(dev: &str, target: &str, timeout: u32) -> bool {
    let v4 = real(&format!(
        "ping -c 1 -W {} -I {} {} >/dev/null 2>&1",
        timeout, dev, target
    ));
    if v4.0 {
        return true;
    }
    if target.contains(':') {
        return real(&format!(
            "ping6 -c 1 -W {} -I {} {} >/dev/null 2>&1",
            timeout, dev, target
        ))
        .0;
    }
    false
}

/// IPv4 公网连通性探测：全部目标不可达才返回 false。
///
/// 判据是「真正能出去」，而不是「模组侧有地址」——PDP 激活、CGPADDR 有值
/// 甚至 ARP 网关可解析都不代表运营商侧会话健康（基带附着但核心网承载丢失
/// 时模组仍会代理 ARP 应答）。
pub fn check_connectivity4(dev: &str) -> bool {
    NET_CHECK_TARGETS_V4.iter().any(|t| ping_iface(dev, t, 3))
}

/// IPv6 公网连通性探测：与 v4 完全独立，任一目标可达即判定 v6 连通。
pub fn check_connectivity6(dev: &str) -> bool {
    NET_CHECK_TARGETS_V6.iter().any(|t| ping_iface(dev, t, 3))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stalled_judges_tx_errors_not_idle_rx() {
        let a = DataHealth {
            rx_packets: 0,
            tx_packets: 2,
            tx_errors: 100,
            probe_sent: true,
        };
        // 形态 A（挣扎期）：包发不出去（tx_packets 不动），错误计数却在涨
        let stalled = DataHealth {
            rx_packets: 0,
            tx_packets: 2,
            tx_errors: 145,
            probe_sent: true,
        };
        assert!(data_plane_stalled(&a, &stalled));

        // 正常链路：tx_packets 在涨（即便同时有零星错误）
        let healthy = DataHealth {
            rx_packets: 0,
            tx_packets: 30,
            tx_errors: 101,
            probe_sent: true,
        };
        assert!(!data_plane_stalled(&a, &healthy));

        // 空闲链路：计数完全不变且**没发过探测包**，不算 stall（没流量是正常的）
        let idle = DataHealth {
            rx_packets: 0,
            tx_packets: 2,
            tx_errors: 100,
            probe_sent: false,
        };
        assert!(!data_plane_stalled(&a, &idle));
    }

    #[test]
    fn stalled_detects_frozen_queue_when_probe_sent() {
        // 形态 B（冻结期）：队列被 netif_stop_queue 永久停止后，两个计数器
        // 同时不再变化（实机：tx=1 / rx=0 / tx_err 冻结在 787）。只要本帧
        // 确实发过探测包，就应判 stall —— 这是旧判据漏掉、导致 data_guard
        // 全程静默的形态。
        let prev = DataHealth {
            rx_packets: 0,
            tx_packets: 1,
            tx_errors: 787,
            probe_sent: false,
        };
        let frozen = DataHealth {
            rx_packets: 0,
            tx_packets: 1,
            tx_errors: 787,
            probe_sent: true,
        };
        assert!(data_plane_stalled(&prev, &frozen));

        // 同样的计数，但没有发过探测包：无法与空闲区分，不能判 stall。
        assert!(!data_plane_stalled(&prev, &prev));
    }

    #[test]
    fn detect_dev_requires_existing_explicit_device() {
        let cfg = Config {
            data_dev: "fm350-test-nonexistent0".into(),
            ..Default::default()
        };
        assert_eq!(detect_dev(&cfg), None);
    }

    #[test]
    fn detect_dev_auto_does_not_guess_unrelated_eth2() {
        let cfg = Config::default();
        // 自动模式只认描述符匹配 FM350（2cb7 或 0e8d:7127）的 USB 网卡，
        // 不再按 eth2/eth3 等常见名猜测；CI/沙箱无模组时必须返回 None。
        if std::path::Path::new("/sys/class/net/eth2").exists() && is_fm350_data_dev("eth2") {
            return; // 带真实模组的开发机跳过
        }
        assert_eq!(detect_dev(&cfg), None);
    }

    #[test]
    fn data_drivers_exclude_ap_side_ccmni() {
        // ccmni 属于模组内部 AP 域，主机侧永远不该把它选作数据网卡
        assert!(!DATA_DRIVERS.iter().any(|d| d.contains("ccmni")));
        assert!(DATA_DRIVERS.contains(&"rndis_host"));
        assert!(DATA_DRIVERS.contains(&"cdc_ether"));
    }
}

#[cfg(test)]
mod downlink_tests {
    use super::{downlink_unbound, DataHealth};

    fn h(rx: u64, tx: u64, err: u64, sent: bool) -> DataHealth {
        DataHealth {
            rx_packets: rx,
            tx_packets: tx,
            tx_errors: err,
            probe_sent: sent,
        }
    }

    #[test]
    fn unbound_when_tx_grows_without_any_rx() {
        let prev = h(0, 100, 0, true);
        let cur = h(0, 108, 0, true);
        assert!(downlink_unbound(&prev, &cur));
    }

    #[test]
    fn any_rx_clears_unbound() {
        let prev = h(0, 100, 0, true);
        let cur = h(3, 108, 0, true);
        assert!(!downlink_unbound(&prev, &cur));
        let prev2 = h(7, 100, 0, true);
        let cur2 = h(7, 108, 0, true);
        assert!(!downlink_unbound(&prev2, &cur2));
    }

    #[test]
    fn idle_and_stall_are_not_unbound() {
        // 空闲：本轮没主动发包
        assert!(!downlink_unbound(&h(0, 100, 0, true), &h(0, 108, 0, false)));
        // TX 冻结（端点 stall 形态 B），交给 data_plane_stalled
        assert!(!downlink_unbound(&h(0, 100, 0, true), &h(0, 100, 0, true)));
        // tx_errors 增长（端点 stall 形态 A）
        assert!(!downlink_unbound(&h(0, 100, 3, true), &h(0, 108, 9, true)));
    }
}
