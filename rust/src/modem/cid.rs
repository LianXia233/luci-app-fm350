//! 数据 CID 自动识别：排除 IMS 信令承载，选择可承载主机数据业务的数据 PDN CID。
//!
//! ## 文档与实机依据（实现前必须理解的四条边界）
//!
//! 1. **以 `AT+CGCONTRDP`（无参）的实际承载 APN 为准，不能只看 `AT+CGDCONT?`**。
//!    `CGDCONT?` 是本地持久化定义：实机实测 CID 1 的 `CGDCONT` 写着 `ctnet`，
//!    但 `CGCONTRDP` 非参形式回报的该 CID 实际承载 APN 却是 `IMS`
//!    （`+CGCONTRDP: 1,,"IMS",...`），而数据承载落在 CID 2（`CTNET`）。
//! 2. **`CGACT?` / 地址缓存的方言兼容（见 README「拨号链路判据与 IPv6 伪地址陷阱」）**：
//!    FM350 29.24 的 `AT+CGACT?` 只回裸 `OK`；`CGPADDR` 在部分上下文去激活后仍会
//!    残留旧地址（`CGPADDR=1` 还可能把 IPv4 位填成 `0.0.0.0.0.0...` 十六段占位串）。
//!    因此选 CID 不以单次 `CGPADDR` 作为唯一判据，而是结合「非参 `CGCONTRDP` 已列出
//!    的非 IMS 承载 APN + 配置目标 APN 匹配 + 有效 IPv4（非 `0.0.0.0`/占位）」打分。
//! 3. **粘性优先，绝不因 RX 0 / 数据面未绑定来回换 CID（README「FM350 模组体质问题」）**：
//!    控制面正常但 RNDIS `rx_packets=0` 属于 MD 域内部 RNDIS 通道未绑到数据 PDN 的
//!    体质问题，主机侧换 CID / 反复重拨并不能修复，只会与 `downlink_unbound` 自愈抑制
//!    冲突并制造接口抖动。同样地，F27 等带 `atproxy` 的固件线若固定绑定某个数据 CID，
//!    随意换 CID 也会让 RNDIS 落不到数据上。因此自动模式只在「已附着非 IMS 承载」
//!    之间选优，并对上次选中的 CID（或手动配置兜底 `cfg.cid`）给粘性加分；RX 0 场景
//!    仍按既有 `net_guard` / `downlink_unbound` 策略与模组重启路径处理。
//! 4. **保护 IMS 承载（不主动去激活 IMS PDN）**：文档记载去激活可能回
//!    `+CME ERROR: 54015`，而对 IMS 承载去激活还会打断 VoLTE 并立即被网络重建。
//!    auto 模式下若选中的 CID 实际变为 IMS 承载，只把该 CID 加入短时避让集（内存、
//!    带过期时间）后重选其它数据 CID，绝不对 IMS CID 下发 `CGACT=0` 重建。

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::pdp::{bearer_apn_info, is_ims_apn, is_known_data_apn};
use super::run_list_as;
use crate::addr::is_valid_ipv4;
use crate::at::queue::AtPriority;
use crate::at::{at_cmd, AtHandle};
use crate::config::Config;

/// 自动识别结果缓存 TTL：小于守护默认 30 s 巡检周期，避免同一拍 `pdp()` 紧接
/// `dial()` 时重复发探测 AT 命令，又能在运营商把数据承载换到新 CID 后及时跟上。
const CACHE_TTL: Duration = Duration::from_secs(20);

/// IMS 冲突避让时长：某 CID 被选为数据 CID 却实测为 IMS 承载后，180 s 内不再选它。
const AVOID_TTL: Duration = Duration::from_secs(180);

/// 单次探测最多补发 `CGPADDR=<cid>` 的候选 CID 数上限，限制 AT 突发数量。
const MAX_PADDR_PROBES: usize = 4;

struct CacheEntry {
    want_apn: String,
    cid: u32,
    resolved_at: Instant,
}

