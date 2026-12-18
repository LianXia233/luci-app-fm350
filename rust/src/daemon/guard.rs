//! 保活与自愈：数据面健康巡检 + 公网连通性保活。
//!
//! ## 两层，互不替代
//!
//! | 层 | 看什么 | 说明 |
//! |---|---|---|
//! | 数据面健康（`data_guard`） | 数据网卡的 `tx_errors` / `tx_packets` 计数器 | 发现 USB 数据端点 stall —— ARP 能通、地址路由都在，但一个包都发不出去 |
//! | 公网连通性（`net_guard`） | 绑定数据网卡向公共 DNS 发 ICMP | 发现「拿到地址却出不去」—— PDP 激活、地址/路由/网关 ARP 都正常，但运营商侧承载异常 |
//!
//! 两者都不能省：数据面 stall 时 ICMP 会失败，看起来像断网；而承载异常时
//! 数据面计数器完全正常。只留一层会各自漏掉另一类故障。
//!
//! ## 分级与冷却
//!
//! 恢复动作按**针对性**分级（复位 USB 端点 → 复位网卡 → 重拨 → 重启模组），
//! 同级反复无效才升级。第一级取的不是「代价最小」而是「最对症」：数据面 stall
//! 的根因在 USB 端点，只复位 netdev 层（`ip link down/up`）修不好它，跳过这一级
//! 会让故障一路升级到重拨乃至重启模组 —— PDP 与射频本就是好的，白白断网且仍然
//! 修不好（实机即如此：net_guard 一路升到第 7 级全部无效）。
//! 每级之间强制冷却：重拨一次要几十秒，期间整条链路是断的，探测目标抖动时
//! 若不冷却会把链路反复打断（恢复风暴）。

use std::time::{Duration, Instant};

use crate::at::AtHandle;
use crate::config::Config;
use crate::modem;
use crate::net;
use crate::net::DataHealth;
use crate::{infof, warnf};

use super::dial::redial;

/// 数据面自愈的冷却时间：同一级恢复动作至少要间隔这么久。
pub const RECOVER_COOLDOWN: Duration = Duration::from_secs(300);

/// 自愈等级上限。动作序列为：1 USB 端点 → 2 网卡 → 3 重拨 → 4 重启模组。
/// 第 4 级已是代价最大的手段；此前没有上限，`recover_level` 会随每轮无进展
/// 无限累加（实机日志出现「第 93 级自愈」），导致每 300 s 重启模组一次、
/// 永无止境。到顶后不再重启，转入退避并提示人工排查。
pub const MAX_RECOVER_LEVEL: u32 = 4;

/// 计算下一级自愈等级，封顶在 [`MAX_RECOVER_LEVEL`]。
/// 抽成纯函数便于单测覆盖「到顶后不再升级」这一关键行为；
/// `saturating_add` 防止异常大的 `current` 溢出回绕到 0 反复重启。
pub fn next_recover_level(current: u32) -> u32 {
    current.saturating_add(1).min(MAX_RECOVER_LEVEL)
}

/// 自愈到顶后的退避时长：期间不再执行任何自愈动作，只记录告警。
/// 到顶意味着四级手段全部无效，根因大概率在模组/固件侧，继续重启只会
/// 反复制造断网。退避结束后重置等级重新尝试，避免永久躺平。
pub const RECOVER_EXHAUSTED_BACKOFF: Duration = Duration::from_secs(1800);

/// 公网连通性保活的恢复冷却时间（每栈独立计时）。
pub const NET_GUARD_COOLDOWN: Duration = Duration::from_secs(300);

/// 数据面自愈：连续多少轮无进展才动手。
///
/// 单轮误判代价太大（重拨会断网），所以必须累计。轮数由 `data_guard_rounds`
/// 配置，最小 1。
pub const DATA_GUARD_MIN_ROUNDS: u32 = 1;

/// 连续多少轮「TX 在涨、RX 恒 0」才判定模组侧 RNDIS 未绑定。
/// 单轮可能是网卡刚枚举或探测包未发出，必须累计。
pub const DOWNLINK_UNBOUND_ROUNDS: u32 = 3;

/// `unbound_fallback_secs` 的合法范围（秒）：低于 30 s 还没等连续 3 轮判据
/// 成立就回落，等于没有抑制；高于 1 h 会让没有配套固件的设备躺平太久。
pub const UNBOUND_FALLBACK_MIN_SECS: u64 = 30;
pub const UNBOUND_FALLBACK_MAX_SECS: u64 = 3600;

// ---------------------------------------------------------------- 未绑定兜底策略

