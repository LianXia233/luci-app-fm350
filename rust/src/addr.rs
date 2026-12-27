//! IPv4 / IPv6 地址工具（与模组协议无关的纯函数）。
//!
//! ## 为什么单独成模块
//!
//! 重构前这些函数放在 `modem.rs`，而 `net.rs` 又要反过来
//! `use crate::modem::is_valid_ipv4`，形成 `net → modem` 的反向依赖
//! （网络层依赖模组协议层，方向是错的）。下沉之后依赖方向变成
//! `modem → addr`、`net → addr`，两侧都不再互相知晓。
//!
//! ## 语义边界（改动这里的代价很高，务必看清）
//!
//! * [`is_valid_ipv4`] **拒绝** `0.0.0.0`：FM350 在未分配地址时会回
//!   `0.0.0.0`，若判为有效，上层会把死地址写进接口。
//! * [`normalize_ipv6`] **拒绝占位地址**：全零（`::`）与纯 `::1`。
//!   模组未分配时回 `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1`（解码为 `::1`），必须判无效；
//!   点分十进制到 `Ipv6Addr` 的纯解码由 [`CgcontrdpIpv6Decoder`] 完成。
//! * 冒号写法**原样返回**（只做结构校验与 zone id / 方括号剥离），
//!   不做重新压缩 —— 保持与既有 UCI 写入值逐字节一致。

/// 是否为合法 IPv4 点分十进制。
///
/// 判定：四段、每段纯数字且 <= 255、且不是 `0.0.0.0`。
/// 含 `:` 一律拒绝（FM350 的 IPv6 会写成 16 段点分十进制，段数不同本就
/// 会被拒绝，但显式排除更直观）。
pub fn is_valid_ipv4(s: &str) -> bool {
    if s.is_empty() || s.contains(':') {
        return false;
    }
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    let numeric = parts.iter().all(|p| {
        !p.is_empty()
            && p.chars().all(|c| c.is_ascii_digit())
            && p.parse::<u16>().map(|n| n <= 255).unwrap_or(false)
    });
    numeric && s != "0.0.0.0"
}

/// 是否为合法 IPv4 子网掩码（点分十进制、四段、且为连续 1）。
///
/// 手册 §12.2.10 的 `<local_addr and subnet_mask>` 会把地址与掩码拼成
/// `a1.a2.a3.a4.m1.m2.m3.m4` 一起上报。掩码必须连续，`255.0.255.0`
/// 这类非连续值直接拒绝，避免把错误掩码写进 netifd。
pub fn is_valid_netmask4(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    let mut bits: u32 = 0;
    for p in parts {
        if p.is_empty() || p.len() > 3 || !p.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        match p.parse::<u16>() {
            Ok(n) if n <= 255 => bits = (bits << 8) | n as u32,
            _ => return false,
        }
    }
    // 连续 1：取反后必须是 2^n - 1（0 掩码单独拒绝）。
    if bits == 0 {
        return false;
    }
    let inv = !bits;
    inv & inv.wrapping_add(1) == 0
}

/// `AT+CGCONTRDP` 字段 3（`<local_addr and subnet_mask>`）的解析结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContrAddr {
    /// 归一化后的地址（IPv6 已转成冒号写法）。
    pub addr: String,
    /// IPv4 掩码（手册规定随地址一起上报；未上报时为 `None`）。
    pub mask: Option<String>,
    /// 是否为 IPv6。
    pub v6: bool,
}

/// 解析 `AT+CGCONTRDP` 的 `<local_addr and subnet_mask>`。
///
/// 手册 §12.2.10 的形态：
///   * IPv4：`a1.a2.a3.a4.m1.m2.m3.m4`（8 段），也兼容只回 4 段地址的固件；
///   * IPv6：16 段地址 + 16 段掩码（32 段），也兼容只回 16 段地址。
///
/// 仅接受合法地址；掩码非法时保留地址、丢弃掩码（上层回落到默认掩码），
/// 不因为掩码异常把整个地址判死。
pub fn parse_contrdp_addr(s: &str) -> Option<ContrAddr> {
    let s = s.trim().trim_matches('"');
    if s.is_empty() {
        return None;
    }
    let parts: Vec<&str> = s.split('.').collect();
    match parts.len() {
        4 => {
            if is_valid_ipv4(s) {
                Some(ContrAddr {
                    addr: s.to_string(),
                    mask: None,
                    v6: false,
                })
            } else {
                None
            }
        }
        8 => {
            let addr = parts[..4].join(".");
            let mask = parts[4..].join(".");
            if !is_valid_ipv4(&addr) {
                return None;
            }
            Some(ContrAddr {
                addr,
                mask: is_valid_netmask4(&mask).then_some(mask),
                v6: false,
            })
        }
        16 => normalize_ipv6(s).map(|addr| ContrAddr {
            addr,
            mask: None,
            v6: true,
        }),
        32 => {
            let addr = normalize_ipv6(&parts[..16].join("."))?;
            let mask = parts[16..].join(".");
            Some(ContrAddr {
                addr,
                mask: Some(mask),
                v6: true,
            })
        }
        _ => None,
    }
}