fn cache_slot() -> &'static Mutex<Option<CacheEntry>> {
    static SLOT: OnceLock<Mutex<Option<CacheEntry>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn avoid_slot() -> &'static Mutex<Vec<(u32, Instant)>> {
    static SLOT: OnceLock<Mutex<Vec<(u32, Instant)>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(Vec::new()))
}

fn last_cid_slot() -> &'static Mutex<u32> {
    static SLOT: OnceLock<Mutex<u32>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(0))
}

/// 读取当前仍在有效期内的避让 CID 集（顺带清理过期项）。
fn active_avoid(now: Instant) -> BTreeSet<u32> {
    let mut set = BTreeSet::new();
    if let Ok(mut g) = avoid_slot().lock() {
        g.retain(|(_, exp)| *exp > now);
        for (c, _) in g.iter() {
            set.insert(*c);
        }
    }
    set
}

/// 记录某 CID 因实测为 IMS 承载而短时避让，并清空结果缓存让下次立即重算。
pub fn mark_avoided(cid: u32) {
    if !(1..=16).contains(&cid) {
        return;
    }
    let now = Instant::now();
    if let Ok(mut g) = avoid_slot().lock() {
        g.retain(|(c, exp)| *exp > now && *c != cid);
        g.push((cid, now + AVOID_TTL));
    }
    if let Ok(mut c) = cache_slot().lock() {
        *c = None;
    }
}

/// 非数据 APN 判据：IMS 或紧急呼叫 `sos`（紧急承载不可作为上网数据承载）。
fn is_non_data_apn(apn: &str) -> bool {
    let s = apn.trim().trim_matches('"').to_ascii_lowercase();
    is_ims_apn(&s) || s.split(['.', '-', '_']).any(|p| p == "sos")
}

/// APN 基名匹配（忽略大小写与 `.MNCxxx.MCCxxx.GPRS` 规范后缀）。
///
/// 例：`ctnet` 与 `CTNET.MNC011.MCC460.GPRS` 匹配；`ctimsnet` 与 `ims` 不匹配。
pub fn apn_base_matches(apn: &str, want_apn: &str) -> bool {
    let want = want_apn.trim().trim_matches('"').to_ascii_lowercase();
    if want.is_empty() {
        return false;
    }
    let apn_l = apn.trim().trim_matches('"').to_ascii_lowercase();
    if apn_l.is_empty() {
        return false;
    }
    let base_of = |s: &str| s.split(['.', '-', '_']).next().unwrap_or("").to_string();
    apn_l == want || base_of(&apn_l) == base_of(&want)
}

/// `CGPADDR=<cid>` 回显中是否存在有效非零 IPv4（排除 `0.0.0.0` 与十六段占位串）。
fn resp_has_ipv4(resp: &str) -> bool {
    for row in crate::at::rows(resp, "+CGPADDR") {
        if row.iter().skip(1).any(|x| is_valid_ipv4(x)) {
            return true;
        }
    }
    false
}

/// 行内 `<local_addr and subnet_mask>` 是否携带有效 IPv4。
fn contr_row_ipv4(row: &[String]) -> bool {
    row.get(3)
        .map(|s| {
            crate::addr::parse_contrdp_addr(s)
                .map(|p| !p.v6)
                .unwrap_or(false)
        })
        .unwrap_or(false)
}

