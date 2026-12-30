//! 网络偏好控制：锁频段 / 锁小区 / 制式优先级 / SIM / CFUN / USB 模式。
//!
//! ## 在线原子下发 + 回读校验（实机验证模型）
//!
//! 手册 §11.1.14 明确 `+GTACT`：`Pin Restricted = No`、`Effect Immediately = Yes`、
//! `Time of Duration = <1s` —— 设计上就是**在线直发**，下发后模组立即按新制式/频段
//! 注册。旧实现自行包裹 `CFUN=0 → 下发 → CFUN=1`，带来三个实测/代码缺陷：
//! 1. 白白断网 15~40 秒，且 `CFUN=0` 期间会被拨号自恢复逻辑（发现非在线自动补发
//!    `CFUN=1`）或其它轮询插队；三条命令又是三个独立队列 Job，无法独占串口。
//! 2. `AtPort::command()` 超时也返回 `Ok(空串)`，旧代码只查 `has_error` 不查 `OK`，
//!    模组根本没执行也会向前端报「下发成功」。
//! 3. 频段锁不读回核对，锁了没生效与「省略频段参数不清除旧锁」都被掩盖。
//!
//! 现 `lock_band` / `lock_cell` 在**同一个高优先级 AT Job 闭包**内完成：
//! `在线下发 → 必须见到结果码 OK → AT 口直读 ? 回显 → 核对目标参数`，
//! 中间不允许任何其它 AT 任务插入。`EMMCHLCK` 在线直发与回读格式已由实机实测确认
//! （`AT+EMMCHLCK=1,7,0,1800,294` → `OK` → `+EMMCHLCK:1,7,0,1800,294,0`）。

use super::{run, run_as, run_list};
use crate::at::queue::AtPriority;
use crate::at::{at_cmd, AtHandle, AtResult};
use crate::config::Config;
use std::time::Duration;

/// 锁制式与频段（`AT+GTACT`）。
///
/// `<rat>` 取值（手册 §11.1.14）：1 = UMTS，2 = LTE，4 = LTE/UMTS，
/// **10 = Automatic**，14 = NR-RAN，16 = NR-RAN/WCDMA，17 = NR-RAN/LTE，
/// 20 = NR-RAN/WCDMA/LTE。**20 并非「自动」，20 是三模全开；10 才是 Automatic。**
/// 手册 Note 6 说明：下发 10（自动）之后查询会回显 20，两者极易混淆。
///
/// **参数是位置参数**，频段前必须给 `<PreferredAct1>`、`<PreferredAct2>`
/// 留出位置（不需要时用空位占位）：
///
/// ```text
/// AT+GTACT=<rat>[,[<PreferredAct1>],[<PreferredAct2>][,<band_1>[,<band_2>…]]]
/// ```
///
/// 手册 Note 3：三模（rat=20）下 PreferredAct1/2 只有 RAT Combination Table
/// 里那十种组合合法，**其余一律 rejected**。把频段写在第 2 位（如
/// `20,5041,5078`）会被当成 PreferredAct1=5041 而直接被拒。
///
/// 频段编码：LTE 为 `100 + n`（101 = B1 … 171 = B71）；NR 为 `"50"` 与
/// band 号十进制拼接（501 = n1 … 5041 = n41 … 50512 = n512）；
/// UMTS 为 1..10；0 = 自动选频。
///
/// 例：`AT+GTACT=20,6,3,5078` = 三模 + NR 优先于 LTE + 锁 n78。
pub fn lock_band(at: &AtHandle, cfg: &Config, args: &[String]) -> AtResult<Vec<(String, String)>> {
    if args.is_empty() {
        return Err("缺少 AT+GTACT 参数，例如 14 / 2 / 20 / 20,6,3,5078".to_string());
    }
    validate_gtact(args)?;
    let cmd = at_cmd::set_gtact(&args.join(","));
    let want_rat: u32 = args[0].trim().parse().unwrap_or(20);
    let bands: Vec<u32> = args
        .iter()
        .skip(3)
        .filter_map(|s| {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                t.parse::<u32>().ok()
            }
        })
        .filter(|b| *b != 0)
        .collect();

    // 单个 Job 内独占 AT 口完成 下发 → 回读核对，杜绝巡检/拨号任务插队。
    at.run(AtPriority::High, cfg, move |p, _| {
        let set_resp = p
            .command(&cmd)
            .map_err(|e| format!("指令 {} 下发失败：{}", cmd, e))?;
        let set_resp = ensure_ok(&cmd, set_resp)?;

        let mut last_read = String::new();
        let mut last_err: Option<String> = None;
        for attempt in 0..6 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(700));
            }
            match p.command(at_cmd::GTACT_READ) {
                Ok(r) if !crate::at::has_error(&r) => {
                    last_read = r.clone();
                    if gtact_readback_matches(&r, want_rat, &bands) {
                        return Ok(vec![
                            (cmd.clone(), set_resp),
                            (at_cmd::GTACT_READ.to_string(), r),
                        ]);
                    }
                    last_err = None;
                }
                Ok(r) => last_read = r,
                Err(e) => last_err = Some(e),
            }
        }

        let detail = if let Some(e) = last_err.filter(|_| last_read.trim().is_empty()) {
            format!("回读 {} 异常：{}", at_cmd::GTACT_READ, e)
        } else if last_read.trim().is_empty() {
            "回读为空（模组可能正忙于重选制式）".to_string()
        } else {
            format!(
                "回读 {} 为 {}",
                at_cmd::GTACT_READ,
                last_read.replace(['\r', '\n'], " ")
            )
        };
        Err(format!(
            "{} 已返回 OK，但回读核对未确认生效（期望 rat={}{}）：{}",
            cmd,
            want_rat,
            if bands.is_empty() {
                String::new()
            } else {
                format!("、包含 {} 个指定频段", bands.len())
            },
            detail
        ))
    })
}

/// 频段编码所属桶：1=UMTS，2=LTE，3=NR，4=未识别扩展编码（0 为自动选频不入桶）。
fn gtact_band_bucket(n: u32) -> u8 {
    if (1..=10).contains(&n) {
        1
    } else if (101..=171).contains(&n) {
        2
    } else if n != 0 && crate::modem::band::nr_band_from_code(&n.to_string()).is_some() {
        3
    } else {
        4
    }
}

