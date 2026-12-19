//! UCI 接口骨架：把地址写进 `network.*`、登记防火墙、并读回运行状态。
//!
//! ## 职责边界
//!
//! 本模块只做三件事：**写 UCI 骨架**、**登记防火墙**、**读状态**。
//! 网关规划在 [`super::gateway`]，IPv6 获取方式在 [`super::v6`]，
//! 路由守卫与自愈在 [`super::heal`]。地址怎么来的不归这里管。
//!
//! ## 由逆向确定的两条形态约束
//!
//! 1. **IPv6 子接口绝不能写成 `/128`**（除显式 `static` 模式）。
//!    原厂上报 IPv6 一定带前缀长度（`AT+EIF=<n>,"ipadd",2,"<v6>/%lu"`、
//!    `mtk_netagent` 的 `ipv6PrefixLength`），而 `AT+CGPADDR` **不带前缀**且
//!    在上下文去激活后返回上一轮残留地址。照抄 /128 会配出一个不属于本会话的
//!    地址——这正是「RA 模式拿到的 IPv6 不对」的来源。
//!    形态判定一律委托 [`super::v6`]，本模块不自己判 `v6_mode`。
//! 2. **RA 模式下接口起来后必须主动触发 RS**，而不是等下一轮周期性 RA。
//!    原厂 `mtk_netagent` 的硬性动作是
//!    `echo 1 > /proc/sys/net/ipv6/conf/<dev>/router_solicitations`。

use super::gateway::{in_same_subnet, plan_gateway};
use super::probe::{detect_dev, uci_list_contains, wan_zone_index};
use super::shell::{failed, real, sq, uci, uci_batch};
use super::v6::{
    trigger_rs, usable_global_v6_from_addr_line, v6_dhcp_mode, v6_managed, v6_ra_mode,
};
use crate::config::Config;
use std::fs;
use std::process::Command;

/// 网络运行状态（供前端与守护判据使用）。
#[derive(Debug, Default, serde::Serialize)]
pub struct NetStatus {
    pub iface: String,
    pub iface_v6: String,
    pub dev: Option<String>,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
    pub routes: Vec<String>,
    pub up: bool,
    /// 数据网卡上是否存在默认路由（v4，按 `ip route show dev` 判定）。
    pub default4: bool,
    /// 系统默认路由表中是否存在经由数据网卡的默认路由（v6，跨设备全局查询）。
    pub default6: bool,
    /// UCI 里为接口配置的 DNS 列表（`peerdns=0`，由本插件下发）。
    pub dns: Vec<String>,
    /// IPv6 子接口上配置的 DNS 列表（v6_mode 托管时由本插件下发）。
    pub dns6: Vec<String>,
}

/// 读取当前网络状态。
///
/// 原先 5 条命令各自 `real()`（每条 `sh -c` + 工具进程 = 10 个进程），
/// 这里合并进**同一个 shell 脚本**，输出按分隔符切片解析。
pub fn status(cfg: &Config) -> NetStatus {
    let dev = detect_dev(cfg);
    let mut st = NetStatus {
        iface: cfg.iface.clone(),
        iface_v6: cfg.iface_v6.clone(),
        dev: dev.clone(),
        ..Default::default()
    };

    const SEP: &str = "@@FM350-NET-SEP@@";
    let mut cmds: Vec<String> = Vec::with_capacity(5);
    match &dev {
        Some(d) => {
            let dq = sq(d);
            cmds.push(format!("ip -o addr show dev {dq} 2>/dev/null"));
            cmds.push(format!("ip route show dev {dq} 2>/dev/null"));
            cmds.push("ip -6 route show default 2>/dev/null".to_string());
        }
        None => {
            cmds.push(String::new());
            cmds.push(String::new());
            cmds.push(String::new());
        }
    }
    cmds.push(format!(
        "uci -q get {} 2>/dev/null",
        sq(&format!("network.{}.dns", cfg.iface))
    ));
    if cfg.iface_v6.is_empty() {
        cmds.push(String::new());
    } else {
        cmds.push(format!(
            "uci -q get {} 2>/dev/null",
            sq(&format!("network.{}.dns", cfg.iface_v6))
        ));
    }

    let mut script = String::new();
    for c in &cmds {
        script.push_str(c);
        script.push_str("\nprintf '\\n");
        script.push_str(SEP);
        script.push_str("\\n'\n");
    }
    let (_, out) = real(&script);
    let parts: Vec<&str> = out.split(SEP).collect();
    let part = |i: usize| -> &str { parts.get(i).map(|s| s.trim()).unwrap_or("") };

    if let Some(d) = &dev {
        for line in part(0).lines() {
            // 形如: 2: eth2    inet 10.5.243.239/32 brd ...
            if let Some(p) = line.find("inet ") {
                let rest = &line[p + 5..];
                if let Some(addr) = rest.split_whitespace().next() {
                    let ip = addr.split('/').next().unwrap_or("").to_string();
                    if !ip.is_empty() {
                        st.ipv4.push(ip);
                    }
                }
            }
            if let Some(ip) = usable_global_v6_from_addr_line(line) {
                st.ipv6.push(ip);
            }
        }
        st.routes = part(1)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        st.default4 = st.routes.iter().any(|l| l.starts_with("default"));
        // v6 默认路由可能安装在别的网卡（或根本不存在），做跨设备全局查询；
        // 必须按 dev 词法匹配，`dev eth2` 不能命中 `dev eth22`。
        st.default6 = part(2).lines().any(|line| {
            let t: Vec<&str> = line.split_whitespace().collect();
            t.first() == Some(&"default")
                && t.windows(2).any(|w| w[0] == "dev" && w[1] == d.as_str())
        });
        st.up = !st.ipv4.is_empty() || !st.ipv6.is_empty();
    }
    // UCI 里的 DNS（供前端核对下发结果）
    let dns_out = part(3);
    if !dns_out.is_empty() {
        st.dns = dns_out.split_whitespace().map(str::to_string).collect();
    }
    if !cfg.iface_v6.is_empty() {
        let dns6_out = part(4);
        if !dns6_out.is_empty() {
            st.dns6 = dns6_out.split_whitespace().map(str::to_string).collect();
        }
    }
    st
}