/// 纯选择逻辑（与 AT 收发解耦，便于完整单元测试覆盖）。
///
/// * `avoid`：临时排除的 CID（如刚实测为 IMS 承载的候选）；
/// * `preferred_hint`：粘性偏好 CID（上次自动选中的 CID，或手动配置兜底值）；
/// * `paddr_v4`：额外探测得到的各候选 CID 是否有有效 IPv4（候选唯一时可为空）。
pub fn select_data_cid(
    cgdcont: &str,
    contrdp: &str,
    paddr_v4: &BTreeMap<u32, bool>,
    want_apn: &str,
    preferred_hint: u32,
    avoid: &BTreeSet<u32>,
) -> u32 {
    let mut cgd_apn: BTreeMap<u32, String> = BTreeMap::new();
    for row in crate::at::rows(cgdcont, "+CGDCONT") {
        if let Some(c) = row
            .first()
            .and_then(|x| x.parse::<u32>().ok())
            .filter(|n| (1..=16).contains(n))
        {
            if let Some(a) = row.get(2) {
                cgd_apn.entry(c).or_insert_with(|| a.trim().to_string());
            }
        }
    }

    let mut contr_seen: BTreeSet<u32> = BTreeSet::new();
    let mut bearer_apn: BTreeMap<u32, String> = BTreeMap::new();
    let mut contr_v4: BTreeSet<u32> = BTreeSet::new();
    for row in crate::at::rows(contrdp, "+CGCONTRDP") {
        if let Some(c) = row
            .first()
            .and_then(|x| x.parse::<u32>().ok())
            .filter(|n| (1..=16).contains(n))
        {
            contr_seen.insert(c);
            if bearer_apn.get(&c).map(String::is_empty).unwrap_or(true) {
                if let Some(a) = row.get(2) {
                    if !a.trim().is_empty() {
                        bearer_apn.insert(c, a.trim().to_string());
                    }
                }
            }
            if contr_row_ipv4(&row) {
                contr_v4.insert(c);
            }
        }
    }

    // IMS 集合：以 CGCONTRDP 实际承载 IMS 判定（与 pdp.bearer_is_ims 同一函数，
    // 保证自动选出的 CID 不会被后续 pdp() 判成 IMS），其次用无实际承载时的
    // CGDCONT 定义兜底识别 `ims`/`sos` 配置项。
    let mut ims_cids: BTreeSet<u32> = BTreeSet::new();
    for c in 1..=16u32 {
        let (b_apn, b_ims) = bearer_apn_info(contrdp, c);
        if b_ims || (!b_apn.is_empty() && is_non_data_apn(&b_apn)) {
            ims_cids.insert(c);
            continue;
        }
        if !bearer_apn.contains_key(&c) {
            if let Some(a) = cgd_apn.get(&c) {
                if is_non_data_apn(a) {
                    ims_cids.insert(c);
                }
            }
        }
    }

    // 第一优先：非参 CGCONTRDP 已列出的非 IMS 数据承载候选。
    let active_pool: Vec<u32> = contr_seen
        .iter()
        .copied()
        .filter(|c| !ims_cids.contains(c) && !avoid.contains(c))
        .filter(|c| {
            let ba = bearer_apn.get(c).map(String::as_str).unwrap_or("");
            if !ba.is_empty() {
                return !is_non_data_apn(ba);
            }
            cgd_apn.get(c).map(|a| !is_non_data_apn(a)).unwrap_or(false)
        })
        .collect();

    let score_cid = |c: u32, in_cgd_pool: bool| -> i32 {
        let ba = bearer_apn.get(&c).map(String::as_str).unwrap_or("");
        let cd = cgd_apn.get(&c).map(String::as_str).unwrap_or("");
        let eff_apn = if !ba.is_empty() { ba } else { cd };
        let mut s = 0i32;
        if apn_base_matches(eff_apn, want_apn) {
            s += 100;
        }
        if !in_cgd_pool && (contr_v4.contains(&c) || paddr_v4.get(&c).copied().unwrap_or(false)) {
            s += 40;
        }
        if is_known_data_apn(eff_apn) {
            s += 20;
        }
        if c == preferred_hint {
            s += 30;
        }
        s
    };

    if !active_pool.is_empty() {
        let mut best = active_pool[0];
        let mut best_score = score_cid(best, false);
        // active_pool 来自 BTreeSet 已按 CID 升序：严格 `>` 才替换，平分时保留最小 CID。
        for &c in &active_pool[1..] {
            let s = score_cid(c, false);
            if s > best_score {
                best = c;
                best_score = s;
            }
        }
        return best;
    }

    // 第二优先：尚无已建数据承载时，选 CGDCONT 中非 IMS 且未被 IMS 占用的定义。
    let cgd_pool: Vec<u32> = cgd_apn
        .keys()
        .copied()
        .filter(|c| !ims_cids.contains(c) && !avoid.contains(c))
        .filter(|c| cgd_apn.get(c).map(|a| !is_non_data_apn(a)).unwrap_or(false))
        .collect();
    if !cgd_pool.is_empty() {
        let mut best = cgd_pool[0];
        let mut best_score = score_cid(best, true);
        for &c in &cgd_pool[1..] {
            let s = score_cid(c, true);
            if s > best_score {
                best = c;
                best_score = s;
            }
        }
        return best;
    }

    // 最终兜底：优先用未被 IMS 占用且未在避让集中的偏好 CID，其次最小空闲 CID。
    if (1..=16).contains(&preferred_hint)
        && !ims_cids.contains(&preferred_hint)
        && !avoid.contains(&preferred_hint)
    {
        return preferred_hint;
    }
    (1..=16u32)
        .find(|c| !ims_cids.contains(c) && !avoid.contains(c))
        .or_else(|| (1..=16u32).find(|c| !ims_cids.contains(c)))
        .unwrap_or_else(|| preferred_hint.clamp(1, 16))
}