/// 「模组侧 RNDIS 未绑定」时主机侧自愈的处置方式。
///
/// r3/r4 无条件抑制自愈，隐含前提是设备刷了配套固件（atproxy 2.3.0）由模组
/// 内部完成绑定。**没有配套固件时这个前提不成立**：旧 rootfs、其它固件分支，
/// 甚至网卡刚枚举导致的判据误判，都会让插件永久停止自愈。三态策略把前提显式化：
/// - [`UnboundPolicy::Auto`]：先抑制一段时间等自动绑定，超时自动回落（默认，零配置可用）；
/// - [`UnboundPolicy::Assisted`]：确认刷了配套固件，持续抑制；
/// - [`UnboundPolicy::Legacy`]：确认没刷配套固件，保留主机侧分级自愈。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnboundPolicy {
    Auto,
    Assisted,
    Legacy,
}

impl UnboundPolicy {
    /// 未识别取值一律按 `Auto` 处理（UCI 是纯文本，拼错不能让自愈停摆）。
    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "assisted" => Self::Assisted,
            "legacy" => Self::Legacy,
            _ => Self::Auto,
        }
    }

    pub fn from_config(cfg: &Config) -> Self {
        Self::parse(&cfg.unbound_policy)
    }
}

/// `auto` 策略的回落后限（非法 UCI 值也夹到合法区间）。
pub fn fallback_from(cfg: &Config) -> Duration {
    Duration::from_secs(
        cfg.unbound_fallback_secs
            .clamp(UNBOUND_FALLBACK_MIN_SECS, UNBOUND_FALLBACK_MAX_SECS),
    )
}

/// 本轮是否应当抑制主机侧自愈（纯函数，便于单测）。
///
/// `elapsed` 是进入未绑定态至今的时长；`None` 表示刚进入或从未进入，此时
/// `auto` 仍先抑制一轮，避免第一帧抖动就触发恢复动作。
/// 注意：这里只决定 `DataGuard` / `NetGuard`，**不决定 IPv6 维护** —— 后者
/// 只看原始判据，任何策略下都不刷新 `fm350v6`。
pub fn suppression_active(
    policy: UnboundPolicy,
    unbound: bool,
    elapsed: Option<Duration>,
    fallback: Duration,
) -> bool {
    if !unbound {
        return false;
    }
    match policy {
        UnboundPolicy::Assisted => true,
        UnboundPolicy::Legacy => false,
        UnboundPolicy::Auto => elapsed.map(|t| t < fallback).unwrap_or(true),
    }
}

// ---------------------------------------------------------------- 数据面

/// 数据面健康巡检状态。
#[derive(Default)]
pub struct DataGuard {
    /// 连续判定为 stall 的轮数。
    stall_rounds: u32,
    /// 上一轮的收发统计（判据是比较增量，不是绝对值）。
    last_health: Option<DataHealth>,
    /// 已完成到第几级自愈。
    recover_level: u32,
    /// 上次执行恢复动作的时刻。
    last_recover: Option<Instant>,
    /// 自愈到顶（等级封顶）后进入退避的起点；期间不再执行任何恢复动作。
    exhausted_since: Option<Instant>,
    /// 到顶告警是否已打印，避免退避期间每轮刷日志。
    exhausted_notified: bool,
    /// 连续判定「模组侧未绑定」的轮数。
    unbound_rounds: u32,
    /// 当前是否处于「模组侧未绑定」状态（供 net_guard 抑制无效自愈）。
    unbound: bool,
    /// 上次打印未绑定告警的时刻，避免每轮刷日志。
    last_unbound_warn: Option<Instant>,
    /// 进入未绑定态的时刻（`auto` 策略据此判断是否该回落）。
    unbound_since: Option<Instant>,
    /// 是否已打印过「自动回落」告警，避免每轮刷日志。
    fallback_notified: bool,
}

impl DataGuard {
    pub fn new() -> Self {
        Self::default()
    }