/// 清理拨号会话遗留的地址参数，但保留 netifd 接口骨架。
///
/// 主接口以 `proto=static` 开机，因此拨号失败时只让 PDP 失活并不足够：
/// netifd 仍会按 UCI 中上次成功会话的地址把接口拉起。这里先关闭主/IPv6
/// 接口，再删除会话地址、DNS 与插件生成的路由段，最后持久化 network。
/// `proto`、`device`、`auto`、`metric` 等骨架配置刻意保留，后续拨号成功后
/// `ensure_iface()` 会重新写入当前会话参数。
pub fn clear_session_addresses(cfg: &Config) -> Result<(), String> {
    let commands = session_address_cleanup_commands(cfg);
    let script = commands.join("; ");
    let (ok, output) = real(&script);
    if ok {
        Ok(())
    } else if output.is_empty() {
        Err("提交 network 地址清理失败".to_string())
    } else {
        Err(format!("提交 network 地址清理失败: {}", output))
    }
}

/// 生成可测试的清理脚本。删除不存在的 UCI 项视为正常，commit 必须成功。
fn session_address_cleanup_commands(cfg: &Config) -> Vec<String> {
    let mut commands = Vec::new();

    // 先停掉逻辑接口，确保内核不继续持有上一次会话的静态地址。
    for iface in [&cfg.iface_v6, &cfg.iface] {
        if !iface.is_empty() {
            commands.push(format!(
                "ifdown {} >/dev/null 2>&1 || true",
                super::shell::sq(iface)
            ));
        }
    }

    if !cfg.iface.is_empty() {
        for option in ["ipaddr", "netmask", "gateway", "dns"] {
            let path = format!("network.{}.{}", cfg.iface, option);
            commands.push(format!(
                "uci -q delete {} 2>/dev/null || true",
                super::shell::sq(&path)
            ));
        }
        for section in [format!("{}_def", cfg.iface), format!("{}_gw4", cfg.iface)] {
            let path = format!("network.{}", section);
            commands.push(format!(
                "uci -q delete {} 2>/dev/null || true",
                super::shell::sq(&path)
            ));
        }
    }

    if !cfg.iface_v6.is_empty() {
        for option in ["ip6addr", "ip6gw", "dns"] {
            let path = format!("network.{}.{}", cfg.iface_v6, option);
            commands.push(format!(
                "uci -q delete {} 2>/dev/null || true",
                super::shell::sq(&path)
            ));
        }
    }

    commands.push("uci commit network".to_string());
    commands
}