/// 解析 `+GTACT:` 回显并核对 `<rat>`（Note 6：10 回读为 20）与指定频段的实际生效集合。
///
/// 手册 Note 5：频段表按制式分桶，改一个 RAT 的频段不动其它 RAT 的频段表，而
/// `+GTACT?` 会把各桶拼在同一行返回（`rat=20` 时回读常含全部 UMTS/LTE 编码）。
/// 因此核对规则是：**只在本次下发涉及的频段桶内要求严格集合相等**（不能多也不能少），
/// 未涉及的桶不约束。旧版只查「want_bands 是否都在 got 里」，模组根本没收敛也判成功；
/// 下发 `<Band>=0`（清锁）时 `want_bands` 为空，模组回显展开后的全量列表，只核对 rat。
fn gtact_readback_matches(resp: &str, want_rat: u32, want_bands: &[u32]) -> bool {
    let body = resp
        .lines()
        .map(str::trim)
        .find_map(|l| l.strip_prefix("+GTACT:").map(str::trim))
        .unwrap_or("");
    if body.is_empty() {
        return false;
    }
    let parts: Vec<&str> = body.split(',').map(str::trim).collect();
    let Some(mode_str) = parts.first() else {
        return false;
    };
    let Ok(mode) = mode_str.parse::<u32>() else {
        return false;
    };
    let expected_mode = if want_rat == 10 { 20 } else { want_rat };
    if mode != expected_mode {
        return false;
    }
    let want_real: Vec<u32> = want_bands.iter().copied().filter(|b| *b != 0).collect();
    if want_real.is_empty() {
        return true;
    }
    let got_bands: Vec<u32> = parts
        .iter()
        .skip(3)
        .filter_map(|s| {
            if s.is_empty() {
                None
            } else {
                s.parse::<u32>().ok()
            }
        })
        .collect();

    for bucket in [1u8, 2, 3, 4] {
        let mut want_b: Vec<u32> = want_real
            .iter()
            .copied()
            .filter(|b| gtact_band_bucket(*b) == bucket)
            .collect();
        if want_b.is_empty() {
            continue; // 本次未指定该制式桶，Note 5 允许保持原状
        }
        let mut got_b: Vec<u32> = got_bands
            .iter()
            .copied()
            .filter(|b| gtact_band_bucket(*b) == bucket)
            .collect();
        want_b.sort_unstable();
        want_b.dedup();
        got_b.sort_unstable();
        got_b.dedup();
        if bucket == 4 {
            // 未识别的扩展编码只核对存在性，不约束桶内全集
            if !want_b.iter().all(|b| got_b.contains(b)) {
                return false;
            }
        } else if want_b != got_b {
            return false;
        }
    }
    true
}

/// 手册 §11.1.14 定义的 `<rat>` 合法枚举。
const GTACT_RATS: [u32; 8] = [1, 2, 4, 10, 14, 16, 17, 20];

/// 手册 §11.1.14 定义的 `<PreferredAct1>` / `<PreferredAct2>` 合法值：
/// 2 = WCDMA preferred、3 = LTE preferred、6 = NR-RAN preferred。
const GTACT_PREFS: [u32; 3] = [2, 3, 6];