    /// 一轮数据面巡检。
    pub fn tick(&mut self, at: &AtHandle, cfg: &Config) {
        if !cfg.enabled {
            return;
        }
        // 判据采样与自愈开关解耦：关掉 data_guard 只代表「不执行本层恢复
        // 动作」，未绑定结论仍要交给 NetGuard / V6Watch，否则关闭数据面
        // 自愈的设备会重新出现每约 40 s 的接口抖动。
        let healthy = self.observe(cfg);
        let suppressed = self.suppression_active(cfg);
        self.note_fallback(cfg, suppressed);
        // 模组侧 RNDIS 未绑定属于 MD 内部状态机问题，主机侧复位端点 /
        // 重拨 / 重建接口都不对症。**仅在配套固件确实会在模组内部完成
        // 绑定时**才持续跳过自愈分级；auto 超时 / legacy 策略要回落，
        // 让没有配套固件的设备继续按冷却分级自愈，不永久躺平。
        if suppressed {
            return;
        }
        if !cfg.data_guard {
            return;
        }
        if healthy {
            return;
        }
        let rounds_needed = cfg.data_guard_rounds.max(DATA_GUARD_MIN_ROUNDS);
        if self.stall_rounds < rounds_needed {
            return;
        }
        // 自愈已到顶：四级手段全部无效，进入退避。期间只提醒一次，
        // 不再重启模组 —— 否则每 300 s 重启一次会把链路无限打断。
        if let Some(since) = self.exhausted_since {
            if !cooled(Some(since), RECOVER_EXHAUSTED_BACKOFF) {
                return;
            }
            // 退避结束：重置等级重新尝试，避免无配套固件/真故障的设备永久躺平。
            infof!("数据面自愈退避结束，重置自愈等级后重新尝试");
            self.exhausted_since = None;
            self.exhausted_notified = false;
            self.recover_level = 0;
        }
        if !cooled(self.last_recover, RECOVER_COOLDOWN) {
            return;
        }
        self.escalate(at, cfg);
    }

    /// 采样并更新 stall 计数；返回本轮数据面是否健康。
    fn observe(&mut self, cfg: &Config) -> bool {
        let Some(dev) = net::detect_dev(cfg) else {
            return true;
        };
        // probe = true：先发一个包再采样，否则「冻结」形态与空闲无法区分，
        // 见 net::data_plane_stalled 对 A/B 两种形态的说明。
        let Some(cur) = net::data_health(&dev, true) else {
            // 读不到统计（网卡刚消失）：既不能判健康也不能判 stall，跳过
            return true;
        };
        let Some(prev) = self.last_health else {
            // 首轮只取基线，不判 stall
            self.last_health = Some(cur);
            return true;
        };
        self.last_health = Some(cur);

        let was_unbound = self.unbound;
        if net::downlink_unbound(&prev, &cur) {
            self.unbound_rounds += 1;
        } else {
            self.unbound_rounds = 0;
        }
        self.unbound = self.unbound_rounds >= DOWNLINK_UNBOUND_ROUNDS;
        if self.unbound {
            if self.unbound_since.is_none() {
                self.unbound_since = Some(Instant::now());
            }
            if !was_unbound || cooled(self.last_unbound_warn, RECOVER_COOLDOWN) {
                let hint = match UnboundPolicy::from_config(cfg) {
                    UnboundPolicy::Assisted => {
                        "已配置 assisted（配套固件）：持续抑制主机侧自愈，等待模组内部完成绑定"
                    }
                    UnboundPolicy::Legacy => {
                        "已配置 legacy（非配套固件）：保留主机侧分级自愈（每级冷却 300 s）"
                    }
                    UnboundPolicy::Auto => {
                        "auto：先抑制无效自愈等待配套固件自动绑定，超时将自动回落主机侧自愈"
                    }
                };
                warnf!(format_args!(
                    "数据面连续 {} 轮只有上行没有下行（TX 增长、RX 恒 0）：模组侧 RNDIS 未绑定到 PDN；{}",
                    self.unbound_rounds, hint
                ));
                self.last_unbound_warn = Some(Instant::now());
            }
        } else {
            self.unbound_since = None;
            if was_unbound {
                infof!(format_args!("模组侧下行已恢复，解除未绑定抑制"));
            }
        }

        let stalled = net::data_plane_stalled(&prev, &cur);
        if stalled {
            self.stall_rounds += 1;
        } else {
            // 恢复进展即清零，同时把自愈等级一起退回去：下次再出问题
            // 仍从代价最小的第 1 级开始试。
            self.stall_rounds = 0;
            self.recover_level = 0;
            // 数据面自己恢复了就退出退避，下次故障从头开始。
            self.exhausted_since = None;
            self.exhausted_notified = false;
        }
        !stalled
    }

    /// 模组侧 RNDIS 是否未绑定（**原始判据**：供 V6Watch 抑制 IPv6 维护，
    /// 与兜底策略无关；任意下行帧出现即解除）。
    pub fn downlink_unbound(&self) -> bool {
        self.unbound
    }