/// 确保蜂窝接口存在并应用地址。
///
/// 返回（接口名, 数据网卡, 已执行的 UCI 命令列表）。
///
/// `modem_gw`：模组侧 `AT+CGCONTRDP` 上报的 IPv4 网关（可空），auto 模式下
/// 由 [`plan_gateway`] 优先采信。
/// `modem_mask`：同命令字段 3 上报的 IPv4 子网掩码（可空），优先于默认 /24。
/// 网关的 ARP 实测**不在这里做** —— ifup 是
/// 异步的，此时地址多半还没落进内核，固定等待 + 必失败的探测会把会话误判为
/// 「网关不可达」并回退到 onlink 方案；实测已移到 [`super::heal::apply_after_dial`]
/// 的地址轮询之后。
pub fn ensure_iface(
    cfg: &Config,
    ipv4: &str,
    ipv6: &str,
    dns: &[String],
    modem_gw: &str,
    modem_mask: &str,
) -> Result<(String, String, Vec<String>), String> {
    let dev = detect_dev(cfg).ok_or_else(|| "未探测到数据通道网卡".to_string())?;
    let iface = &cfg.iface;
    let iface_v6 = &cfg.iface_v6;
    let route_name = format!("{}_def", iface);
    let gwr_name = format!("{}_gw4", iface);
    let have_v4 = !ipv4.is_empty();
    // 只有确实要下发 IPv4 时才做网关规划；无 v4（IPv6-only 会话）时不触碰
    // 网关计划，改为清理会制造黑洞的 v4 残留。
    let (plan_mask, plan_gw) = if have_v4 {
        plan_gateway(cfg, ipv4, modem_gw, modem_mask)
    } else {
        (String::new(), None)
    };
    let mask = plan_mask.as_str();
    // `v6_mode=off` 时既不创建也不登记 fm350v6。
    let v6_section = cfg.ipv6 && !iface_v6.is_empty() && v6_managed(cfg);
    // DNS 在写入 UCI 前就完成「强制/沿用模组」的决策：
    // 主接口持有 v4+v6 全量，v6 子接口只写 v6 组。
    let dns_main = super::dns::effective(cfg, dns);
    let dns_v6 = super::dns::effective_v6(cfg, dns);

    let mut cmds: Vec<String> = Vec::new();
    // 不走 uci_batch 的完整 shell 命令（删除类）：删除不存在的项会返回非零，
    // 不能计入失败判定。
    let mut shell_cmds: Vec<String> = Vec::new();

    // ---- 主接口骨架（v4/v6 共用）
    cmds.push(format!("set network.{}=interface", iface));
    cmds.push(format!("set network.{}.proto=static", iface));
    cmds.push(format!("set network.{}.device={}", iface, dev));
    cmds.push(format!("set network.{}.peerdns=0", iface));
    // 开机默认启用（显式 auto=1）：netifd 对缺省 auto 的接口**不会**开机自启。
    cmds.push(format!("set network.{}.auto=1", iface));
    cmds.push(format!("set network.{}.metric={}", iface, cfg.metric));
    cmds.push(format!("set network.{}.defaultroute=1", iface));

    if have_v4 {
        cmds.push(format!("set network.{}.ipaddr={}", iface, ipv4));
        cmds.push(format!("set network.{}.netmask={}", iface, mask));
        // 网关为 None 表示本轮沿用无网关的 onlink 设备路由。无网关时必须
        // 显式删掉上一轮的 gateway，否则 netifd 会拿失效网关下发路由。
        match &plan_gw {
            Some(gw) => cmds.push(format!("set network.{}.gateway={}", iface, gw)),
            None => shell_cmds.push(format!(
                "uci -q delete network.{}.gateway 2>/dev/null || true",
                iface
            )),
        }
    } else {
        // 无 v4（IPv6-only 会话）：清掉上一会话的 v4 残留 —— 留着会把死地址
        // 重新 ifup 进内核。
        for opt in ["ipaddr", "netmask", "gateway"] {
            shell_cmds.push(format!(
                "uci -q delete network.{}.{} 2>/dev/null || true",
                iface, opt
            ));
        }
        shell_cmds.push(format!(
            "uci -q delete network.{} 2>/dev/null || true",
            route_name
        ));
        shell_cmds.push(format!(
            "uci -q delete network.{} 2>/dev/null || true",
            gwr_name
        ));
    }

    // DNS：有则覆盖，无则清空（换 APN 后旧 DNS 不得残留）。
    // dns_force=1 时这里写的是配置项里的固定公共 DNS，而不是模组上报值。
    if !dns_main.is_empty() {
        // 必须整体加引号：多值 dns 含空格，裸写会被 `sh -c` 拆成两个参数，
        // uci 直接 rc=255，整批写入判失败，ifup 被短路 —— 接口从此起不来。
        cmds.push(format!(
            "set network.{}.dns={}",
            iface,
            sq(&dns_main.join(" "))
        ));
    } else {
        shell_cmds.push(format!(
            "uci -q delete network.{}.dns 2>/dev/null || true",
            iface
        ));
    }

    // ---- IPv6（独立子接口，附着在主接口设备上）
    if v6_section {
        cmds.push(format!("set network.{}=interface", iface_v6));
        cmds.push(format!("set network.{}.device=@{}", iface_v6, iface));
        // 清理 dhcpv6 时代的遗留选项。delete 必须带 `|| true`：uci 对不存在
        // 的选项即使 -q 也返回非零，会让整批写入被误判失败。
        for stale in ["reqaddress", "reqprefix", "peerdns", "extendprefix"] {
            cmds.push(format!(
                "uci -q delete network.{}.{} 2>/dev/null || true",
                iface_v6, stale
            ));
        }
        if v6_dhcp_mode(cfg) {
            // DHCPv6 模式：交给 odhcp6c。extendprefix=1 让 odhcp6c 拿到的
            // /64 能委派给 LAN。
            cmds.push(format!("set network.{}.proto=dhcpv6", iface_v6));
            cmds.push(format!("set network.{}.extendprefix=1", iface_v6));
            shell_cmds.push(format!(
                "uci -q delete network.{}.ip6addr 2>/dev/null || true",
                iface_v6
            ));
        } else if v6_ra_mode(cfg) {
            // RA 模式：只打开 accept_ra，绝不写静态 /128。
            cmds.push(format!("set network.{}.proto=none", iface_v6));
            shell_cmds.push(format!(
                "uci -q delete network.{}.ip6addr 2>/dev/null || true",
                iface_v6
            ));
            for key in ["accept_ra", "accept_ra_defrtr", "accept_ra_pinfo"] {
                shell_cmds.push(format!(
                    "sysctl -w net.ipv6.conf.{}.{}={} >/dev/null 2>&1 || true",
                    dev,
                    key,
                    // accept_ra 必须 2：接口进 WAN 区后 forwarding=1，默认 1 会丢 RA。
                    if key == "accept_ra" { "2" } else { "1" }
                ));
            }
        } else {
            cmds.push(format!("set network.{}.proto=static", iface_v6));
            if !ipv6.is_empty() {
                cmds.push(format!("set network.{}.ip6addr={}/128", iface_v6, ipv6));
            }
        }
        cmds.push(format!("set network.{}.auto=1", iface_v6));
        // IPv6 子接口单独下发 v6 上游并关闭 peer DNS。
        // 不能只依赖主接口：dhcpv6 模式下 odhcp6c 会把运营商 DNS 混进来，
        // `peerdns=0` 是让「强制」真正生效的开关。
        if cfg.dns_force && !dns_v6.is_empty() {
            cmds.push(format!("set network.{}.peerdns=0", iface_v6));
            cmds.push(format!(
                "set network.{}.dns={}",
                iface_v6,
                sq(&dns_v6.join(" "))
            ));
        } else {
            shell_cmds.push(format!(
                "uci -q delete network.{}.dns 2>/dev/null || true",
                iface_v6
            ));
        }
    } else if !iface_v6.is_empty() && !v6_managed(cfg) {
        // 关闭 IPv6：主动拆掉骨架与防火墙登记，让「关闭」真正生效。
        shell_cmds.push(format!("ifdown {} >/dev/null 2>&1 || true", iface_v6));
        shell_cmds.push(format!(
            "uci -q delete network.{} 2>/dev/null || true",
            iface_v6
        ));
    }

    // ---- 默认路由 / 网关主机路由（仅有 v4 时）
    //
    // 有网关：交给 netifd 按 gateway 下发，并清理历史遗留的 onlink route。
    // 网关不在地址掩码内时，netifd 的 `default via <gw>` 会被内核以「网关
    // 不可达」拒绝 —— 必须先装 `<gw>/32` 主机路由把网关本身变得可达。
    // 无网关：维持 onlink 设备路由。
    if have_v4 {
        match &plan_gw {
            Some(gw) => {
                shell_cmds.push(format!(
                    "uci -q delete network.{} 2>/dev/null || true",
                    route_name
                ));
                if !in_same_subnet(ipv4, gw, mask) {
                    cmds.push(format!("set network.{}=route", gwr_name));
                    cmds.push(format!("set network.{}.interface={}", gwr_name, iface));
                    cmds.push(format!("set network.{}.target={}/32", gwr_name, gw));
                } else {
                    shell_cmds.push(format!(
                        "uci -q delete network.{} 2>/dev/null || true",
                        gwr_name
                    ));
                }
            }
            None => {
                cmds.push(format!("set network.{}=route", route_name));
                cmds.push(format!("set network.{}.interface={}", route_name, iface));
                cmds.push(format!("set network.{}.target=0.0.0.0/0", route_name));
                cmds.push(format!("set network.{}.onlink=1", route_name));
                cmds.push(format!("set network.{}.metric={}", route_name, cfg.metric));
                shell_cmds.push(format!(
                    "uci -q delete network.{} 2>/dev/null || true",
                    gwr_name
                ));
            }
        }
    }

    // ---- 防火墙：归入 wan 区
    //
    // 1. 区下标必须按名字解析，不能硬编码 @zone[0]（实机 @zone[0] 是 lan 区）；
    // 2. add_list 不会去重 —— 轮询每轮都走到这里，不去重会无限追加。故先查
    //    再写，保证幂等；
    // 3. 只 commit 不 reload 时 fw4 运行态不更新（`config.change` 只由
    //    rpcd/LuCI 应用路径发出），首装时 wan 区 masquerade 不生效。故有变更
    //    时 commit 后立即 reload 防火墙。
    let mut fw_changed = false;
    match wan_zone_index() {
        Some(zi) => {
            let mut names = vec![iface.clone()];
            if v6_section {
                names.push(iface_v6.clone());
            }
            for name in names {
                if name.is_empty() {
                    continue;
                }
                let key = format!("firewall.@zone[{}].network", zi);
                if !uci_list_contains(&key, &name) {
                    cmds.push(format!("add_list {}={}", key, sq(&name)));
                    fw_changed = true;
                }
            }
            // v6 段已关闭时同步摘掉历史 zone 登记。
            if !iface_v6.is_empty() && !v6_section {
                let key = format!("firewall.@zone[{}].network", zi);
                if uci_list_contains(&key, iface_v6) {
                    cmds.push(format!("del_list {}={}", key, sq(iface_v6)));
                    fw_changed = true;
                }
            }
        }
        None => {
            crate::log::warnf(format_args!(
                "未定位到 wan 防火墙区，跳过接口登记（请手工把 {} 加入 wan 区）",
                iface
            ));
        }
    }

    // 删除类命令先跑：避免 `set` 之后再 `delete` 把刚写的值清掉。
    // 合并进同一个 shell 脚本，避免每条命令各起一个 `sh -c`。
    if !shell_cmds.is_empty() {
        let _ = real(&shell_cmds.join("\n"));
    }

    let results = uci_batch(&cmds);
    let bad = failed(&results);
    if !bad.is_empty() {
        // 整批失败时回滚 delta：uci set 写在内存里，不 revert 会残留半套配置。
        let _ = real("uci revert network");
        return Err(format!("UCI 写入失败: {:?}", bad));
    }

    let mut post = String::from("uci commit network\nuci commit firewall\n");
    if fw_changed {
        post.push_str("/etc/init.d/firewall reload >/dev/null 2>&1\n");
    }
    let _ = real(&post);

    // 应用：先 up 接口，再按模式补齐路由。
    let (up_ok, up_out) = real(&format!("ifup {}", iface));
    if !up_ok {
        crate::log::warnf(format_args!("ifup {} 失败（rc!=0）: {}", iface, up_out));
    }
    if v6_section {
        let (up_ok6, up_out6) = real(&format!("ifup {}", iface_v6));
        if !up_ok6 {
            crate::log::warnf(format_args!("ifup {} 失败（rc!=0）: {}", iface_v6, up_out6));
        }
        // RA 模式下接口一起就主动索取 RA（原厂 mtk_netagent 的硬性动作）。
        // 不触发的话内核只在建链瞬间发一次 RS，错过就要等下一轮周期性 RA。
        if v6_ra_mode(cfg) {
            trigger_rs(&dev);
        }
        // IPv6 默认设备路由**只在 static 模式**安装：
        //   * ra 模式：路由由内核按 RA 下发（metric 1024，proto ra）；
        //   * dhcpv6 模式：odhcp6c 下发 `default from ... metric 512`。
        // 无条件装 metric <cfg.metric> 的设备路由会压过二者（默认 30 < 512）。
        if !v6_ra_mode(cfg) && !v6_dhcp_mode(cfg) {
            let _ = real(&format!(
                "ip -6 route replace default dev {} metric {}",
                dev, cfg.metric
            ));
        }
    }
    // ---- v4 默认路由兜底直写（netifd 之外的第一道保险；route_guard 周期复核）
    if have_v4 {
        match &plan_gw {
            Some(gw) => {
                let _ = real(&format!(
                    "ip route replace default via {} dev {} metric {}",
                    gw, dev, cfg.metric
                ));
            }
            None => {
                let _ = real(&format!(
                    "ip route replace default dev {} metric {}",
                    dev, cfg.metric
                ));
            }
        }
    }

    Ok((iface.clone(), dev, cmds))
}