/// 是否为链路本地 IPv6（`fe80::/10`，首组落在 `fe80`~`febf`）。
///
/// 任何 UP 的网卡都会自带一个 link-local 地址，把它计入「有 IPv6」
/// 会制造长期假阳性（前端显示有 v6、`st.up` 误判在线）。
pub fn is_link_local_v6(ip: &str) -> bool {
    match u16::from_str_radix(ip.split(':').next().unwrap_or(""), 16) {
        Ok(v) => v & 0xffc0 == 0xfe80,
        Err(_) => false,
    }
}

/// 统计一段冒号分隔文本中的合法组数（空串 = 0 组；任一组非法返回 `None`）。
///
/// 尾段若还含 `::`，`split(':')` 会产生空组，同样判非法 —— 这正是
/// 「两个 `::`」被拒绝的机制。
fn count_v6_groups(part: &str) -> Option<usize> {
    if part.is_empty() {
        return Some(0);
    }
    let mut n = 0usize;
    for g in part.split(':') {
        if g.is_empty() || g.len() > 4 || !g.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        n += 1;
    }
    Some(n)
}

/// 冒号形式的结构校验：至多一个 `::`，每组 1~4 位十六进制；
/// 无 `::` 时必须恰好 8 组，有 `::` 时显式组数必须 < 8。
fn well_formed_colon_v6(core: &str) -> bool {
    let mut split = core.splitn(2, "::");
    let head = split.next().unwrap_or("");
    match split.next() {
        None => count_v6_groups(head) == Some(8),
        Some(tail) => match (count_v6_groups(head), count_v6_groups(tail)) {
            (Some(a), Some(b)) => a + b < 8,
            _ => false,
        },
    }
}

/// 3GPP TS 27.007 `AT+CGCONTRDP` / `AT+CGPADDR` 的点分十进制 IPv6 解码器。
///
/// ## 编码规则（网络字节序 Big-Endian）
///
/// 标准 16 字节 IPv6 二进制地址被逐字节写成十进制并用点号连接：
/// 例如 `32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8` 对应字节
/// `20 01 0d b8 20 00 00 00 00 00 00 00 00 00 00 08`，大端两两组成 16 位段后为
/// `2001:0db8:2000:0000:...:0008`，由标准库 `Ipv6Addr` 按 RFC 5952 压缩输出
/// `2001:db8:2000::8`（绝不能按小端反拼成 `0120`）。
///
/// 本解码器只做**纯编码转换**（含全零 `::`、`::1` 在内的任意 16 字节序列都会解码）；
/// 「把 `::` / `::1` 当作模组未分配占位剔除」属于上层业务策略，由
/// [`normalize_ipv6`] / [`decode_dotted_ipv6`] 负责。
pub struct CgcontrdpIpv6Decoder;

impl CgcontrdpIpv6Decoder {
    /// 解码 16 段点分十进制 IPv6，返回标准库 `Ipv6Addr`。
    ///
    /// 校验项：
    /// 1. 段数必须恰好为 16；
    /// 2. 每段为 1~3 位纯十进制数字（拒绝空段、负号、`+` 号、非 ASCII 数字）；
    /// 3. 数值范围必须在 0..=255 内（由 `u8` 解析与位数共同约束）。
    pub fn decode(input: &str) -> Result<std::net::Ipv6Addr, String> {
        let s = input.trim().trim_matches('"');
        let bytes: Vec<u8> = s
            .split('.')
            .map(|seg| {
                let p = seg.trim();
                if p.is_empty() || p.len() > 3 || !p.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(format!("无效十进制字节: {:?}", p));
                }
                p.parse::<u8>()
                    .map_err(|_| format!("字节超出 0-255 范围: {}", p))
            })
            .collect::<Result<_, _>>()?;