/// 校验 `AT+GTACT` 的位置参数。不合法时返回可直接展示的中文错误。
fn validate_gtact(args: &[String]) -> AtResult<()> {
    // CRLF 是 AT 的换行符：参数内出现即意味着提前截断当前命令行、把后续
    // 文本当成新命令注入。注意 trim() 与 parse::<u32>() 都会吞掉**尾随**
    // 的 CR/LF，必须先于它们在原始参数上拒绝（`"5078\r"` 这类载荷否则会
    // 绕过 `parse` 校验被拼进 AT+GTACT=…）。
    for (k, item) in args.iter().enumerate() {
        if item.bytes().any(|b| b == b'\r' || b == b'\n') {
            return Err(format!(
                "第 {} 个参数含 CRLF（{:?}），可在 AT 口上注入额外指令，已拒绝",
                k + 1,
                item
            ));
        }
    }
    let tok = |i: usize| args.get(i).map(|s| s.trim()).unwrap_or("");

    // 第 1 位：<rat>
    let rat: u32 = tok(0)
        .parse()
        .map_err(|_| format!("<rat> 必须是整数，当前为 {:?}", tok(0)))?;
    if !GTACT_RATS.contains(&rat) {
        return Err(format!(
            "<rat>={} 不在手册 §11.1.14 的枚举内，合法值为 {:?}（10 = 自动，20 = 三模全开）",
            rat, GTACT_RATS
        ));
    }

    // 第 2、3 位：<PreferredAct1> / <PreferredAct2>，允许留空（= Not stated）
    let pref = |i: usize| -> AtResult<Option<u32>> {
        let t = tok(i);
        if t.is_empty() {
            return Ok(None);
        }
        let v: u32 = t.parse().map_err(|_| {
            format!(
                "第 {} 位是 <PreferredAct{}>，必须是整数或留空，当前为 {:?}。\
                 频段参数要从第 4 位开始写，例如 20,6,3,5078 或 20,,,5078",
                i + 1,
                i,
                t
            )
        })?;
        if !GTACT_PREFS.contains(&v) {
            return Err(format!(
                "<PreferredAct{}>={} 非法，手册只允许 2(WCDMA) / 3(LTE) / 6(NR-RAN)。\
                 若本意是锁频段，请把它移到第 4 位之后",
                i, v
            ));
        }
        Ok(Some(v))
    };
    let p1 = pref(1)?;
    let p2 = pref(2)?;

    // 手册 §11.1.14 Defined Values：<PreferredAct> 的「Selected parameter must
    // be a part of <Act>」—— 优先制式不能选在所选 <rat> 的组合之外
    // （例如 NR/LTE 双模 + WCDMA 优先，模组无从执行）。本校验的意义是：
    // 这类参数会先花掉一次 CFUN 下电上电才被模组拒绝，本地拦住更划算。
    // <rat>=10（Automatic）在手册中语义未明，不收紧。
    if rat != 10 {
        let acts: &[u32] = match rat {
            1 => &[2],
            2 => &[3],
            4 => &[2, 3],
            14 => &[6],
            16 => &[2, 6],
            17 => &[3, 6],
            20 => &[2, 3, 6],
            _ => &[2, 3, 6],
        };
        if let Some(p) = p1 {
            if !acts.contains(&p) {
                return Err(format!(
                    "<PreferredAct1>={} 不属于 <rat>={} 的制式组合（手册要求 Selected parameter \
                     must be a part of <Act>，合法集合 {:?}）",
                    p, rat, acts
                ));
            }
        }
    }

    // 手册 Note 3 + RAT Combination Table：三模下只有这十种组合合法
    if rat == 20 {
        let ok = matches!(
            (p1, p2),
            (None, None)
                | (Some(2), None)
                | (Some(3), None)
                | (Some(6), None)
                | (Some(2), Some(3))
                | (Some(2), Some(6))
                | (Some(3), Some(2))
                | (Some(3), Some(6))
                | (Some(6), Some(2))
                | (Some(6), Some(3))
        );
        if !ok {
            return Err(format!(
                "三模（rat=20）下 PreferredAct 组合 ({:?},{:?}) 不在手册 RAT Combination Table 内，\
                 模组会直接 rejected",
                p1, p2
            ));
        }
    }

    // 第 4 位起：<band_n>，允许空位（未指定则自动选频）
    // 同时校验已明确识别的频段编码与 <rat> 的制式组合是否匹配：
    // 例如 <rat>=2（仅 LTE）却下发 NR 编码 5078（n78），模组必然拒绝，
    // 本地拦住可避免白付一次 CFUN 下电上电与 15~40 s 断网。0（自动选频）
    // 与无法识别的扩展编码不强行归类，交由模组裁定。
    for (k, item) in args.iter().enumerate().skip(3) {
        let t = item.trim();
        if t.is_empty() {
            continue;
        }
        let n: u32 = t.parse().map_err(|_| {
            format!(
                "第 {} 个频段参数 {:?} 不是非负整数（手册编码：LTE=100+n、NR=\"50\"+n、UMTS=1..10、0=自动）",
                k + 1,
                t
            )
        })?;
        let kind: &str = if n == 0 {
            "auto"
        } else if (1..=10).contains(&n) {
            "umts"
        } else if (101..=171).contains(&n) {
            "lte"
        } else if crate::modem::band::nr_band_from_code(t).is_some() {
            "nr"
        } else {
            "other"
        };
        let allowed: &[&str] = match rat {
            1 => &["umts"],
            2 => &["lte"],
            4 => &["umts", "lte"],
            14 => &["nr"],
            16 => &["umts", "nr"],
            17 => &["lte", "nr"],
            _ => &["umts", "lte", "nr"], // 10 / 20：不限
        };
        if matches!(kind, "umts" | "lte" | "nr") && !allowed.contains(&kind) {
            let kind_cn = match kind {
                "umts" => "3G UMTS（1..10）",
                "lte" => "4G LTE（101..171）",
                _ => "5G NR（\"50\"+n）",
            };
            return Err(format!(
                "第 {} 个频段编码 {} 属于 {}，不在 <rat>={} 允许的制式组合内；\
                 请调整频段或改用对应的 <rat>",
                k + 1,
                n,
                kind_cn,
                rat
            ));
        }
    }
    Ok(())
}

/// 实机 `AT+EMMCHLCK=?` 只读实测的完整参数模型。
///
/// V2.10 手册未收录 `EMMCHLCK`，参数契约以实机 test 命令回显为准：
///
/// ```text
/// AT+EMMCHLCK=?  →  +EMMCHLCK: (0-1),(0,2,7),(0,1),(0-46589),(0-511)
/// AT+EMMCHLCK?   →  +EMMCHLCK: 0            （未锁定时仅回第 1 位）
/// ```
///
/// 即锁定为 **5 个位置参数** `1,<p2>,<p3>,<arfcn>,<pci>`：
/// - 第 1 位：1 = 锁定，0 = 解除（解除只写 `AT+EMMCHLCK=0`）；
/// - 第 2 位（p2）：枚举 0 / 2 / 7，对应 3GPP `<Act>` 制式编码（手册 §11.1.11 后 Defined
///   Values `<Act>`：`0` GSM、`2` UTRAN/UMTS、`7` E-UTRAN/LTE）。注意 `11`（NR connected
///   to 5GCN）不在枚举内，本命令不支持直接锁 NR 小区；实机 LTE 锁 `p2=7` 已验证生效。
/// - 第 3 位（p3）：枚举 0 / 1（默认 0，实机 `p3=0` 锁定/解锁已验证生效）。
/// - 第 4 位：频点（EARFCN/UARFCN），实测上限 **46589**（与 LTE EARFCN 量级一致，
///   覆盖不了 NR-ARFCN 如 627264）；
/// - 第 5 位：PCI，实测上限 **511**（与 LTE PCI 0~503 / UMTS PSC 0~511 量级一致）；
/// - 读回：`AT+EMMCHLCK?` 锁定时返回 6 个字段 `1,p2,p3,频点,PCI,状态位`（实机实测末尾多 `,0`）。
///
/// 旧前端硬编码 `1,11,0,<arfcn>,<pci>,3`（6 个参数，11 不在第 2 位枚举内、
/// 末尾多一个 3），与实机 `=?` 直接冲突，会被模组拒绝。
const EMMCHLCK_P2_VALUES: [u32; 3] = [0, 2, 7];
const EMMCHLCK_P3_VALUES: [u32; 2] = [0, 1];
const EMMCHLCK_ARFCN_MAX: u32 = 46589;
const EMMCHLCK_PCI_MAX: u32 = 511;