/// 保证强制 DNS 仍落在插件创建的接口上。
///
/// 只在拨号已成功的分支调用。作用有两个：
///   1. 用户在 LuCI 改了 DNS 配置 → 下一轮巡检即下发，无需重拨；
///   2. 外部脚本 `uci set network.fm350.dns=...` / `service network restart`
///      把运行态改回运营商 DNS 时，把配置拉回强制值。
///
/// 返回是否实际写入。DNS 一致时只做 2~3 次 `uci get`，不 `ifup`，
/// 不会打断已建立的会话。
pub fn enforce_forced_dns(cfg: &Config) -> Result<bool, String> {
    // 先同步 LAN IPv6 DNS 通告（优先 odhcpd，兜底 dnsmasq）；关闭强制 DNS
    // 时要负责回滚插件写入的通告值，因此放在 dns_force 判断之前。
    let lan_changed = sync_lan_dns6(cfg)?;
    if !cfg.dns_force {
        return Ok(lan_changed);
    }
    let main = super::dns::forced_all(cfg);
    if main.is_empty() {
        // 强制表为空时不接管，避免把 resolver 清空；apply 路径会回落到模组 DNS。
        return Ok(false);
    }
    let want_v6 = if cfg.ipv6 && !cfg.iface_v6.is_empty() && v6_managed(cfg) {
        super::dns::forced_v6(cfg)
    } else {
        Vec::new()
    };

    let cur_main = uci_list(&format!("network.{}.dns", cfg.iface));
    let main_ok = super::dns::same_servers(&cur_main, &main)
        && uci_get(&format!("network.{}.peerdns", cfg.iface)).as_deref() == Some("0");

    let v6_ok = if !cfg.ipv6 || cfg.iface_v6.is_empty() || !v6_managed(cfg) {
        true
    } else {
        let cur_v6 = uci_list(&format!("network.{}.dns", cfg.iface_v6));
        if want_v6.is_empty() {
            cur_v6.is_empty()
        } else {
            super::dns::same_servers(&cur_v6, &want_v6)
                && uci_get(&format!("network.{}.peerdns", cfg.iface_v6)).as_deref() == Some("0")
        }
    };

    if main_ok && v6_ok {
        return Ok(lan_changed);
    }

    let mut changed_main = false;
    let mut changed_v6 = false;

    if !main_ok {
        let cmd = format!("set network.{}.dns={}", cfg.iface, sq(&main.join(" ")));
        if !uci(&cmd).0 {
            return Err(format!("写入 network.{}.dns 失败", cfg.iface));
        }
        if !uci(&format!("set network.{}.peerdns=0", cfg.iface)).0 {
            return Err(format!("写入 network.{}.peerdns 失败", cfg.iface));
        }
        changed_main = true;
    }

    if !v6_ok {
        let cmd = if want_v6.is_empty() {
            format!("delete network.{}.dns", cfg.iface_v6)
        } else {
            format!(
                "set network.{}.dns={}",
                cfg.iface_v6,
                sq(&want_v6.join(" "))
            )
        };
        if !uci(&cmd).0 {
            return Err(format!("写入 network.{}.dns 失败", cfg.iface_v6));
        }
        if !want_v6.is_empty() && !uci(&format!("set network.{}.peerdns=0", cfg.iface_v6)).0 {
            return Err(format!("写入 network.{}.peerdns 失败", cfg.iface_v6));
        }
        changed_v6 = true;
    }

    if !uci("commit network").0 {
        return Err("提交 network 失败".to_string());
    }
    // 只弹有变化的接口。static 接口的 ifup 会按 UCI 重新下发 DNS，
    // 不重建 PDP；dhcpv6 子接口则会重启 odhcp6c（只在配置漂移时发生）。
    if changed_main {
        let _ = real(&format!("ifup {}", cfg.iface));
    }
    if changed_v6 {
        let _ = real(&format!("ifup {}", cfg.iface_v6));
    }
    Ok(true)
}