    /// 本轮对主机侧自愈的「有效抑制」结论（供 `NetGuard` 使用）。
    ///
    /// 与 [`Self::downlink_unbound`] 的区别：前者是物理判据，这里叠加了
    /// `unbound_policy` 与 `auto` 的等待窗口。未刷配套固件的设备不能只因为
    /// 「没有下行帧」就永远放弃主机侧恢复动作。
    pub fn suppression_active(&self, cfg: &Config) -> bool {
        suppression_active(
            UnboundPolicy::from_config(cfg),
            self.unbound,
            self.unbound_since.map(|t| t.elapsed()),
            fallback_from(cfg),
        )
    }

    /// 策略生效 / 自动回落时打印一次明确告警，避免被误认为插件"躺平"。
    fn note_fallback(&mut self, cfg: &Config, suppressed: bool) {
        if !self.unbound {
            self.fallback_notified = false;
            return;
        }
        if suppressed || self.fallback_notified {
            return;
        }
        self.fallback_notified = true;
        let waited = self
            .unbound_since
            .map(|t| t.elapsed().as_secs())
            .unwrap_or(0);
        match UnboundPolicy::from_config(cfg) {
            UnboundPolicy::Auto => warnf!(format_args!(
                "未绑定已持续 {} 秒，仍未检测到配套固件在模组内部完成绑定：自动恢复主机侧分级自愈（每级冷却 300 s）；建议刷入 atproxy 2.3.0 固件，或把 unbound_policy 设为 assisted",
                waited
            )),
            UnboundPolicy::Legacy => infof!(format_args!(
                "未绑定策略为 legacy（非配套固件）：保留主机侧分级自愈，IPv6 维护仍按未绑定形态抑制"
            )),
            UnboundPolicy::Assisted => {}
        }
    }

    /// 执行下一级自愈动作（等级封顶在 [`MAX_RECOVER_LEVEL`]）。
    fn escalate(&mut self, at: &AtHandle, cfg: &Config) {
        // 等级封顶：到顶后不再继续 +1，而是进入退避。修复此前
        // 「第 4 级及以上每级都 CFUN 重启、无限升级」的问题。
        let level = next_recover_level(self.recover_level);
        if self.recover_level >= MAX_RECOVER_LEVEL {
            if !self.exhausted_notified {
                warnf!(format_args!(
                    "数据面自愈已到最高级（第 {} 级：重启模组）仍未恢复，进入 {} 分钟退避；\
                     期间不再重复重启，建议排查固件/RNDIS 绑定或 SIM/注册状态",
                    MAX_RECOVER_LEVEL,
                    RECOVER_EXHAUSTED_BACKOFF.as_secs() / 60
                ));
                self.exhausted_notified = true;
            }
            if self.exhausted_since.is_none() {
                self.exhausted_since = Some(Instant::now());
            }
            return;
        }
        warnf!(format_args!(
            "数据面连续 {} 轮无进展（tx_errors 增长而 tx_packets 不动），执行第 {} 级自愈",
            self.stall_rounds, level
        ));
        let done = match level {
            // 第 1 级：复位 USB 数据端点（stall 的根因就在这一层）
            //
            // 放在最前不是因为它代价最小，而是因为**只有它直击根因**：
            // 端点 halt 与 usbnet 队列停止都发生在 USB/驱动层，第 2 级的
            // `ip link down/up` 只动 netdev 层，对这类故障结构性无效。
            // 实机教训：跳过这一级会让故障一路升级到重拨（第 3 级）乃至
            // 重启模组，而 PDP 与射频本来就是好的，白白断网且仍然修不好。
            1 => net::reset_usb_data_dev(cfg),
            // 第 2 级：复位数据网卡（netdev 层，对地址/路由漂移类问题有效）
            2 => net::bounce_data_dev(cfg),
            // 第 3 级：重新拨号（重建 PDP 与接口，双栈都会短暂中断）
            3 => redial(at, cfg),
            // 第 4 级及以上：重启模组（AT+CFUN=1,1），代价最大，放在最后
            _ => match modem::reboot(at, cfg) {
                Ok(_) => true,
                Err(e) => {
                    warnf!(format_args!("自愈重启模组失败: {}", e));
                    false
                }
            },
        };
        infof!(format_args!(
            "第 {} 级自愈{}，等待下一轮复核",
            level,
            if done { "已执行" } else { "执行失败" }
        ));
        self.recover_level = level;
        self.last_recover = Some(Instant::now());
        self.stall_rounds = 0;
        // 自愈后基线失效（计数器可能已被清零、网卡可能已改名），下一轮重新取基准。
        // probe = false：刚复位完不要立刻再发包，避免把恢复窗口内的正常静默
        // 误判成冻结。
        self.last_health = net::detect_dev(cfg).and_then(|d| net::data_health(&d, false));
    }
}