/// 校验 `AT+EMMCHLCK` 位置参数（在下发之前本地拦截非法输入）。
pub fn validate_emmchlock(args: &[String]) -> AtResult<()> {
    if args.is_empty() {
        return Err(format!(
            "缺少 AT+EMMCHLCK 参数：锁定格式为 1,<0|2|7>,<0|1>,<频点0-{}>,<PCI 0-{}>，解除为 0",
            EMMCHLCK_ARFCN_MAX, EMMCHLCK_PCI_MAX
        ));
    }
    // 陷阱：trim() 与 parse::<u32>() 都会吞掉尾随 CR/LF，必须先于它们在原始
    // 参数上拒绝一切 CR/LF（AT 口以 CR 换行，参数内出现即截断注入新命令）。
    for (k, item) in args.iter().enumerate() {
        if item.bytes().any(|b| b == b'\r' || b == b'\n') {
            return Err(format!(
                "第 {} 个参数含 CRLF（{:?}），可在 AT 口上注入额外指令，已拒绝",
                k + 1,
                item
            ));
        }
    }
    if !matches!(args[0].trim(), "1" | "0") {
        return Err(format!(
            "AT+EMMCHLCK 第一个参数只能是 1（锁定）或 0（取消），当前为 {:?}",
            args[0].trim()
        ));
    }
    if args[0].trim() == "0" {
        if args.len() != 1 {
            return Err(format!(
                "解除小区锁定只需单个参数 0（AT+EMMCHLCK=0），当前传了 {} 个参数",
                args.len()
            ));
        }
        return Ok(());
    }

    // args[0] == "1"：按实机 =? 的 5 组范围，必须恰好 5 个参数且无空位
    if args.len() != 5 {
        let extra = if args.len() == 6 {
            "；检测到旧版 6 参数模板 1,11,0,<arfcn>,<pci>,3，与实机 AT+EMMCHLCK=? 的 5 参数定义不符"
        } else {
            ""
        };
        return Err(format!(
            "锁定小区需 5 个位置参数（实机 AT+EMMCHLCK=?：(0-1),(0,2,7),(0,1),(0-46589),(0-511)），\
             LTE 形如 1,7,0,1800,294，当前为 {} 个{}",
            args.len(),
            extra
        ));
    }
    let num = |i: usize| -> AtResult<u32> {
        let t = args[i].trim();
        if t.is_empty() {
            return Err(format!(
                "第 {} 个参数不能为空位（EMMCHLCK 无空位占位定义）",
                i + 1
            ));
        }
        t.parse::<u32>().map_err(|_| {
            format!(
                "第 {} 个参数 {:?} 不是非负整数（AT+EMMCHLCK 参数会原样拼进 AT 口）",
                i + 1,
                t
            )
        })
    };
    let p2 = num(1)?;
    if !EMMCHLCK_P2_VALUES.contains(&p2) {
        return Err(format!(
            "第 2 个参数 {} 不在实机 AT+EMMCHLCK=? 枚举 {:?} 内",
            p2, EMMCHLCK_P2_VALUES
        ));
    }
    let p3 = num(2)?;
    if !EMMCHLCK_P3_VALUES.contains(&p3) {
        return Err(format!(
            "第 3 个参数 {} 不在实机 AT+EMMCHLCK=? 枚举 {:?} 内",
            p3, EMMCHLCK_P3_VALUES
        ));
    }
    let arfcn = num(3)?;
    if arfcn > EMMCHLCK_ARFCN_MAX {
        return Err(format!(
            "频点 {} 超出实机 AT+EMMCHLCK=? 上限 {}（该命令主要面向低编号频点，NR-ARFCN 请改用 AT+GTACT 锁频段）",
            arfcn, EMMCHLCK_ARFCN_MAX
        ));
    }
    let pci = num(4)?;
    if pci > EMMCHLCK_PCI_MAX {
        return Err(format!(
            "PCI {} 超出实机 AT+EMMCHLCK=? 上限 {}（NR PCI 范围 0-1007 中有部分不被此命令接受）",
            pci, EMMCHLCK_PCI_MAX
        ));
    }
    Ok(())
}

/// 锁小区 / PCI（`AT+EMMCHLCK=1,<p2>,<p3>,<arfcn>,<pci>`，取消为 `=0`）。
///
/// 参数契约见 [`validate_emmchlock`]。实机在线直发已验证：`1,7,0,1800,294` 回 `OK`，
/// 随后 `AT+EMMCHLCK?` 回 `+EMMCHLCK:1,7,0,1800,294,0`（5 个配置参数 + 1 个状态位），
/// 解锁 `=0` 后回读 `+EMMCHLCK: 0`。与 `lock_band` 一样在单个 AT Job 内原子完成
/// 下发与回读核对，不再包 CFUN=0/1（避免下电期间被拨号自恢复或其它轮询插单）。
pub fn lock_cell(at: &AtHandle, cfg: &Config, args: &[String]) -> AtResult<Vec<(String, String)>> {
    validate_emmchlock(args)?;
    let want: Vec<String> = args.iter().map(|s| s.trim().to_string()).collect();
    let cmd = at_cmd::set_emmchclk(&want.join(","));

    at.run(AtPriority::High, cfg, move |p, _| {
        let set_resp = p
            .command(&cmd)
            .map_err(|e| format!("指令 {} 下发失败：{}", cmd, e))?;
        let set_resp = ensure_ok(&cmd, set_resp)?;

        let mut last_read = String::new();
        let mut last_err: Option<String> = None;
        for attempt in 0..6 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(700));
            }
            match p.command(at_cmd::EMMCHLCK_READ) {
                Ok(r) if !crate::at::has_error(&r) => {
                    last_read = r.clone();
                    if emmchlock_readback_matches(&r, &want) {
                        return Ok(vec![
                            (cmd.clone(), set_resp),
                            (at_cmd::EMMCHLCK_READ.to_string(), r),
                        ]);
                    }
                    last_err = None;
                }
                Ok(r) => last_read = r,
                Err(e) => last_err = Some(e),
            }
        }

        let detail = if let Some(e) = last_err.filter(|_| last_read.trim().is_empty()) {
            format!("回读 {} 异常：{}", at_cmd::EMMCHLCK_READ, e)
        } else if last_read.trim().is_empty() {
            "回读为空".to_string()
        } else {
            format!(
                "当前回读 {} 为 {}",
                at_cmd::EMMCHLCK_READ,
                last_read.replace(['\r', '\n'], " ")
            )
        };
        Err(format!(
            "{} 已返回 OK，但回读核对未确认生效（{}）",
            cmd, detail
        ))
    })
}