/// 自动识别当前数据 CID（带 20 s 短缓存与短时避让集）。
pub fn detect(at: &AtHandle, prio: AtPriority, cfg: &Config) -> u32 {
    let now = Instant::now();
    let want_apn = cfg.apn.trim().to_string();
    if let Ok(g) = cache_slot().lock() {
        if let Some(e) = g.as_ref() {
            if e.want_apn.eq_ignore_ascii_case(&want_apn)
                && now.duration_since(e.resolved_at) < CACHE_TTL
            {
                return e.cid;
            }
        }
    }

    let avoid = active_avoid(now);
    let cmds = [at_cmd::CGCONTRDP_READ, at_cmd::CGDCONT_READ];
    let out = run_list_as(at, prio, cfg, &cmds);
    let contr = out
        .iter()
        .find(|(c, _)| c == at_cmd::CGCONTRDP_READ)
        .map(|(_, r)| r.as_str())
        .unwrap_or("");
    let cgdcont = out
        .iter()
        .find(|(c, _)| c == at_cmd::CGDCONT_READ)
        .map(|(_, r)| r.as_str())
        .unwrap_or("");

    // 先粗算一次非 IMS 候选数：只有存在多个候选时才补发 CGPADDR 探测（最多 4 个），
    // 单候选（最常见：IMS 在 cid 1、CTNET 在 cid 2）只花 2 条只读 AT，不额外加查询。
    let mut prelim_avoid = avoid.clone();
    for c in 1..=16u32 {
        let (b_apn, ims) = bearer_apn_info(contr, c);
        if ims || (!b_apn.is_empty() && is_non_data_apn(&b_apn)) {
            prelim_avoid.insert(c);
        }
    }
    let mut non_ims_contr_cids: BTreeSet<u32> = BTreeSet::new();
    for row in crate::at::rows(contr, "+CGCONTRDP") {
        if let Some(c) = row
            .first()
            .and_then(|x| x.parse::<u32>().ok())
            .filter(|n| (1..=16).contains(n))
        {
            if !prelim_avoid.contains(&c) {
                non_ims_contr_cids.insert(c);
            }
        }
    }

    let mut paddr_v4: BTreeMap<u32, bool> = BTreeMap::new();
    if non_ims_contr_cids.len() > 1 {
        let probe_cmds: Vec<String> = non_ims_contr_cids
            .iter()
            .take(MAX_PADDR_PROBES)
            .map(|c| at_cmd::pdp_addr(*c))
            .collect();
        let refs: Vec<&str> = probe_cmds.iter().map(String::as_str).collect();
        for (cmd, resp) in run_list_as(at, prio, cfg, &refs) {
            if let Some(cid_str) = cmd.strip_prefix("AT+CGPADDR=") {
                if let Ok(c) = cid_str.parse::<u32>() {
                    paddr_v4.insert(c, resp_has_ipv4(&resp));
                }
            }
        }
    }

    let preferred_hint = last_cid_slot()
        .lock()
        .ok()
        .map(|g| *g)
        .filter(|c| *c >= 1)
        .unwrap_or(cfg.cid.clamp(1, 16));
    let chosen = select_data_cid(cgdcont, contr, &paddr_v4, &want_apn, preferred_hint, &avoid);
    if let Ok(mut g) = last_cid_slot().lock() {
        *g = chosen;
    }
    if let Ok(mut g) = cache_slot().lock() {
        *g = Some(CacheEntry {
            want_apn,
            cid: chosen,
            resolved_at: now,
        });
    }
    chosen
}