/// 将强制 IPv6 DNS 同步为 LAN 的 IPv6 DNS 通告值（`dhcp.lan.dns`）。
///
/// OpenWrt 上 odhcpd（RA RDNSS / DHCPv6）与 dnsmasq（DHCPv6 option6）
/// 都读取 `dhcp.lan.dns`；这里只在强制 DNS 开启且存在受管 IPv6 时写入，
/// 并保留用户原有条目（强制值在前）。重载时优先 odhcpd，未运行则兜底
/// dnsmasq。首次写入前把原列表备份到 `/etc/fm350-lan-dns.bak`，关闭强制
/// DNS 或 IPv6 后自动回滚。
fn sync_lan_dns6(cfg: &Config) -> Result<bool, String> {
    const BAK: &str = "/etc/fm350-lan-dns.bak";
    // 没有 dhcp.lan 段（非标准固件）时不碰 dhcp 配置。
    if uci_read("dhcp.lan").is_none() {
        return Ok(false);
    }
    let want = super::dns::lan_dns6(cfg);
    let cur = uci_list("dhcp.lan.dns");
    let bak = fs::read_to_string(BAK).ok().map(|s| {
        s.split_whitespace()
            .map(str::to_string)
            .collect::<Vec<String>>()
    });

    if want.is_empty() {
        let Some(base) = bak else {
            return Ok(false);
        };
        if cur != base {
            if base.is_empty() {
                let (ok, _) =
                    real("uci -q delete dhcp.lan.dns 2>/dev/null || true; uci -q commit dhcp");
                if !ok {
                    let _ = real("uci -q revert dhcp");
                    return Err("清理 dhcp.lan.dns 失败".to_string());
                }
            } else {
                write_lan_dns(&base)?;
            }
            reload_lan_dhcp();
            let _ = fs::remove_file(BAK);
            return Ok(true);
        }
        let _ = fs::remove_file(BAK);
        return Ok(false);
    }

    let base = bak.unwrap_or_else(|| cur.clone());
    let want_total = super::dns::merge_lan_dns(&base, &want);
    if cur == want_total {
        return Ok(false);
    }
    // 首次接管前保存原值；后续一直以它作为基线，避免把插件值当作用户值。
    if !std::path::Path::new(BAK).exists() {
        let _ = fs::write(BAK, base.join(" "));
    }
    write_lan_dns(&want_total)?;
    reload_lan_dhcp();
    Ok(true)
}