/// 核对 `+EMMCHLCK:` 回显：解锁要求第 1 位为 `0`；锁定要求前 5 位与下发参数逐项一致
/// （实机回显在第 6 位多带一个状态位 `0`，不参与前 5 位比对）。
fn emmchlock_readback_matches(resp: &str, want: &[String]) -> bool {
    let body = resp
        .lines()
        .map(str::trim)
        .find_map(|l| l.strip_prefix("+EMMCHLCK:").map(str::trim))
        .unwrap_or("");
    if body.is_empty() {
        return false;
    }
    let parts: Vec<&str> = body.split(',').map(str::trim).collect();
    if want.first().map(String::as_str) == Some("0") {
        return parts.first().copied() == Some("0");
    }
    if want.len() != 5 || parts.len() < 5 {
        return false;
    }
    parts[..5].iter().zip(want.iter()).all(|(a, b)| *a == b)
}

/// 写命令并要求模组明确回 `OK` 且不含 `ERROR`。
fn run_checked(at: &AtHandle, cfg: &Config, cmd: &str) -> AtResult<String> {
    let c = cmd.to_string();
    let resp = run_as(at, AtPriority::High, cfg, &c)?;
    ensure_ok(&c, resp)
}

/// 严格成功判据：底层 `AtPort::command()` 在超时无应答时也返回 `Ok("")`（或半截文本），
/// 仅判断 `has_error` 会把空回显当成成功。写操作必须见到独立一行结果码 `OK`。
fn ensure_ok(cmd: &str, resp: String) -> AtResult<String> {
    if crate::at::has_error(&resp) {
        return Err(format!(
            "{} 被模组拒绝：{}",
            cmd,
            resp.replace(['\r', '\n'], " ")
        ));
    }
    if resp.lines().any(|l| l.trim() == "OK") {
        return Ok(resp);
    }
    let shown = if resp.trim().is_empty() {
        "(空回显 / 应答超时)".to_string()
    } else {
        resp.replace(['\r', '\n'], " ")
    };
    Err(format!("{} 未收到 OK 回执，未确认生效：{}", cmd, shown))
}

/// 查询当前锁定状态（同时带 `AT+GTACT=?` 支持频段全集，供频段矩阵展示未锁频段）。
pub fn lock_status(at: &AtHandle, cfg: &Config) -> Vec<(String, String)> {
    run_list(
        at,
        cfg,
        &[
            at_cmd::GTACT_READ,
            at_cmd::EMMCHLCK_READ,
            at_cmd::GTACT_TEST,
        ],
    )
}

/// 邻区 / 服务小区信息。
pub fn cell_info(at: &AtHandle, cfg: &Config) -> Vec<(String, String)> {
    run_list(at, cfg, &[at_cmd::GTCCINFO_READ, at_cmd::GTCAINFO_READ])
}

/// 制式名 / 编码 → `+EPRATL` 的 `<rat>` 编码。
///
/// 2 = UMTS，4 = LTE，128 = NR。同时接受已是编码的数字字符串。
/// **这里的编码与 `+GTACT` 的 `<rat>` 不同**：`+GTACT` 用 1/2/4/10/14…，
/// `+EPRATL` 只用 2/4/128。
fn rat_code(item: &str) -> Option<&'static str> {
    match item.trim().to_ascii_uppercase().as_str() {
        "UMTS" | "WCDMA" | "3G" | "2" => Some("2"),
        "LTE" | "4G" | "4" => Some("4"),
        "NR" | "5G" | "128" => Some("128"),
        _ => None,
    }
}

/// 读取当前制式优先顺序（`AT+EPRATL?`）。
///
/// 手册 11.1.13 只描述了写形式，未列出读形式；但 2026-09-22 实机实测
/// （FM350-GL）`AT+EPRATL?` 可正常返回 `+EPRATL:<num>,<rat…>` —— 本次回读
/// `+EPRATL:2,128,4`，即「2 个优先制式，NR(128) 优先于 LTE(4)」。
///
/// 与 `lock_status()` 的分工：`AT+GTACT?` 返回的是**当前选定制式与频段锁定**，
/// 语义是「锁网锁频配置」，不是优先顺序列表，不能代替本函数。
pub fn rat_order(at: &AtHandle, cfg: &Config) -> AtResult<String> {
    run(at, cfg, at_cmd::EPRATL_READ)
}

/// 设置制式优先顺序（`AT+EPRATL`）。
///
/// 历史修正：本函数原使用 `AT+QNWPREFCFG`（高通 / Quectel 平台专有），
/// FM350-GL（联发科 T700）不支持，属跨平台误植。
/// 手册 §11.1.13 的 `<RAT num>` 还定义了 **0 = No prefer**（清除优先级），
/// 旧实现无法表达这一档（空列表直接被拒），于是用户一旦设了优先级
/// 就只能再设一组、没法恢复默认。现支持传 `0` / `none` / `off` / `clear` 显式清除。
pub fn set_rat_order(at: &AtHandle, cfg: &Config, order: &[String]) -> AtResult<String> {
    // 清除优先级：AT+EPRATL=0（字面量统一走 at_cmd::set_eprartl，保持唯一出处）
    let only = order
        .first()
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if order.len() == 1 && matches!(only.as_str(), "0" | "none" | "off" | "clear" | "auto") {
        return run_checked(at, cfg, &at_cmd::set_eprartl(&[]));
    }

    let mut codes: Vec<&'static str> = Vec::new();
    for item in order {
        // 同时兼容 `["4","2"]` 与 `["4,2"]` / `["LTE,UMTS"]`（RPC/CLI 字符串直传）。
        for tok in item.split(',') {
            if let Some(code) = rat_code(tok) {
                if !codes.contains(&code) {
                    codes.push(code);
                }
            }
        }
    }
    if codes.is_empty() {
        return Err("缺少有效制式：可填 UMTS / LTE / NR（或编码 2 / 4 / 128）".to_string());
    }
    if codes.len() > 4 {
        return Err("优先制式最多 4 个".to_string());
    }
    run_checked(at, cfg, &at_cmd::set_eprartl(&codes))
}