/// 把 `cfg` 解析为带有确定数值 `cid` 的配置副本（`cid_auto` 关闭，供单次拨号事务使用）。
///
/// 手动模式（`!cfg.cid_auto`）原样返回，不发起任何额外 AT 查询。
pub fn resolve_config(at: &AtHandle, prio: AtPriority, cfg: &Config) -> Config {
    if !cfg.cid_auto {
        return cfg.clone();
    }
    let mut c = cfg.clone();
    c.cid = detect(at, prio, cfg);
    c.cid_auto = false;
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-27 实机形态（脱敏假 IP）：CID 1 是 IMS，CID 2 是 CTNET，
    /// 且 CGDCONT 里 CID 1 的定义也写着 `ctnet`（若只看 CGDCONT 必误选 CID 1）。
    fn real_world_ims_on_cid1() -> (&'static str, &'static str) {
        (
            "+CGDCONT: 2,\"IPV4V6\",\"ctnet\",\"\",,,,,,,,,,\n+CGDCONT: 1,\"IPV4V6\",\"ctnet\",\"\",,,,,,,,,,\nOK",
            "+CGCONTRDP: 1,,\"IMS\",\"\",\"\",\"192.0.2.1\",\"\",\"\",0,,1,,0\n+CGCONTRDP: 2,,\"CTNET\",\"\",\"\",\"192.0.2.53\",\"\",\"\",0,,0,,0\nOK",
        )
    }

    #[test]
    fn auto_cid_picks_ctnet_over_ims_even_when_cgdcont_looks_identical() {
        let (cgd, contr) = real_world_ims_on_cid1();
        let picked = select_data_cid(cgd, contr, &BTreeMap::new(), "ctnet", 1, &BTreeSet::new());
        assert_eq!(picked, 2, "IMS 占 cid 1 时必须自动选到 ctnet 所在的 cid 2");
    }

    #[test]
    fn auto_cid_ignores_stale_like_ip_fragment_on_ims_cid() {
        // 即使 CGPADDR 探测里 IMS CID 混入了非零 IPv4（异常情况），IMS 集合仍优先排除它
        let mut p4 = BTreeMap::new();
        p4.insert(1, true);
        p4.insert(2, true);
        let (cgd, contr) = real_world_ims_on_cid1();
        assert_eq!(
            select_data_cid(cgd, contr, &p4, "ctnet", 1, &BTreeSet::new()),
            2
        );
    }

    #[test]
    fn apn_base_matching_handles_canonical_suffix_without_false_ims() {
        assert!(apn_base_matches("CTNET", "ctnet"));
        assert!(apn_base_matches("ctnet.MNC011.MCC460.GPRS", "ctnet"));
        assert!(apn_base_matches("3gnet", "3GNET"));
        assert!(!apn_base_matches("ctimsnet", "ctnet"));
        assert!(!apn_base_matches("ims", "ctnet"));
        assert!(!apn_base_matches("ctnet", ""));
    }

    #[test]
    fn cgpaddr_parser_rejects_sixteen_part_placeholder() {
        // 实机 CGPADDR=1 回的 IPv4 槽十六段占位串：不能当作有效数据 IPv4
        assert!(!resp_has_ipv4(
            "+CGPADDR: 1,\"0.0.0.0.0.0.0.0.24.244.221.137.82.52.171.94\",\"\"\nOK"
        ));
        assert!(resp_has_ipv4("+CGPADDR: 2,\"192.0.2.10\",\"\"\nOK"));
        assert!(!resp_has_ipv4("+CGPADDR: 2,\"0.0.0.0\",\"\"\nOK"));
    }

    #[test]
    fn multiple_data_bearers_prefer_configured_apn_then_sticky_cid() {
        let cgd = "+CGDCONT: 1,\"IPV4V6\",\"ctnet\"\n+CGDCONT: 3,\"IPV4V6\",\"cmnet\"\nOK";
        let contr = concat!(
            "+CGCONTRDP: 1,,\"CTNET\",\"\",\"\",\"192.0.2.53\",,,,0\n",
            "+CGCONTRDP: 3,,\"CMNET\",\"\",\"\",\"198.51.100.9\",,,,0\nOK"
        );
        // 粘性偏好 cid 3，但目标 APN 是 cmnet：APN 匹配优先选 3
        assert_eq!(
            select_data_cid(cgd, contr, &BTreeMap::new(), "cmnet", 1, &BTreeSet::new()),
            3
        );
        // 粘性偏好 cid 3，但目标 APN 是 ctnet：APN 匹配优先选 1
        assert_eq!(
            select_data_cid(cgd, contr, &BTreeMap::new(), "ctnet", 3, &BTreeSet::new()),
            1
        );
        // 目标 APN 与两者都不完全匹配时：按粘性偏好留在 cid 3，不乱跳（RX 0 保护）
        assert_eq!(
            select_data_cid(
                cgd,
                contr,
                &BTreeMap::new(),
                "iot.example",
                3,
                &BTreeSet::new()
            ),
            3
        );
    }

    #[test]
    fn no_attached_data_bearer_falls_back_to_free_non_ims_cid() {
        // 只有 IMS 已建承载，且 CGDCONT 没有非 IMS 定义：不能抢 IMS 所在的 cid 1
        let cgd = "+CGDCONT: 1,\"IPV4V6\",\"ims\"\nOK";
        let contr = "+CGCONTRDP: 1,,\"IMS\",\"\",\"\",,,,,0,,1\nOK";
        assert_eq!(
            select_data_cid(cgd, contr, &BTreeMap::new(), "ctnet", 1, &BTreeSet::new()),
            2,
            "cid 1 为 IMS 时兜底必须避开它选 cid 2"
        );
        // cid 1 空闲且偏好 1：直接回 1
        let empty_cgd = "OK";
        let empty_contr = "OK";
        assert_eq!(
            select_data_cid(
                empty_cgd,
                empty_contr,
                &BTreeMap::new(),
                "ctnet",
                1,
                &BTreeSet::new()
            ),
            1
        );
    }

    #[test]
    fn avoid_set_temporarily_excludes_ims_conflict_candidate() {
        // 候选 cid 1（CTNET）与 cid 2（CTNET）都在，但 cid 1 被临时避让（如刚测得 IMS）：
        // 即便 cid 1 有粘性偏好也应选 cid 2；IMS 所在 cid 2 永不被兜底选中。
        let cgd = "+CGDCONT: 1,\"IPV4V6\",\"ctnet\"\n+CGDCONT: 2,\"IPV4V6\",\"ctnet\"\nOK";
        let contr = concat!(
            "+CGCONTRDP: 1,,\"CTNET\",\"\",\"\",,,,,0\n",
            "+CGCONTRDP: 3,,\"IMS\",\"\",\"\",,,,,1\nOK"
        );
        let mut avoid = BTreeSet::new();
        avoid.insert(1);
        assert_eq!(
            select_data_cid(cgd, contr, &BTreeMap::new(), "ctnet", 1, &avoid),
            2
        );
        assert!(is_non_data_apn("sos.MNC011.MCC460.GPRS"));
        assert!(is_non_data_apn("ims.mnc011.mcc460.gprs"));
        assert!(!is_non_data_apn("ctnet"));
    }

    #[test]
    fn known_data_apn_extended_to_cbnet_and_cmiot() {
        assert!(is_known_data_apn("cbnet"));
        assert!(is_known_data_apn("cmiot5g"));
        assert!(is_known_data_apn("CBNET.MNC015.MCC460.GPRS"));
    }
}