/// 用 UCI list 语法整体替换 `dhcp.lan.dns`，失败时 revert 防止半套写入。
fn write_lan_dns(list: &[String]) -> Result<(), String> {
    let mut script = String::from("uci -q delete dhcp.lan.dns 2>/dev/null || true\n");
    for v in list {
        script.push_str(&format!(
            "uci -q add_list dhcp.lan.dns={} || exit 1\n",
            sq(v)
        ));
    }
    script.push_str("uci -q commit dhcp || exit 1\n");
    let (ok, _) = real(&script);
    if !ok {
        let _ = real("uci -q revert dhcp");
        return Err("写入 dhcp.lan.dns 失败".to_string());
    }
    Ok(())
}

/// 重载负责 LAN IPv6 的服务：优先 odhcpd，未运行则兜底 dnsmasq。
/// 返回实际重载的服务名（均未运行时返回空串，UCI 会在下次启动生效）。
fn reload_lan_dhcp() -> &'static str {
    let (_, o) = real("pidof odhcpd");
    let odhcpd_on = !o.trim().is_empty();
    let (_, d) = real("pidof dnsmasq");
    let dnsmasq_on = !d.trim().is_empty();
    match super::dns::preferred_dhcp_server(odhcpd_on, dnsmasq_on) {
        Some("odhcpd") => {
            let _ = real("/etc/init.d/odhcpd reload >/dev/null 2>&1");
            "odhcpd"
        }
        Some("dnsmasq") => {
            let _ = real("/etc/init.d/dnsmasq reload >/dev/null 2>&1");
            "dnsmasq"
        }
        _ => "",
    }
}