/// 切换 SIM 卡槽。
///
/// FM350 只有 0 / 1 两个卡槽；非法值直接拒绝，避免把 `AT+GTDUALSIM=7`
/// 这类无意义指令发给模组（部分固件会回 OK 但状态不变，用户误以为成功）。
pub fn set_sim_slot(at: &AtHandle, cfg: &Config, slot: u32) -> AtResult<String> {
    if slot > 1 {
        return Err(format!("SIM 卡槽只能是 0 或 1，当前为 {}", slot));
    }
    let resp = run_as(at, AtPriority::High, cfg, &at_cmd::set_sim_slot(slot))?;
    ensure_ok(&at_cmd::set_sim_slot(slot), resp)
}

/// 在线/飞行模式。允许 0（最低功能）、1（在线）、4（飞行模式）。
pub fn set_cfun(at: &AtHandle, cfg: &Config, mode: u32) -> AtResult<String> {
    if !matches!(mode, 0 | 1 | 4) {
        return Err(format!("CFUN 模式只能是 0、1 或 4，当前为 {}", mode));
    }
    let cmd = at_cmd::set_cfun(mode);
    let resp = run_as(at, AtPriority::High, cfg, &cmd)?;
    ensure_ok(&cmd, resp)
}

/// 设置 USB 模式。
///
/// 手册 §13.1.1 对本机型只定义了两档：
///   * `40` = RNDIS+AT+AP(GNSS)+META+DEBUG+NPT+ADB
///   * `41` = 在 40 基础上额外开 AP(LOG)+AP(META)（**出厂默认值**）
///
/// 旧实现只卡了 `1..=255`，于是 `AT+GTUSBMODE=7` 这类手册未定义的值也能下去。
/// 本命令的副作用是 **USB 重新枚举**（AT 口与数据网卡都会短暂消失，
/// 前端提示等待 20–30 秒），把一个非法值发下去的代价是一次无谓的断网，
/// 因此改成严格白名单。前端 settings.js 本来就只给 40/41 两个选项，
/// 此处是把同一道约束补到 CLI 与 HTTP 接口上。
pub fn set_usb_mode(at: &AtHandle, cfg: &Config, mode: u32) -> AtResult<String> {
    if !matches!(mode, 40 | 41) {
        return Err(format!(
            "USB 模式只能是 40（标准：RNDIS+AT+GNSS+META+DEBUG+NPT+ADB）或 \
             41（诊断：额外开 AP(LOG)+AP(META)，手册 §13.1.1），当前为 {}",
            mode
        ));
    }
    let cmd = at_cmd::set_usb_mode(mode);
    let resp = run_as(at, AtPriority::High, cfg, &cmd)?;
    ensure_ok(&cmd, resp)
}