// ---------------------------------------------------------------- 公网连通性

/// 单个地址栈的连通性保活状态。
#[derive(Default)]
struct StackGuard {
    /// 连续探测失败的轮数。
    fail_rounds: u32,
    /// 已执行到第几级恢复。
    recover_level: u32,
    /// 第 2 级去激活重拨连续失败次数。
    redial_failures: u32,
    /// 上轮探测结果。`None` = 接口没地址，探测不适用（交回地址巡检兜底）。
    last_ok: Option<bool>,
    last_recover: Option<Instant>,
}

/// 公网连通性保活（双栈独立计数、独立分级、独立冷却）。
#[derive(Default)]
pub struct NetGuard {
    v4: StackGuard,
    v6: StackGuard,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GuardAction {
    Continue,
    Redial,
    Purified,
}

impl NetGuard {
    pub fn new() -> Self {
        Self::default()
    }

    /// 一轮双栈连通性巡检；返回本轮是否进入净化态，供拨号巡检同步启动退避。
    pub fn tick(&mut self, at: &AtHandle, cfg: &Config, suppressed: bool) -> bool {
        if !cfg.net_guard || !cfg.enabled {
            return false;
        }
        // 传入的是 DataGuard 的「有效抑制」结论，不是原始判据：已刷配套
        // 固件时 ping 必然失败且根因不在主机侧，跳过本轮巡检避免反复
        // ifup / 重拨；auto 等待超时或 legacy 策略则为 false，主机侧分级
        // 自愈照常运行（自带 300 s 冷却，不会形成恢复风暴）。
        if suppressed {
            return false;
        }
        let Some(dev) = net::detect_dev(cfg) else {
            return false;
        };
        let ns = net::status(cfg);
        let rounds = cfg.net_guard_rounds.max(1);

        // IPv4 第 2 级重拨会同时影响双栈；本轮执行后不再用旧快照继续触发
        // IPv6 恢复，避免同一轮对模组重复去激活/拨号。
        match self.tick_v4(at, cfg, &dev, &ns, rounds) {
            GuardAction::Purified => return true,
            GuardAction::Redial => return false,
            GuardAction::Continue => {}
        }
        matches!(
            self.tick_v6(at, cfg, &dev, &ns, rounds),
            GuardAction::Purified
        )
    }

    /// IPv4 恢复动作状态；重拨后不再处理另一栈的旧快照。
    fn tick_v4(
        &mut self,
        at: &AtHandle,
        cfg: &Config,
        dev: &str,
        ns: &net::NetStatus,
        rounds: u32,
    ) -> GuardAction {
        // 接口没有 v4 地址属于「地址未下发」，由拨号/地址巡检负责，
        // 这里不重复兜底 —— 否则两个巡检会抢着 ifup。
        if ns.ipv4.is_empty() {
            if self.v4.last_ok.is_some() {
                infof!(format_args!(
                    "net_guard: 接口 {} 暂无 IPv4 地址，连通性探测交回地址巡检",
                    cfg.iface
                ));
            }
            self.v4.reset();
            self.v4.last_ok = None;
            return GuardAction::Continue;
        }

        if net::check_connectivity4(dev) {
            if self.v4.last_ok == Some(false) {
                infof!(format_args!("net_guard: IPv4 公网连通性已恢复"));
            }
            self.v4.reset();
            self.v4.last_ok = Some(true);
            return GuardAction::Continue;
        }

        if self.v4.last_ok != Some(false) {
            warnf!(format_args!(
                "net_guard: IPv4 公网连通性丢失（地址 {:?}），开始连续观测",
                ns.ipv4
            ));
        }
        self.v4.last_ok = Some(false);
        self.v4.fail_rounds += 1;
        if self.v4.fail_rounds < rounds || !cooled(self.v4.last_recover, NET_GUARD_COOLDOWN) {
            return GuardAction::Continue;
        }
        self.v4.recover_level += 1;
        self.v4.fail_rounds = 0;
        let is_redial = self.v4.recover_level >= 2;
        let done = if !is_redial {
            warnf!(format_args!(
                "net_guard: IPv4 连续 {} 轮不可达，重建接口 {}（第 1 级）",
                rounds, cfg.iface
            ));
            net::bounce_iface_v4(cfg)
        } else {
            warnf!(format_args!(
                "net_guard: 接口级重建无效，去激活重拨（第 2 级，双栈短暂中断）"
            ));
            redial(at, cfg)
        };
        infof!(format_args!(
            "net_guard: IPv4 第 {} 级恢复{}",
            self.v4.recover_level,
            if done { "已执行" } else { "执行失败" }
        ));
        self.v4.last_recover = Some(Instant::now());

        if is_redial {
            if self.v4.note_redial_result(done, rounds) {
                let failures = self.v4.redial_failures;
                self.purify_after_failed_redials(cfg, "IPv4", failures, rounds);
                return GuardAction::Purified;
            }
            return GuardAction::Redial;
        }
        GuardAction::Continue
    }