        if bytes.len() != 16 {
            return Err(format!(
                "点分十进制 IPv6 必须包含 16 个字节，实际为 {}",
                bytes.len()
            ));
        }
        let octets: [u8; 16] = bytes
            .try_into()
            .map_err(|v: Vec<u8>| format!("字节数组长度转换失败: {}", v.len()))?;
        Ok(std::net::Ipv6Addr::from(octets))
    }
}

/// FM350 特有的 IPv6 表示：**点分十进制**（16 个字节逐段写成十进制）。
///
/// 解码统一委托 [`CgcontrdpIpv6Decoder`]（标准库 `Ipv6Addr` 大端还原与压缩输出）；
/// 上层占位过滤拒绝全零 `::` 与回环 `::1`。
fn decode_dotted_ipv6(s: &str) -> Option<String> {
    let ip = CgcontrdpIpv6Decoder::decode(s).ok()?;
    if ip.is_unspecified() || ip.is_loopback() {
        return None;
    }
    Some(ip.to_string())
}

/// 把 AT 上报的 IPv6 归一化为可写进 UCI / 可展示的标准写法；非法或占位返回 `None`。
///
/// 两条通路：
///   * 标准冒号形式 —— 先做**结构校验**，再排除全零占位。旧版只要含十六进制
///     字符就采信，`gg::1`、`2001:db8::8::1`（两个 `::`）这类脏值会被原样写进
///     UCI；现由 [`well_formed_colon_v6`] 拦下。
///   * FM350 的点分十进制形式 —— 走 [`decode_dotted_ipv6`]。
///
/// zone id（`%eth2`）与方括号展示形态（`[2001:db8::1]`）在此剥掉。
pub fn normalize_ipv6(s: &str) -> Option<String> {
    if s.contains(':') {
        let core = s
            .trim()
            .trim_start_matches('[')
            .trim_end_matches(']')
            .split('%')
            .next()
            .unwrap_or("");
        if core.is_empty() || !well_formed_colon_v6(core) {
            return None;
        }
        let hex: String = core.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        if hex.is_empty() || hex.chars().all(|c| c == '0') {
            return None;
        }
        Some(core.to_string())
    } else {
        decode_dotted_ipv6(s)
    }
}

/// 字符串是否「看起来像」 IPv6（含冒号，或为 16 段点分十进制）。
///
/// 用于 `AT+CGPADDR` 的**地址族判别**：`CGPADDR` 的第三个字段位一旦出现
/// 过（哪怕是 `::1` 占位），就说明网络侧对 IPv6 表过态 —— 此时绝不能
/// 再用 `CGCONTRDP` 的残留值兜底。
pub fn looks_v6(s: &str) -> bool {
    let s = s.trim().trim_matches('"');
    if s.contains(':') {
        return true;
    }
    s.split('.').count() == 16
}