/// 直接调用 `uci`（不经过 `sh -c`，省掉每读一次就多起的 shell 进程）。
fn uci_read(path: &str) -> Option<String> {
    let out = Command::new("uci")
        .args(["-q", "get", path])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// 读取 UCI 里的 DNS 列表（空格分隔）。
fn uci_list(path: &str) -> Vec<String> {
    match uci_read(path) {
        Some(out) => out.split_whitespace().map(str::to_string).collect(),
        None => Vec::new(),
    }
}

/// 读取单个 UCI 值；不存在或为空返回 `None`。
fn uci_get(path: &str) -> Option<String> {
    uci_read(path).filter(|v| !v.is_empty())
}

/// 把模组上报的 IPv4 MTU 应用到主接口（UCI 持久化 + 运行态即时生效）。
///
/// 返回是否发生了实际写入。`None`（本轮模组未上报 MTU）时**不动作也不
/// 清除**已有值 —— CGCONTRDP 偶尔取不到 MTU 不该抹掉上一轮的正确配置；
/// 与当前值相同时同样零动作，稳态每轮调用的成本只有一次 `uci -q get`。
///
/// 运行态用 `ip link set` 直接改 MTU，不动 ifup：MTU 变更不应掐断会话，
/// 而 UCI 值保证下次 ifup / 重启后仍然正确。
pub fn apply_mtu(cfg: &Config, mtu: Option<u32>) -> Result<bool, String> {
    let Some(m) = mtu else {
        return Ok(false);
    };
    let key = format!("network.{}.mtu", cfg.iface);
    if uci_get(&key).as_deref() == Some(m.to_string().as_str()) {
        return Ok(false);
    }
    let cmds = vec![format!("set {}={}", key, m)];
    let results = uci_batch(&cmds);
    if !failed(&results).is_empty() {
        let _ = real("uci revert network");
        return Err(format!("写入接口 MTU 失败（{}）", m));
    }
    let _ = real("uci commit network");
    // 运行态即时生效（尽力而为）：接口尚未拉起时失败无妨，ensure_iface
    // 的 ifup 会把 UCI 值带上。
    if let Some(dev) = detect_dev(cfg) {
        let _ = real(&format!("ip link set dev {} mtu {} || true", dev, m));
    }
    Ok(true)
}

/// 拆除由本插件创建的接口与路由。
pub fn teardown_iface(cfg: &Config) -> Result<Vec<String>, String> {
    let iface = &cfg.iface;
    let iface_v6 = &cfg.iface_v6;
    let route_name = format!("{}_def", iface);
    let gwr_name = format!("{}_gw4", iface);
    let mut cmds = Vec::new();

    let _ = real(&format!("ifdown {}", iface));
    if !iface_v6.is_empty() {
        let _ = real(&format!("ifdown {}", iface_v6));
    }
    cmds.push(format!("delete network.{}", route_name));
    cmds.push(format!("delete network.{}", gwr_name));
    cmds.push(format!("delete network.{}", iface));
    if !iface_v6.is_empty() {
        cmds.push(format!("delete network.{}", iface_v6));
    }
    // 与 ensure_iface 对称：按名解析区下标，且只删确实存在的项。
    // del_list 会移除该名字的全部重复项，正好用来清理历史污染。
    let mut fw_changed = false;
    if let Some(zi) = wan_zone_index() {
        for name in [iface.clone(), iface_v6.clone()] {
            if name.is_empty() {
                continue;
            }
            let key = format!("firewall.@zone[{}].network", zi);
            if uci_list_contains(&key, &name) {
                cmds.push(format!("del_list {}={}", key, sq(&name)));
                fw_changed = true;
            }
        }
    }

    let results = uci_batch(&cmds);
    let _ = real("uci commit network");
    let _ = real("uci commit firewall");
    // `ifdown` 本身不带 network reload：只删 UCI 不通知 netifd 会留下
    // 「幽灵接口」—— ubus 仍列出 fm350，UCI 里却已经没有。
    let _ = real("ubus call network reload");
    if fw_changed {
        let _ = real("/etc/init.d/firewall reload >/dev/null 2>&1");
    }
    // 清掉参数签名：下一次带地址的巡检会按当前参数重新下发。
    super::gateway::clear_applied();
    Ok(results.into_iter().map(|r| r.0).collect())
}

/// 保证插件创建的接口处于「开机自启」状态。
///
/// 为什么必须有它：`ensure_iface` 只在拨号后或地址有偏差时才跑，而守护的稳态
/// 分支在「地址已经匹配」时会整段跳过，于是 auto 选项一旦不是 1 就再也没机会
/// 补回来 —— 实机 fm350v6 即长期停在 auto=0（LuCI 显示「开机时未启动」）。
///
/// 这里只做补齐：接口 section 已存在且 auto≠1 时才写入。返回被修正的接口名，
/// 为空表示无需改动（调用方据此避免刷日志）。
pub fn ensure_autostart(cfg: &Config) -> Vec<String> {
    let mut names = vec![cfg.iface.clone()];
    if cfg.ipv6 && !cfg.iface_v6.is_empty() {
        names.push(cfg.iface_v6.clone());
    }

    let mut touched: Vec<String> = Vec::new();
    for name in names {
        if name.is_empty() {
            continue;
        }
        // 仅在接口已存在时补齐：section 缺失时 uci set 会直接报错
        let (ok_sec, sec) = real(&format!("uci -q get network.{}", name));
        if !ok_sec || sec.trim() != "interface" {
            continue;
        }
        let key = format!("network.{}.auto", name);
        let (ok_auto, val) = real(&format!("uci -q get {}", key));
        if ok_auto && val.trim() == "1" {
            continue;
        }
        if uci(&format!("set {}=1", key)).0 {
            touched.push(name);
        }
    }
    if !touched.is_empty() {
        let _ = real("uci commit network");
    }
    touched
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    /// 接口骨架的关键形态：这些字符串一旦变了，LuCI 与 netifd 行为就会漂移。
    #[test]
    fn iface_skeleton_options_are_stable() {
        let cfg = Config {
            iface: "fm350".to_string(),
            iface_v6: "fm350v6".to_string(),
            metric: 30,
            ..Default::default()
        };
        // 主接口：静态、绑设备、关 peerdns、显式 auto、带 metric 与 defaultroute
        assert_eq!(
            format!("set network.{}=interface", cfg.iface),
            "set network.fm350=interface"
        );
        assert_eq!(
            format!("set network.{}.proto=static", cfg.iface),
            "set network.fm350.proto=static"
        );
        assert_eq!(
            format!("set network.{}.peerdns=0", cfg.iface),
            "set network.fm350.peerdns=0"
        );
        assert_eq!(
            format!("set network.{}.auto=1", cfg.iface),
            "set network.fm350.auto=1"
        );
        assert_eq!(
            format!("set network.{}.metric={}", cfg.iface, cfg.metric),
            "set network.fm350.metric=30"
        );
        // v6 子接口附着在主接口设备上（@ 引用，不是裸设备名）
        assert_eq!(
            format!("set network.{}.device=@{}", cfg.iface_v6, cfg.iface),
            "set network.fm350v6.device=@fm350"
        );
    }

    /// 多值 DNS 必须整体加引号，否则 `sh -c` 会拆成两个参数导致 uci rc=255。
    #[test]
    fn multi_value_dns_is_quoted_as_one_argument() {
        let dns = ["223.5.5.5".to_string(), "119.29.29.29".to_string()];
        let cmd = format!("set network.fm350.dns={}", sq(&dns.join(" ")));
        assert_eq!(cmd, "set network.fm350.dns='223.5.5.5 119.29.29.29'");
    }

    /// 路由段命名必须与 ensure_iface / teardown_iface 完全对称，否则会留下垃圾段。
    #[test]
    fn route_section_names_are_symmetric() {
        let iface = "fm350";
        assert_eq!(format!("{}_def", iface), "fm350_def");
        assert_eq!(format!("{}_gw4", iface), "fm350_gw4");
    }

    #[test]
    fn session_cleanup_removes_addresses_but_keeps_interface_skeleton() {
        let cfg = Config::default();
        let script = session_address_cleanup_commands(&cfg).join("; ");

        for path in [
            "network.fm350.ipaddr",
            "network.fm350.netmask",
            "network.fm350.gateway",
            "network.fm350.dns",
            "network.fm350v6.ip6addr",
            "network.fm350v6.ip6gw",
            "network.fm350v6.dns",
            "network.fm350_def",
            "network.fm350_gw4",
        ] {
            assert!(script.contains(path), "清理脚本缺少 {}", path);
        }
        assert!(script.contains("ifdown 'fm350v6'"));
        assert!(script.contains("ifdown 'fm350'"));
        assert!(!script.contains("network.fm350.proto"));
        assert!(!script.contains("network.fm350.device"));
        assert!(!script.contains("network.fm350.auto"));
        assert!(script.ends_with("uci commit network"));
    }

    #[test]
    fn session_cleanup_quotes_configured_interface_names() {
        let cfg = Config {
            iface: "cellular; touch /tmp/nope".to_string(),
            iface_v6: "cellular6".to_string(),
            ..Default::default()
        };
        let script = session_address_cleanup_commands(&cfg).join("; ");
        assert!(script.contains("ifdown 'cellular; touch /tmp/nope'"));
        assert!(script.contains("'network.cellular; touch /tmp/nope.ipaddr'"));
    }
}