    fn tick_v6(
        &mut self,
        at: &AtHandle,
        cfg: &Config,
        dev: &str,
        ns: &net::NetStatus,
        rounds: u32,
    ) -> GuardAction {
        if ns.ipv6.is_empty() {
            if self.v6.last_ok.is_some() {
                infof!(format_args!(
                    "net_guard: 接口 {} 暂无全局 IPv6 地址，探测交回 v6 地址巡检",
                    cfg.iface_v6
                ));
            }
            self.v6.reset();
            self.v6.last_ok = None;
            return GuardAction::Continue;
        }

        if net::check_connectivity6(dev) {
            if self.v6.last_ok == Some(false) {
                infof!(format_args!("net_guard: IPv6 公网连通性已恢复"));
            }
            self.v6.reset();
            self.v6.last_ok = Some(true);
            return GuardAction::Continue;
        }

        if self.v6.last_ok != Some(false) {
            warnf!(format_args!(
                "net_guard: IPv6 公网连通性丢失（地址 {:?}），开始连续观测",
                ns.ipv6
            ));
        }
        self.v6.last_ok = Some(false);
        self.v6.fail_rounds += 1;
        if self.v6.fail_rounds < rounds || !cooled(self.v6.last_recover, NET_GUARD_COOLDOWN) {
            return GuardAction::Continue;
        }
        self.v6.fail_rounds = 0;

        if self.v6.recover_level < 1 {
            self.v6.recover_level = 1;
            warnf!(format_args!(
                "net_guard: IPv6 连续 {} 轮不可达，重建 v6 子接口 {}（第 1 级）",
                rounds, cfg.iface_v6
            ));
            let done = net::bounce_iface_v6(cfg);
            infof!(format_args!(
                "net_guard: IPv6 第 1 级恢复{}",
                if done { "已执行" } else { "执行失败" }
            ));
            self.v6.last_recover = Some(Instant::now());
            return GuardAction::Continue;
        }

        // v6 独占故障**绝不重拨**：重拨会重建双栈，为修一个栈去断另一个栈
        // 是净亏。只有双栈同时异常才升级为重拨。
        let v4_down_too = ns.ipv4.is_empty() || !net::check_connectivity4(dev);
        if !v4_down_too {
            // 双栈重拨失败序列被「IPv4 已恢复」打断，不应把此前失败带到
            // 之后可能发生的新一轮双栈故障。
            self.v6.redial_failures = 0;
            warnf!(format_args!(
                "net_guard: IPv6 独占故障（IPv4 正常），仅重建 v6 子接口 {}",
                cfg.iface_v6
            ));
            let done = net::bounce_iface_v6(cfg);
            infof!(format_args!(
                "net_guard: IPv6 子接口重建{}",
                if done { "已执行" } else { "执行失败" }
            ));
            self.v6.last_recover = Some(Instant::now());
            return GuardAction::Continue;
        }

        self.v6.recover_level += 1;
        warnf!(format_args!(
            "net_guard: IPv6 持续不可达且 IPv4 同样异常，去激活重拨（第 {} 级）",
            self.v6.recover_level + 1
        ));
        let done = redial(at, cfg);
        infof!(format_args!(
            "net_guard: 双栈重拨{}",
            if done { "已执行" } else { "执行失败" }
        ));
        self.v6.last_recover = Some(Instant::now());
        // 重拨同时重建双栈，v4 侧的计数与冷却一并复位，避免紧接着又重拨一次
        self.v4.reset();
        self.v4.last_recover = Some(Instant::now());
        if self.v6.note_redial_result(done, rounds) {
            let failures = self.v6.redial_failures;
            self.purify_after_failed_redials(cfg, "IPv6/双栈", failures, rounds);
            return GuardAction::Purified;
        }
        GuardAction::Redial
    }