/// 测试与断言用的布尔入口：合法 IPv6（非占位）为 true。
#[cfg(test)]
fn is_valid_ipv6(s: &str) -> bool {
    normalize_ipv6(s).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipv4_accepts_real_fm350_address() {
        // 实机 AT+CGPADDR=1 返回的真实地址
        assert!(is_valid_ipv4("10.5.23.212"));
        assert!(is_valid_ipv4("221.179.38.7"));
    }

    #[test]
    fn ipv4_rejects_fm350_dummy_v6_address() {
        // FM350 在 IPv6 未分配时回 16 段点分十进制伪地址
        let dummy = "0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1";
        assert!(!is_valid_ipv4(dummy));
        assert!(!is_valid_ipv4("32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8"));
    }

    #[test]
    fn ipv4_rejects_edge_cases() {
        assert!(!is_valid_ipv4(""));
        assert!(!is_valid_ipv4("0.0.0.0"));
        assert!(!is_valid_ipv4("10.5.23"));
        assert!(!is_valid_ipv4("10.5.23.256"));
        assert!(!is_valid_ipv4("10.5.23.a"));
        assert!(!is_valid_ipv4("::1"));
    }

    #[test]
    fn ipv6_accepts_proper_notation() {
        assert!(is_valid_ipv6("2001:db8:1234::1"));
        assert!(is_valid_ipv6("fe80::1"));
    }

    #[test]
    fn ipv6_rejects_dummy_and_empty() {
        assert!(!is_valid_ipv6(""));
        assert!(!is_valid_ipv6("10.5.23.212"));
        assert!(!is_valid_ipv6("0:0:0:0:0:0:0:0"));
        assert!(!is_valid_ipv6("0000:0000:0000:0000:0000:0000:0000:0000"));
    }

    #[test]
    fn ipv6_decodes_fm350_dotted_notation() {
        // 实机 AT+CGCONTRDP=1 原始响应中的 <PDP_addr> 与 <gateway>
        let addr = "32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8";
        let gw = "32.1.13.184.32.0.0.4.0.0.0.0.0.0.0.8";
        assert!(is_valid_ipv6(addr));
        assert_eq!(normalize_ipv6(addr).as_deref(), Some("2001:db8:2000::8"));
        assert_eq!(normalize_ipv6(gw).as_deref(), Some("2001:db8:2000:4::8"));
    }

    #[test]
    fn ipv6_rejects_fm350_dotted_placeholder() {
        let dummy = "0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1";
        assert!(!is_valid_ipv6(dummy));
        assert_eq!(normalize_ipv6(dummy), None);
        assert!(!is_valid_ipv6("0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0"));
        assert!(!is_valid_ipv6("1.2.3.4"));
        assert!(!is_valid_ipv6("32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.256"));
    }

    #[test]
    fn ipv6_colon_structure_enforced() {
        assert_eq!(normalize_ipv6("gg::1"), None);
        assert_eq!(normalize_ipv6("2001:db8::8::1"), None); // 两个 ::
        assert_eq!(normalize_ipv6("2001:db8:2000:4:0:0:0:8:1"), None); // 9 组
        assert_eq!(normalize_ipv6("fe80:1:2:3:4:5:6"), None); // 7 组缺 ::
        assert_eq!(normalize_ipv6(":2001:db8::1"), None); // 头部空组
        assert_eq!(normalize_ipv6("2001:db8:2000:4:0:0:0:80000"), None); // 组过长
                                                                         // zone id 与方括号展示形态
        assert_eq!(normalize_ipv6("fe80::1%eth2").as_deref(), Some("fe80::1"));
        assert_eq!(
            normalize_ipv6("[2001:db8::8]").as_deref(),
            Some("2001:db8::8")
        );
        // 恰好 8 组、无 :: —— 原样返回，不重新压缩
        assert_eq!(
            normalize_ipv6("2001:db8:2000:4:0:0:0:8").as_deref(),
            Some("2001:db8:2000:4:0:0:0:8")
        );
    }

    #[test]
    fn link_local_detection() {
        assert!(is_link_local_v6("fe80::1"));
        assert!(is_link_local_v6("FE80::200:11ff:fe12:1314"));
        assert!(is_link_local_v6("febf::1"));
        assert!(!is_link_local_v6("2001:db8:358:43b::1"));
        assert!(!is_link_local_v6("::1"));
        assert!(!is_link_local_v6(""));
    }

    #[test]
    fn looks_v6_discriminates_address_family() {
        assert!(looks_v6("2001:db8::8"));
        assert!(looks_v6("0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1")); // 占位也算 v6 位出现
        assert!(!looks_v6("10.5.23.212"));
        assert!(!looks_v6(""));
    }

    /// 手册 §12.2.10：IPv4 的字段 3 是「地址 + 掩码」8 段拼接。
    #[test]
    fn contrdp_parses_ipv4_with_subnet_mask() {
        let p = parse_contrdp_addr("10.5.23.212.255.255.255.0").unwrap();
        assert_eq!(p.addr, "10.5.23.212");
        assert_eq!(p.mask.as_deref(), Some("255.255.255.0"));
        assert!(!p.v6);
    }

    #[test]
    fn contrdp_accepts_bare_ipv4_from_old_firmware() {
        let p = parse_contrdp_addr("10.5.23.212").unwrap();
        assert_eq!(p.addr, "10.5.23.212");
        assert_eq!(p.mask, None);
        assert!(!p.v6);
    }

    #[test]
    fn contrdp_parses_dotted_ipv6_and_mask() {
        let addr = "32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8";
        let mask = "255.255.255.255.255.255.255.255.255.255.255.255.255.255.255.255";
        let p = parse_contrdp_addr(&format!("{}.{}", addr, mask)).unwrap();
        assert_eq!(p.addr, "2001:db8:2000::8");
        assert!(p.v6);
    }

    #[test]
    fn contrdp_rejects_dummy_and_bad_mask() {
        // 占位地址（全零 / ::1）必须拒绝
        assert!(parse_contrdp_addr("0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1").is_none());
        // 非连续掩码：保留地址、丢弃掩码
        let p = parse_contrdp_addr("10.5.23.212.255.0.255.0").unwrap();
        assert_eq!(p.addr, "10.5.23.212");
        assert_eq!(p.mask, None);
    }

    #[test]
    fn netmask_validation_requires_contiguous_ones() {
        assert!(is_valid_netmask4("255.255.255.0"));
        assert!(is_valid_netmask4("255.255.255.252"));
        assert!(is_valid_netmask4("255.255.255.255"));
        assert!(is_valid_netmask4("128.0.0.0"));
        assert!(!is_valid_netmask4("255.0.255.0"));
        assert!(!is_valid_netmask4("0.0.0.0"));
        assert!(!is_valid_netmask4("255.255.255"));
        assert!(!is_valid_netmask4("256.0.0.0"));
    }

    #[test]
    fn cgcontrdp_decoder_roundtrips_and_formats_rfc5952() {
        // 36 -> 0x24, 14 -> 0x0e, 0 -> 0x00, 31 -> 0x1f, ... 大端 [24,0e] -> 0x240e
        let raw = "36.14.0.31.0.1.0.0.0.0.0.0.0.0.0.1";
        let ip = CgcontrdpIpv6Decoder::decode(raw).expect("decode dotted ipv6");
        assert_eq!(ip.to_string(), "240e:1f:1::1");
        assert_eq!(ip.segments(), [0x240e, 0x001f, 0x0001, 0, 0, 0, 0, 1]);
        // 完整十六字节全零、IID-only（前 64 位全 0）、标准文档段地址
        assert_eq!(
            CgcontrdpIpv6Decoder::decode("32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8")
                .unwrap()
                .to_string(),
            "2001:db8:2000::8"
        );
        assert_eq!(
            CgcontrdpIpv6Decoder::decode("0.0.0.0.0.0.0.0.1.2.3.4.5.6.7.8")
                .unwrap()
                .to_string(),
            "::102:304:506:708"
        );
        assert_eq!(
            CgcontrdpIpv6Decoder::decode("1.0.2.0.3.0.4.0.5.0.6.0.7.0.8.0")
                .unwrap()
                .to_string(),
            "100:200:300:400:500:600:700:800"
        );
    }

    #[test]
    fn cgcontrdp_decoder_strict_validation_errors() {
        // 字节数不足 / 过多
        assert!(CgcontrdpIpv6Decoder::decode("1.2.3.4").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("1.2.3.4.5.6.7.8.9.10.11.12.13.14.15").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("1.2.3.4.5.6.7.8.9.10.11.12.13.14.15.16.17").is_err());
        // 字节越界 256、负数、+ 号、空段、非数字
        assert!(CgcontrdpIpv6Decoder::decode("32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.256").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("-1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("+1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("1..0.0.0.0.0.0.0.0.0.0.0.0.0.0.1").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("a.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("2001:db8::1").is_err());
        assert!(CgcontrdpIpv6Decoder::decode("").is_err());
    }

    #[test]
    fn cgcontrdp_decoder_pure_vs_placeholder_policy_layered() {
        // 解码器纯转换：::1 与 :: 都能返回合法 Ipv6Addr；上层 normalize_ipv6 负责占位过滤
        let loopback_dotted = "0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1";
        assert!(CgcontrdpIpv6Decoder::decode(loopback_dotted)
            .unwrap()
            .is_loopback());
        assert_eq!(normalize_ipv6(loopback_dotted), None);
        assert!(
            CgcontrdpIpv6Decoder::decode("0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0")
                .unwrap()
                .is_unspecified()
        );
        assert_eq!(normalize_ipv6("0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0"), None);
    }
}