/// 重启模组。
pub fn reboot(at: &AtHandle, cfg: &Config) -> AtResult<String> {
    run_as(at, AtPriority::High, cfg, at_cmd::REBOOT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rat_code_accepts_names_and_codes() {
        assert_eq!(rat_code("NR"), Some("128"));
        assert_eq!(rat_code("5G"), Some("128"));
        assert_eq!(rat_code("LTE"), Some("4"));
        assert_eq!(rat_code("4G"), Some("4"));
        assert_eq!(rat_code("WCDMA"), Some("2"));
        assert_eq!(rat_code("UMTS"), Some("2"));
        assert_eq!(rat_code("128"), Some("128"));
        assert_eq!(rat_code("gsm"), None);
        assert_eq!(rat_code(""), None);
    }

    /// +EPRATL 与 +GTACT 的 rat 编码不是同一套，不能互相套用。
    #[test]
    fn epratl_encoding_differs_from_gtact() {
        assert_eq!(at_cmd::set_eprartl(&["128", "4"]), "AT+EPRATL=2,128,4");
        // GTACT 的自动是 10，20 是三模全开
        assert_eq!(at_cmd::set_gtact("10"), "AT+GTACT=10");
    }

    /// 非法参数必须在触碰 AT 口之前就被拒绝（AtHandle 未打开任何端口）。
    #[test]
    fn invalid_hardware_args_are_rejected_locally() {
        let at = AtHandle::new();
        let cfg = Config::default();
        assert!(set_sim_slot(&at, &cfg, 2).is_err());
        assert!(set_cfun(&at, &cfg, 9).is_err());
        assert!(set_usb_mode(&at, &cfg, 0).is_err());
        assert!(set_usb_mode(&at, &cfg, 256).is_err());
        assert!(set_usb_mode(&at, &cfg, 4000).is_err());
    }

    /// 手册 §13.1.1 对本机型只定义了 40 / 41 两档。
    /// 旧实现放行 1..=255，会把未定义值发下去并白白触发一次 USB 重枚举。
    #[test]
    fn usb_mode_is_whitelisted_to_the_documented_values() {
        let at = AtHandle::new();
        let cfg = Config::default();
        for bad in [1u32, 7, 39, 42, 255] {
            let e = set_usb_mode(&at, &cfg, bad).unwrap_err();
            assert!(e.contains("40"), "mode={} 的错误未说明合法值：{}", bad, e);
        }
    }

    /// 手册 §11.1.14：`AT+GTACT` 是位置参数，频段必须从第 4 位开始，
    /// 且三模下的 PreferredAct 组合必须在 RAT Combination Table 内。
    #[test]
    fn gtact_positional_args_are_validated() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();

        // 合法：lock.rs 文档里的例子、以及前端 BAND_PRESETS 修正后的形式
        assert!(validate_gtact(&s(&["20"])).is_ok());
        assert!(validate_gtact(&s(&["20", "6", "3", "5078"])).is_ok());
        assert!(validate_gtact(&s(&["20", "6", "3", "5041", "5078", "5079"])).is_ok());
        assert!(validate_gtact(&s(&["20", "3", "6", "101", "103", "105", "108"])).is_ok());
        assert!(validate_gtact(&s(&["20", "", "", "5041"])).is_ok()); // 空位占位
        assert!(validate_gtact(&s(&["10"])).is_ok()); // 10 = Automatic
        assert!(validate_gtact(&s(&["17", "6"])).is_ok()); // 双模只第 2 位有效

        // 非法：旧版 BAND_PRESETS 的形状 —— 频段被当成了 PreferredAct
        let e = validate_gtact(&s(&["20", "5041", "5078", "5079"])).unwrap_err();
        assert!(e.contains("PreferredAct1"), "{}", e);
        // 手册 Note 3：三模下 (2,2) 不在 RAT Combination Table 内
        assert!(validate_gtact(&s(&["20", "2", "2"])).is_err());
        // (未指定, 3) 同样不在表内：表里只有 (2/3/6, 未指定) 与成对的六种组合
        assert!(validate_gtact(&s(&["20", "", "3", "5041"])).is_err());
        // <rat> 枚举外的值
        assert!(validate_gtact(&s(&["3"])).is_err());
        assert!(validate_gtact(&s(&["21"])).is_err());
        // PreferredAct 只允许 2/3/6
        assert!(validate_gtact(&s(&["20", "1", "3"])).is_err());
        assert!(validate_gtact(&s(&["20", "4", ""])).is_err());
        // 频段参数必须是非负整数
        assert!(validate_gtact(&s(&["20", "6", "3", "n78"])).is_err());
        // CRLF 是 AT 换行符：参数内出现即注入，必须在拼接前拒绝
        //（trim/parse 都会吞掉尾随 CR，故在原始参数上校验）
        assert!(validate_gtact(&s(&["20", "6", "3", "5078\r"])).is_err());
        assert!(validate_gtact(&s(&["20", "6", "\r3"])).is_err());
    }

    /// 手册 §11.1.14：<PreferredAct> 「Selected parameter must be a part of
    /// <Act>」—— 优先制式不能选在所选 <rat> 的组合之外，否则白付一次
    /// CFUN 下电上电才被模组拒绝。
    #[test]
    fn gtact_pref_must_be_part_of_act() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        // WCDMA 优先不在 NR/LTE 双模组合内
        assert!(validate_gtact(&s(&["17", "2"])).is_err());
        // NR 优先不在 LTE 单模组合内
        assert!(validate_gtact(&s(&["2", "6"])).is_err());
        // UMTS 优先不在 LTE 单模组合内
        assert!(validate_gtact(&s(&["2", "2"])).is_err());
        // 合法：各自组合内
        assert!(validate_gtact(&s(&["16", "2"])).is_ok());
        assert!(validate_gtact(&s(&["16", "6"])).is_ok());
        assert!(validate_gtact(&s(&["17", "3"])).is_ok());
        assert!(validate_gtact(&s(&["17", "6"])).is_ok());
        assert!(validate_gtact(&s(&["4", "2"])).is_ok());
        assert!(validate_gtact(&s(&["4", "3"])).is_ok());
        assert!(validate_gtact(&s(&["1", "2"])).is_ok());
        assert!(validate_gtact(&s(&["14", "6"])).is_ok());
        // 自动模式（10）手册语义未明，不收紧 PreferredAct 归属（值仍限 2/3/6）
        assert!(validate_gtact(&s(&["10", "6"])).is_ok());
    }

    /// AT+EMMCHLCK 参数原样拼进 AT 口：必须挡掉非数字（含 CRLF 注入）。
    #[test]
    fn lock_cell_rejects_non_numeric_args() {
        let at = AtHandle::new();
        let cfg = Config::default();
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let e = lock_cell(&at, &cfg, &s(&["1", "0", "0", "1800\r", "280"])).unwrap_err();
        assert!(e.contains("CRLF"), "{}", e);
        let e = lock_cell(&at, &cfg, &s(&["1", "0", "0", "1800\nAT+CFUN=0", "280"])).unwrap_err();
        assert!(e.contains("CRLF"), "{}", e);
        let e = lock_cell(&at, &cfg, &s(&["2", "11"])).unwrap_err();
        assert!(e.contains("1（锁定）或 0"), "{}", e);
        let e = lock_cell(&at, &cfg, &s(&["1", "0", "0", "n78", "280"])).unwrap_err();
        assert!(e.contains("非负整数"), "{}", e);
        // 取消路径 `0` 应通过参数校验（其后错误来自 AT 端口/下发层，而非参数校验）
        let e = lock_cell(&at, &cfg, &s(&["0"])).unwrap_err();
        assert!(!e.contains("第一个参数"), "{}", e);
        assert!(e.contains("失败"), "{}", e);
    }

    /// 实机 `AT+EMMCHLCK=?` = (0-1),(0,2,7),(0,1),(0-46589),(0-511)：5 参数契约。
    #[test]
    fn emmchlock_matches_device_test_ranges() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(validate_emmchlock(&s(&["0"])).is_ok());
        assert!(validate_emmchlock(&s(&["1", "0", "0", "1800", "280"])).is_ok());
        assert!(validate_emmchlock(&s(&["1", "2", "1", "46589", "511"])).is_ok());
        assert!(validate_emmchlock(&s(&["1", "7", "0", "0", "0"])).is_ok());

        // 旧版 6 参数模板必须被拒绝，且错误中明确指出 5 参数模型
        let e = validate_emmchlock(&s(&["1", "11", "0", "627264", "280", "3"])).unwrap_err();
        assert!(e.contains("5 个位置参数"), "{}", e);
        assert!(validate_emmchlock(&s(&["1", "11", "0", "1800", "280"])).is_err()); // p2=11 超枚举
        assert!(validate_emmchlock(&s(&["1", "0", "2", "1800", "280"])).is_err()); // p3 只允许 0/1
        assert!(validate_emmchlock(&s(&["1", "0", "0", "627264", "280"])).is_err()); // NR-ARFCN 超上限
        assert!(validate_emmchlock(&s(&["1", "0", "0", "1800", "512"])).is_err()); // PCI 超上限
        assert!(validate_emmchlock(&s(&["1", "0", "", "1800", "280"])).is_err()); // 不允许空位
        assert!(validate_emmchlock(&s(&["0", "0"])).is_err()); // 解锁只带单个 0
    }

    /// GTACT 频段编码必须与 <rat> 制式组合一致，避免白付一次 CFUN 下电上电。
    #[test]
    fn gtact_band_kind_must_match_rat() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(validate_gtact(&s(&["2", "", "", "101", "103"])).is_ok());
        assert!(validate_gtact(&s(&["2", "", "", "5078"])).is_err()); // LTE 制式下发 NR n78
        assert!(validate_gtact(&s(&["14", "", "", "101"])).is_err()); // NR 制式下发 LTE B1
        assert!(validate_gtact(&s(&["14", "", "", "5078"])).is_ok());
        assert!(validate_gtact(&s(&["4", "", "", "5041"])).is_err()); // LTE/UMTS 下 NR n41
        assert!(validate_gtact(&s(&["1", "", "", "3"])).is_ok()); // UMTS band 3
        assert!(validate_gtact(&s(&["17", "", "", "101", "5078"])).is_ok()); // NR/LTE 双模
        assert!(validate_gtact(&s(&["20", "6", "3", "101", "5078", "5"])).is_ok());
        // 三模混合
    }

    /// 超时/空回显不得被判为成功（底层 AtPort::command 超时返回 Ok("")）。
    #[test]
    fn ensure_ok_rejects_empty_and_partial_responses() {
        assert!(ensure_ok("AT+GTACT=2", "".to_string()).is_err());
        assert!(ensure_ok("AT+GTACT=2", "   \r\n ".to_string()).is_err());
        assert!(ensure_ok("AT+GTACT=2", "+CIREPI:0".to_string()).is_err());
        assert!(ensure_ok("AT+GTACT=2", "ERROR".to_string()).is_err());
        assert!(ensure_ok("AT+GTACT=2", "+CME ERROR: 3".to_string()).is_err());
        assert!(ensure_ok("AT+GTACT=2", "+CIREPI:0\r\nOK\r\n".to_string()).is_ok());
        assert!(ensure_ok("AT+GTACT=2", "OK".to_string()).is_ok());
        assert!(ensure_ok("AT+GTACT=2", "OK2".to_string()).is_err()); // 必须整行等于 OK
    }

    /// GTACT 回读核对：rat 匹配（10→20 Note 6），且下发涉及的频段桶严格收敛到目标集合。
    #[test]
    fn gtact_readback_verifies_mode_and_bands() {
        let full = "+GTACT: 20,6,3,1,2,101,103,5078\nOK";
        // LTE 桶指定 [103]，但回读还有 101 → 未真正收敛，判失败（旧版误判成功）
        assert!(!gtact_readback_matches(full, 20, &[103]));
        assert!(gtact_readback_matches(full, 20, &[101, 103]));
        // 只指定 NR 桶 [5078]：NR 桶恰好为 {5078}，UMTS/LTE 桶未指定（Note 5）不约束
        assert!(gtact_readback_matches(full, 20, &[5078]));
        // 多指定一个未生效的 LTE B5
        assert!(!gtact_readback_matches(full, 20, &[105, 101, 103]));
        assert!(!gtact_readback_matches(full, 2, &[])); // rat 不符
                                                        // 实机形态：单模 rat=14 回读只列 NR 桶 `14,6,,501,5078`
        assert!(gtact_readback_matches(
            "+GTACT: 14,6,,501,5078\nOK",
            14,
            &[501, 5078]
        ));
        assert!(!gtact_readback_matches(
            "+GTACT: 14,6,,501,5041,5078\nOK",
            14,
            &[501, 5078]
        )); // 多出了 n41
        assert!(gtact_readback_matches(
            "+GTACT:2,,3,101,102\nOK",
            2,
            &[101, 102]
        ));
        assert!(gtact_readback_matches("+GTACT: 20,6,3,101\nOK", 10, &[])); // Note 6
        assert!(!gtact_readback_matches("OK", 20, &[]));
    }

    /// EMMCHLCK 实机回显（锁定 6 字段 / 解锁单字段 0）核对。
    #[test]
    fn emmchlock_readback_verifies_params() {
        let want = ["1", "7", "0", "1800", "294"]
            .iter()
            .map(|s| s.to_string())
            .collect::<Vec<_>>();
        assert!(emmchlock_readback_matches(
            "+EMMCHLCK:1,7,0,1800,294,0\nOK",
            &want
        ));
        assert!(emmchlock_readback_matches(
            "+EMMCHLCK:1,7,0,1800,294\nOK",
            &want
        )); // 兼容无第 6 位
        assert!(!emmchlock_readback_matches("+EMMCHLCK: 0\nOK", &want)); // 未锁上
        assert!(!emmchlock_readback_matches(
            "+EMMCHLCK:1,7,0,1801,294,0",
            &want
        )); // 频点不对
        assert!(!emmchlock_readback_matches(
            "+EMMCHLCK:1,0,0,1800,294,0",
            &want
        )); // p2 不对
        let off = vec!["0".to_string()];
        assert!(emmchlock_readback_matches("+EMMCHLCK: 0\nOK", &off));
        assert!(!emmchlock_readback_matches("+EMMCHLCK:1,0,0,0,0", &off));
    }

    /// 手册 §11.1.13 的 `<RAT num>` = 0 表示 No prefer，应能下发清除命令。
    #[test]
    fn rat_order_can_clear_preference() {
        let at = AtHandle::new();
        let cfg = Config::default();
        // 未开端口，故这里只验证「没在参数校验阶段就被拒」：
        // 错误应来自 AT 通道而不是参数校验。
        for token in ["0", "none", "clear"] {
            let e = set_rat_order(&at, &cfg, &[token.to_string()]).unwrap_err();
            assert!(
                !e.contains("缺少有效制式"),
                "{} 被误当成非法制式：{}",
                token,
                e
            );
        }
    }
}