    /// 第 2 级重拨连续失败后清理两栈会话残值，避免 netifd 把死地址继续
    /// 当作在线状态展示。地址清理失败时保留告警；拨号巡检仍会独立重试。
    fn purify_after_failed_redials(
        &mut self,
        cfg: &Config,
        stack: &str,
        failures: u32,
        rounds: u32,
    ) {
        warnf!(format_args!(
            "net_guard: {} 第 2 级重拨连续失败 {}/{} 次，进入无服务净化态",
            stack, failures, rounds
        ));
        match net::clear_session_addresses(cfg) {
            Ok(()) => infof!(format_args!(
                "net_guard: 已清理蜂窝接口残留地址与 DNS，保留接口骨架"
            )),
            Err(e) => warnf!(format_args!("net_guard: 清理蜂窝接口残留配置失败: {}", e)),
        }
        self.v4.reset();
        self.v4.last_ok = None;
        self.v6.reset();
        self.v6.last_ok = None;
    }
}

impl StackGuard {
    /// 复位故障计数与自愈等级（**不动 `last_ok`** —— 那是「是否有地址」的
    /// 状态，由调用方单独维护）。
    fn reset(&mut self) {
        self.fail_rounds = 0;
        self.recover_level = 0;
        self.redial_failures = 0;
    }

    /// 记录一次第 2 级重拨结果；达到配置门槛时由 NetGuard 触发净化。
    fn note_redial_result(&mut self, succeeded: bool, rounds: u32) -> bool {
        if succeeded {
            self.redial_failures = 0;
            return false;
        }
        self.redial_failures = self.redial_failures.saturating_add(1);
        self.redial_failures >= rounds.max(1)
    }
}

/// 距上次恢复动作是否已过冷却期。`None`（从未恢复过）视为已冷却。
pub fn cooled(last: Option<Instant>, cooldown: Duration) -> bool {
    last.map(|t| t.elapsed() >= cooldown).unwrap_or(true)
}

// ---------------------------------------------------------------- 接口冲突

/// 接口冲突告警：同一张数据网卡上是否还有别的插件建的接口。
///
/// ## 为什么必须显式喊出来
///
/// 两个 modem 插件同时管一块模组时会互相打断（AT 口争用 + 接口反复
/// down/up），最终把 RNDIS 数据端点打到 stall。这类故障的**配置看起来完全
/// 正常** —— 地址、路由、DNS 都在，只是包发不出去，极难定位。冲突存在时
/// 不去自动处理（我们没有权限拆别人的接口），只保证它一定出现在日志里。
#[derive(Default)]
pub struct ConflictWatch {
    last_foreign: Vec<String>,
}

impl ConflictWatch {
    pub fn new() -> Self {
        Self::default()
    }

    /// 一轮冲突巡检。仅在集合变化时打印，避免每轮刷日志。
    pub fn tick(&mut self, cfg: &Config) {
        if !cfg.enabled {
            return;
        }
        let Some(dev) = net::detect_dev(cfg) else {
            return;
        };
        let foreign = net::foreign_ifaces_on_dev(cfg, &dev);
        if foreign == self.last_foreign {
            return;
        }
        if foreign.is_empty() {
            if !self.last_foreign.is_empty() {
                infof!(format_args!(
                    "数据网卡 {} 上的外部接口 {:?} 已消失",
                    dev, self.last_foreign
                ));
            }
        } else {
            warnf!(format_args!(
                "警告：数据网卡 {} 上还存在其它插件的接口 {:?}，与本插件的 {} 冲突\
                 （两者会互相拨号、反复重置链路），请只保留其中一个管理该模组",
                dev, foreign, cfg.iface
            ));
        }
        self.last_foreign = foreign;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_recover_is_never_blocked_by_cooldown() {
        assert!(cooled(None, RECOVER_COOLDOWN));
    }

    #[test]
    fn cooldown_blocks_immediate_repeat() {
        let t = Instant::now();
        assert!(!cooled(Some(t), RECOVER_COOLDOWN));
    }

    /// 数据面最小轮数必须是 1：`max()` 的下限不能把配置值抬到 0 以上之外。
    #[test]
    fn data_guard_rounds_floor_is_one() {
        assert_eq!(DATA_GUARD_MIN_ROUNDS, 1);
        assert_eq!(DATA_GUARD_MIN_ROUNDS, 1);
    }

    /// 两个冷却常量都必须远大于一次重拨耗时（数十秒），否则恢复风暴。
    #[test]
    fn cooldowns_are_far_longer_than_a_redial() {
        assert!(RECOVER_COOLDOWN >= Duration::from_secs(120));
        assert!(NET_GUARD_COOLDOWN >= Duration::from_secs(120));
    }

    /// 自愈等级必须封顶：无论当前等级多大，下一级都不能超过最高级。
    /// 实机曾出现「第 93 级自愈」—— 根因就是等级无上限且第 4 级以上
    /// 每级都重启模组。封顶是防止无限重启的第一道闸。
    #[test]
    fn recover_level_is_capped() {
        assert_eq!(next_recover_level(0), 1);
        assert_eq!(next_recover_level(1), 2);
        assert_eq!(next_recover_level(2), 3);
        assert_eq!(next_recover_level(3), MAX_RECOVER_LEVEL);
        // 即使当前等级异常大（历史日志里的 92），也不能继续升级。
        assert_eq!(next_recover_level(92), MAX_RECOVER_LEVEL);
        // u32::MAX 不能溢出回绕到 0 导致从头重启。
        assert_eq!(next_recover_level(u32::MAX), MAX_RECOVER_LEVEL);
    }

    /// 到顶后的退避必须显著长于普通冷却，否则只是把「每 5 分钟重启」
    /// 换成「每 5 分半重启」，没有实质意义。
    #[test]
    fn exhausted_backoff_is_far_longer_than_cooldown() {
        assert!(RECOVER_EXHAUSTED_BACKOFF > RECOVER_COOLDOWN * 3);
    }

    #[test]
    fn repeated_failed_level_two_redials_trigger_purification_threshold() {
        let mut stack = StackGuard::default();
        assert!(!stack.note_redial_result(false, 3));
        assert!(!stack.note_redial_result(false, 3));
        assert!(stack.note_redial_result(false, 3));
        assert_eq!(stack.redial_failures, 3);

        // 成功的重拨打断「连续失败」序列。
        assert!(!stack.note_redial_result(true, 3));
        assert_eq!(stack.redial_failures, 0);
    }

    #[test]
    fn failed_redial_purge_threshold_has_a_one_round_floor() {
        let mut stack = StackGuard::default();
        assert!(stack.note_redial_result(false, 0));
    }

    // ------------------------------------------------------------ 未绑定兜底

    #[test]
    fn unbound_policy_parsing_is_forgiving() {
        assert_eq!(UnboundPolicy::parse("auto"), UnboundPolicy::Auto);
        assert_eq!(UnboundPolicy::parse("assisted"), UnboundPolicy::Assisted);
        assert_eq!(UnboundPolicy::parse("LEGACY"), UnboundPolicy::Legacy);
        assert_eq!(UnboundPolicy::parse(" assisted "), UnboundPolicy::Assisted);
        // 拼错、空值、注入串都回落到最安全的 auto（不会永久停摆）
        for s in ["", "bogus", "auto;reboot", "assistedX"] {
            assert_eq!(UnboundPolicy::parse(s), UnboundPolicy::Auto);
        }
    }

    #[test]
    fn suppression_never_applies_without_the_unbound_verdict() {
        let f = Duration::from_secs(600);
        assert!(!suppression_active(
            UnboundPolicy::Auto,
            false,
            Some(Duration::from_secs(9999)),
            f
        ));
        assert!(!suppression_active(UnboundPolicy::Assisted, false, None, f));
        assert!(!suppression_active(UnboundPolicy::Legacy, false, None, f));
    }

    #[test]
    fn assisted_suppresses_forever_while_legacy_never_does() {
        let f = Duration::from_secs(600);
        assert!(suppression_active(
            UnboundPolicy::Assisted,
            true,
            Some(Duration::from_secs(99999)),
            f
        ));
        assert!(!suppression_active(
            UnboundPolicy::Legacy,
            true,
            Some(Duration::from_secs(0)),
            f
        ));
    }

    #[test]
    fn auto_falls_back_after_waiting_for_matched_firmware() {
        let f = Duration::from_secs(600);
        assert!(suppression_active(UnboundPolicy::Auto, true, None, f));
        assert!(suppression_active(
            UnboundPolicy::Auto,
            true,
            Some(Duration::from_secs(599)),
            f
        ));
        assert!(!suppression_active(
            UnboundPolicy::Auto,
            true,
            Some(Duration::from_secs(600)),
            f
        ));
        assert!(!suppression_active(
            UnboundPolicy::Auto,
            true,
            Some(Duration::from_secs(3600)),
            f
        ));
    }

    #[test]
    fn fallback_is_clamped_for_bogus_uci_values() {
        let mut c = Config {
            unbound_fallback_secs: 0,
            ..Default::default()
        };
        assert_eq!(
            fallback_from(&c),
            Duration::from_secs(UNBOUND_FALLBACK_MIN_SECS)
        );
        c.unbound_fallback_secs = 999999;
        assert_eq!(
            fallback_from(&c),
            Duration::from_secs(UNBOUND_FALLBACK_MAX_SECS)
        );
        c.unbound_fallback_secs = 600;
        assert_eq!(fallback_from(&c), Duration::from_secs(600));
    }
}
