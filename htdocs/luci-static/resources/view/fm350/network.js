'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require fm350.icons as FmIcons';
'require fm350.api as api';

/*
 * luci-app-fm350 —— 蜂窝网络管理（邻区扫描 / 锁频段 / 锁小区 / 制式 / 态势诊断）
 *
 * 设计前提（均以实机 FM350-GL 实测为准，不做臆测）：
 *
 * 1. 后端 cell / lock 接口返回的是「AT 指令 + 原始响应文本」的二元组，
 *    不是结构化 JSON。因此本页自行解析 AT 响应。
 *
 *    字段语义用「背靠背采样」确定：同一时刻先取 CESQ、紧接着取小区信息，
 *    两套独立来源应当互相印证。实机结果：
 *      +CESQ: 99,99,255,255,255,255,65,70,77
 *        → 信噪比 15.0 dB、信号强度 -87 dBm、信号质量 -11.0 dB
 *      服务小区行 1,9,460,0,149002,C2840C002,504990,128,,,16,69,69,64
 *        → 倒数第 4 位 16（单位 dB，不是索引）   对上 15.0 dB
 *        → 倒数第 3 位 69 → 信号强度 -88 dBm     对上 -87 dBm
 *        → 倒数第 1 位 64 → 信号质量 -11.5 dB    对上 -11.0 dB
 *    三者误差均不超过 1 dB，属模组的整数量化噪声，映射成立。
 *
  * 2. 倒数第 2 位与倒数第 3 位在实机全部 8 行小区上恒等（69/69、126/126等），
 *    是同一个量的重复上报，非信噪比。这一点可由手册印证：§11.1.15 把 NR 的
 *    <rxlev> 直接定义成 SS-RSRP 阶梯，与 <ss_rsrp> 同表，故两者必然相等。
 *    信噪比取服务小区行的 <ss_sinr>/<rssnr_value> 位；LTE/UMTS 邻区该位
 *    分别是 <bandwidth> / <ecno>，语义完全不同，不取。**NR 邻区第 8 位是
 *    手册 §11.1.15 明列的 <ss_sinr>，按手册解析照取**（实机行为与服务小区
 *    行一致：dB 原值而非阶梯索引，见文件头设计前提 2 的判定）。
 *
 *    注意：手册把这一位定义为 0.5 dB 阶梯索引（-100 → ≤ -50 dB，100 → > 50 dB），
 *    但实机上报的是 dB 原值。用上面那组背靠背采样判定：索引 10 = 16，
 *    按 dB 原值读得 16.0 dB（与 CESQ 的 15.0 dB 相差 1 dB，和另两个字段的
 *    量化误差同级）；按手册阶梯读得 -15.5 dB（相差 30.5 dB）或 8.0 dB（相差 7 dB）。
 *    故此处采信实机、按 dB 原值处理，属**手册与固件的已知分歧**。
 *
 * 3. 索引 255 一律是「未测量」哨兵；99 为 rxlev/ber 的「未测量」。
 *    注意 126 / 127 **不是**哨兵：手册明确 126 = ≥ -31 dBm（ss_rsrp）、
 *    126 = [19.5,20) dB（ss_rsrq）、127 = ≥ 40 dB（ss_sinr），都是有效强信号档，
 *    误判成未测量会把最好的信号显示成空白。
 *
 * 4. 载波聚合 AT+GTCAINFO? 在本模组上只回 OK，无数据 —— 面板如实标注「不可用」。
 *    （手册 §11.1.16 其实完整定义了 PCC/SCC1/SCC2 的字段结构，一旦固件开始上报，
 *    后端 signal.rs 应按该结构解析，而不是原样透出行文本。）
 *
 * 5. 制式选择经由 AT+GTACT 的 <rat> 控制。**制式优先级模组是支持的**：
 *    一是 AT+GTACT 的 <PreferredAct1>/<PreferredAct2> 两个位置参数
 *    （手册 §11.1.14 的 RAT Combination Table，合法值仅 2/3/6）；
 *    二是 AT+EPRATL=<RATnum>,<rat…>（手册 §11.1.13，编码 2/4/128），
 *    后端 modem::lock::set_rat_order 已实现，`fm350d rat` 可读写。
 */

/* ================================================================
 * 一、基础工具与算法
 * ================================================================ */

function parseSvg(svgStr) {
	var div = document.createElement('div');
	div.innerHTML = svgStr.trim();
	var svg = div.firstElementChild;
	if (svg) {
		svg.setAttribute('aria-hidden', 'true');
		svg.setAttribute('focusable', 'false');
	}
	return svg;
}

/* 数值格式化：无效值统一显示为占位，避免输出 NaN / Infinity */
function fmtNum(v, digits, unit) {
	if (v == null || !isFinite(v)) return '—';
	var s = Number(v).toFixed(digits == null ? 0 : digits);
	return unit ? (s + ' ' + unit) : s;
}

/* 3GPP 阶梯索引 → 物理量。
 *
 * 手册的阶梯定义统一为：索引 0 表示「低于 base」，索引 n≥1 对应
 * [base+(n-1)*step, base+n*step)，取**区间下界**（保守估计，与后端
 * signal.rs 的 idx_lower 一致）。索引 0 因此是合法读数，不是「未测量」；
 * 真正的哨兵只有 255（部分字段额外有 99），由调用方先行滤除。 */
function idxToLinear(idx, base, step, maxIdx) {
	if (idx == null) return null;
	var n = parseInt(idx, 10);
	if (!isFinite(n) || n < 0) return null;
	if (n === 255) return null;
	if (maxIdx != null && n > maxIdx) return null;
	return n <= 0 ? base - step : base + (n - 1) * step;
}

/* 信号强度：按制式选表（手册 §11.1.2 / §11.1.15）
 *   LTE ：<rsrp>     索引 1 → -140 dBm，步长 1 dB，97 为最高有效档
 *   NR  ：<ss_rsrp>  索引 1 → -156 dBm，步长 1 dB，126 为最高有效档
 *   WCDMA：<rscp>    索引 1 → -120 dBm，步长 1 dB，96 为最高有效档 */
function rsrpFromIdx(idx, rat) {
	if (rat === 4) return idxToLinear(idx, -140, 1, 97);
	if (rat === 2) return idxToLinear(idx, -120, 1, 96);
	return idxToLinear(idx, -156, 1, 126);
}

/* 信号质量：按制式选表
 *   LTE ：<rsrq>      索引 1 → -19.5 dB，步长 0.5 dB，34 为最高有效档
 *   NR  ：<ss_rsrq>   索引 1 → -43 dB，  步长 0.5 dB，126 为最高有效档
 *   WCDMA：<Ec/Io_lev> 索引 1 → -24 dB， 步长 0.5 dB，49 为最高有效档 */
function rsrqFromIdx(idx, rat) {
	if (rat === 4) return idxToLinear(idx, -19.5, 0.5, 34);
	if (rat === 2) return idxToLinear(idx, -24, 0.5, 49);
	return idxToLinear(idx, -43, 0.5, 126);
}

/* 信噪比：见文件头设计前提 2。
 *
 * 实机在服务小区行上报的是 **dB 原值**，而不是手册定义的 0.5 dB 阶梯索引，
 * 故此处不做阶梯换算。255 为手册明写的无效值；超出物理可信区间（SINR
 * 不可能低于 -100 dB 或高于 100 dB）一律当作未测量，不拿垃圾值入图。 */
function sinrFromRaw(v) {
	if (v == null || v === '') return null;
	var n = parseInt(v, 10);
	if (!isFinite(n) || n === 255) return null;
	if (n < -100 || n > 100) return null;
	return n;
}

/* ================================================================
 * 二、制式与频段映射
 * ================================================================ */

/* <rat> 取值以手册 §11.1.15 的 Defined Values 为权威：
 *   0 = Invalid network（**不是 2G GSM**）、2 = WCDMA、4 = LTE、9 = NR-RAN。
 * 手册未定义 3 / 5，FM350-GL 也不支持 TD-SCDMA / CDMA，故不再自行编造
 * 制式名。与后端 signal.rs::cell_rat_text 保持一致。 */
var RAT_NAME = {
	0: '无网络', 2: '3G WCDMA', 4: '4G LTE', 9: '5G NR'
};

/* AT+GTACT 的 <rat>，手册 §11.1.14 Defined Values 共 8 个合法值。
 *
 * **10 才是 Automatic，20 是「NR/WCDMA/LTE 三模全开」**。两者极易混淆，
 * 因为手册 Note 6 明写：下发 10 之后查询会回显 20 —— 所以读到 20 时
 * 无法区分用户当初设的是 10 还是 20，界面必须把这个不确定性说出来，
 * 不能把 20 标成「自动」。 */
var GTACT_MODE = {
	1:  { label: '仅 3G（UMTS）', desc: '仅驻留 UMTS，无 3G 覆盖时脱网' },
	2:  { label: '仅 4G（LTE）', desc: '仅驻留 4G 网络，5G 不可用' },
	4:  { label: '4G + 3G', desc: 'LTE/UMTS 双模，5G 不可用' },
	10: { label: '自动（Automatic）', desc: '手册定义的自动模式；注意设置后查询会回显为 20（手册 Note 6）' },
	14: { label: '仅 5G（NR）', desc: '仅驻留 5G 网络，无 5G 覆盖时脱网' },
	16: { label: '5G + 3G', desc: 'NR-RAN/WCDMA，不含 LTE' },
	17: { label: '5G + 4G', desc: 'NR-RAN/LTE，不含 WCDMA（国内常用组合）' },
	20: { label: '5G + 4G + 3G（三模全开）', desc: '并非「自动」，而是三种制式同时允许。设置 10 后查询也会回显 20（手册 Note 6），故读到 20 时无法反推原设置' }
};

/* <PreferredAct1> / <PreferredAct2>，手册 §11.1.14：合法值仅 2 / 3 / 6。 */
var PREF_ACT_NAME = { 2: 'WCDMA 优先', 3: 'LTE 优先', 6: 'NR 优先' };

/* 频段编码 -> 频段名。
 *
 * 权威定义在手册 §11.1.14（+GTACT）与 §11.1.16（+GTCAINFO），两处一致：
 *   LTE：`100 + n`，101 = BAND_LTE_1 … **171 = BAND_LTE_71**（上限就是 171）；
 *   NR ：字符串 `50` 直接拼接 band 号，501 = BAND_NR_1 … 509 = BAND_NR_9、
 *        5010 = BAND_NR_10 … **50512 = BAND_NR_512**。
 *
 * 注意 NR 是**字符串拼接而不是数值加法**：`5010` 是 "50"+"10" = n10，
 * 而数值加法会算成 5000+10 或 500+10 而漏掉 n100 以上的频段（如 50512）。
 * 解不出来时返回「编号 n」，**绝不把一个无法确认的编码伪装成频段名**。
 *
 * rat 省略时先试 NR 再试 LTE（与改动前行为一致）。
 */
function nrBandNo(n) {
	/* NR band 号是否可解。
	 *
	 * FR1（1..105）取「3GPP TS 38.101-1 已分配集合」并上「手册明列的 9 / 10」：
	 * 手册 §11.1.14 / §11.1.16 直接写出了 `509 BAND_NR_9` 与 `5010 BAND_NR_10`，
	 * 属于本文档的权威定义，不能因为 3GPP 未分配就拒解。
	 * 旧实现用的是一份不完整的「未分配」黑名单，会把 `504` 解成
	 * 根本不存在的 n4、`5017` 解成 n17（那是 LTE 频段）。
	 *
	 * FR2 与扩展区间沿用实机 `AT+GTACT=?` 回显佐证的范围，不自行放宽。
	 * 权威依据始终是模组自己回的候选列表，本表只是离线兜底。
	 * 与后端 band.rs::nr_band_no_is_valid 保持完全一致。 */
	var FR1 = [1,2,3,5,7,8,9,10,12,13,14,18,20,25,26,28,29,30,34,38,39,40,41,
	           46,48,65,66,67,68,69,70,71,73,74,75,76,77,78,79,80,81,82,83,84,
	           85,86,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105];
	if (n >= 1 && n <= 105) return FR1.indexOf(n) >= 0;
	return (n >= 256 && n <= 269) || (n >= 510 && n <= 512) || (n >= 670 && n <= 710);
}

function nrBandName(code) {
	var c = ('' + code).trim();
	if (!/^50\d+$/.test(c)) return null;          // 手册：NR 编码必为 "50"+n
	var n = parseInt(c.slice(2), 10);
	if (!isFinite(n) || !nrBandNo(n)) return null;
	return 'n' + n;
}

function lteBandName(n) {
	/* 手册定义的 100+n，上限 171（BAND_LTE_71）；越界不猜 */
	if (n >= 101 && n <= 171) return 'B' + (n - 100);
	/* 实机另观测到 band 号直写形态（3 = B3、41 = B41），保留为兜底。
	 * B16 在 3GPP 未分配，一并排除。 */
	if (n >= 1 && n <= 88 && n !== 16) return 'B' + n;
	return null;
}

function bandName(code, rat) {
	var c = ('' + code).trim();
	var n = parseInt(c, 10);
	if (!isFinite(n)) return '编号 ' + c;
	if (rat === 4) return lteBandName(n) || ('编号 ' + n);
	if (rat === 9) return nrBandName(c) || ('编号 ' + n);
	return nrBandName(c) || lteBandName(n) || ('编号 ' + n);
}

/* 频段分组：判定依据与 bandName 一致（手册 §11.1.14 / §11.1.16）。
 * 旧实现把 101..199 归为 NR，但手册明写 101..171 是 **LTE** 编码
 * （101 = BAND_LTE_1 … 171 = BAND_LTE_71），会把 B41 错分到 5G 矩阵里。 */
function bandGroup(code) {
	var c = ('' + code).trim();
	if (nrBandName(c)) return 'nr';
	var n = parseInt(c, 10);
	if (!isFinite(n)) return 'other';
	return lteBandName(n) ? 'lte' : 'other';
}

/* AT+GTACT? 回显频段编码的分类（手册 §11.1.14）。
 *
 * 注意 GTACT 回显的编码体系**与 GTCCINFO 的 <band> 不同**：GTACT 里
 * 0 = 自动选频、1..10 = <umts_band>、101..171 = <lte_band>、"50"+n = <nr_band>
 * （手册没有 GTCCINFO 那套 band 号直写形态）。
 *
 * 实机回显形如 `20,6,3,1,2,4,…,101,102,…`（CHANGELOG 1.0.0-r17）：其中
 * `1,2,4…` 是 **UMTS 频段**（1 = BAND_UMTS_I …）。若沿用 bandGroup 的
 * LTE 直写兜底，它们会被渲染成「4G B1/B2/B4」芯片——用户勾选后再下发，
 * 名义上锁的是 4G 频段，模组实际收到的却是 3G 编码，正是 BAND_PRESETS
 * 修正说明里点名要防的那类错误。 */
function gtactBandKind(code) {
	var c = ('' + code).trim();
	if (!/^[0-9]+$/.test(c)) return 'other';
	var n = parseInt(c, 10);
	if (n === 0) return 'auto';
	if (n >= 1 && n <= 10) return 'umts';
	if (nrBandName(c)) return 'nr';
	if (n >= 101 && n <= 171) return 'lte';
	return 'other';
}

/* GTACT 回显编码 → 展示名（UMTS 走罗马数字表，0 显式标注）。 */
function gtactBandLabel(code) {
	var kind = gtactBandKind(code);
	if (kind === 'umts') {
		var ub = parseInt(code, 10);
		return UMTS_BAND_NAME[ub] || ('编号 ' + code);
	}
	if (kind === 'auto') return '自动选频';
	return bandName(code) || ('编号 ' + code);
}

/* 一键预设。
 *
 * **参数位序是手册硬性规定的位置参数**，不能省（§11.1.14 Syntax）：
 *
 *     AT+GTACT=<rat>,<PreferredAct1>,<PreferredAct2>,<band_1>,<band_2>,…
 *
 * 且 Note 3 明写：三模（rat=20）下 PreferredAct1/2 只有手册
 * 「RAT Combination Table」里那十种组合合法，**其余一律 rejected**。
 * 旧版本的预设写成 `20,5041,5078,5079`，模组会把 5041 当成
 * PreferredAct1、把 5078 当成 PreferredAct2，只把 5079 当频段 ——
 * 按 Note 3 应当直接被拒；即使固件容错，锁到的也只是单个 n79。
 * 不需要优先制式时必须用**空位占位**（`20,,,<band…>`）把前两位让出来。
 *
 * LTE 频段号同样必须用手册编码：B1/B3/B5/B8 = **101/103/105/108**。
 * 旧版本直写 `1,3,5,8`，而 1..10 在手册里是 <umts_band>
 * （1 = BAND_UMTS_I），rat=20 含 WCDMA，极易被当成锁 3G 频段。
 */
var BAND_PRESETS = [
	{ id: 'auto', label: '恢复默认（全频段）', hint: '三模全开、<Band>=0 显式恢复自动选频（实机实测：省略频段参数不会清除已有频段锁）', args: '20,6,3,0' },
	{ id: 'nr_main', label: '5G 主力频段', hint: 'n41 / n78 / n79，国内 5G 核心主频；NR 优先于 LTE', args: '20,6,3,5041,5078,5079' },
	{ id: 'nr_all', label: '5G 全频段', hint: '锁定模组支持的全部 5G 频段；NR 优先于 LTE', args: '20,6,3,5020,5025,5028,5030,5038,5040,5041,5048,5066,5071,5077,5078,5079' },
	{ id: 'lte_main', label: '4G 主力频段', hint: 'B1 / B3 / B5 / B8；LTE 优先于 NR。注意手册 Note 5：锁 LTE 频段不影响 NR 频段配置，如需彻底禁用 5G 请改用「仅 4G」制式', args: '20,3,6,101,103,105,108' },
	{ id: 'mixed', label: '5G + 4G 黄金组合', hint: 'B1/B3/B5/B8 + n41/n78/n79，兼顾速率与回落覆盖；NR 优先于 LTE', args: '20,6,3,101,103,105,108,5041,5078,5079' }
];

function arfcnToBandLabel(arfcn, rat) {
	var n = parseInt(arfcn, 10);
	if (!isFinite(n) || n <= 0) return null;
	if (rat === 4) {
		if (n >= 0 && n <= 599) return 'B1';
		if (n >= 1200 && n <= 1949) return 'B3';
		if (n >= 2400 && n <= 2649) return 'B5';
		if (n >= 3450 && n <= 3799) return 'B8';
		if (n >= 36200 && n <= 36349) return 'B34';
		if (n >= 37750 && n <= 38249) return 'B38';
		if (n >= 38250 && n <= 38649) return 'B39';
		if (n >= 38650 && n <= 39649) return 'B40';
		if (n >= 39650 && n <= 41589) return 'B41';
		return null;
	}
	/* NR-ARFCN 是**两段式全局频率栅格**（3GPP TS 38.104 §5.4.2.1）：
	 *   0 … 599999        → F = N × 5 kHz            （0 – 3000 MHz）
	 *   600000 … 2016666  → F = 3000 + (N-600000) × 15 kHz （3000 – 24250 MHz）
	 * 旧实现全程只乘 0.005，于是 3 GHz 以上的频段全部推不出来：
	 * n78 的 ARFCN 633333 会被算成 3166.7 MHz（落在 n77/n78 区间外）而返回 null，
	 * 国内 5G 主力频之一因此永远显示不出频段名。与后端 band.rs 保持一致。 */
	var freq;
	if (n <= 599999) freq = n * 0.005;
	else if (n <= 2016666) freq = 3000 + (n - 600000) * 0.015;
	else return null;

	/* n38（2570-2620）整体落在 n41（2496-2690）内，n78（3300-3800）落在
	 * n77（3300-4200）内，n20（791-821）与 n28（758-803）在 791-803 重叠 ——
	 * 仅凭 ARFCN 无法区分，显式标注重叠而不二选一。 */
	if (freq >= 2110 && freq <= 2170) return 'n1';
	if (freq >= 1805 && freq <= 1880) return 'n3';
	if (freq >= 869 && freq <= 894) return 'n5';
	if (freq >= 925 && freq <= 960) return 'n8';
	if (freq >= 791 && freq <= 803) return 'n20/n28';
	if (freq >= 791 && freq <= 821) return 'n20';
	if (freq >= 758 && freq <= 803) return 'n28';
	if (freq >= 1880 && freq <= 1920) return 'n39';
	if (freq >= 2010 && freq <= 2025) return 'n34';
	if (freq >= 2300 && freq <= 2400) return 'n40';
	if (freq >= 2570 && freq <= 2620) return 'n38/n41';
	if (freq >= 2496 && freq <= 2690) return 'n41';
	if (freq >= 3300 && freq <= 4200) return 'n77/n78';
	if (freq >= 4400 && freq <= 5000) return 'n79';
	return null;
}

/* ================================================================
 * 三、AT 响应解析
 * ================================================================ */

/* AT+GTCCINFO? 的字段布局。
 *
 * 手册 §11.1.15 按「制式 × 服务/邻区」定义了 **6 种互不相同的布局**，
 * 字段数和同一位置的语义都不同，因此必须按布局取索引，
 * 不能用「倒数第 N 位」猜（旧实现就是这么做的，后果见下）：
 *
 *   UMTS 服务(15)：0 IsServiceCell,1 rat,2 mcc,3 mnc,4 lac,5 cellid,6 uarfcn,
 *                  7 psc,8 band,9 ecno,10 rscp,11 rac,12 rxlev,13 reserved,14 Ec/Io_lev
 *   UMTS 邻区(15)：… 7 psc,8 cell_type,9 rank_pos,10 ranking_status,11 ecno,
 *                  12 pathloss,13 rxlev,14 rscp
 *   LTE  服务(14)：… 8 band,9 bandwidth,10 rssnr_value,11 rxlev,12 rsrp,13 rsrq
 *   LTE  邻区(12)：… 7 physicalcellId,8 bandwidth,9 rxlev,10 rsrp,11 rsrq
 *   NR   服务(14)：… 8 band,9 bandwidth,10 ss_sinr,11 rxlev,12 ss_rsrp,13 ss_rsrq
 *   NR   邻区(12)：… 7 physicalcellId,8 ss_sinr,9 rxlev,10 ss_rsrp,11 ss_rsrq
 *
 * 旧实现用 len-4 / len-3 / len-1 定位信噪比与信号，并无条件把 f[8] 当频段，
 * 对照上表可得三类误读：
 *   • LTE 邻区的 f[8] 是 **<bandwidth>**，f[len-4] 也是它 —— 带宽码 25
 *     会被当成「频段 B25」与「信噪比 25 dB」同时显示；
 *   • NR 邻区的 f[8] 是 **<ss_sinr>**，会被渲染成「B77」之类的假频段；
 *   • UMTS 服务小区的 f[len-4]=f[11] 是 **<rac>**（路由区码 0-255），
 *     会被当成信噪比；f[8] 是 <band>，但那是 <umts_band>（1..10）编码，
 *     按 LTE/NR 表解会得到错误的频段名。
 *    因此 LTE / UMTS 邻区一律不取信噪比；NR 邻区第 8 位是手册明列的
 *    <ss_sinr>，与布局表一致，照取。
 */
function gtccinfoLayout(rat, isServing) {
	if (rat === 2) {
		return isServing
			? { len: 15, band: 8, bw: null, sinr: null, rsrp: 10, rsrq: 14, bandEnc: 'umts' }
			: { len: 15, band: null, bw: null, sinr: null, rsrp: 14, rsrq: null, bandEnc: 'umts' };
	}
	if (rat === 4) {
		return isServing
			? { len: 14, band: 8, bw: 9, sinr: 10, rsrp: 12, rsrq: 13, bandEnc: 'lte' }
			: { len: 12, band: null, bw: 8, sinr: null, rsrp: 10, rsrq: 11, bandEnc: 'lte' };
	}
	if (rat === 9) {
		return isServing
			? { len: 14, band: 8, bw: 9, sinr: 10, rsrp: 12, rsrq: 13, bandEnc: 'nr' }
			/* NR 邻区手册明列 12 字段：8 = <ss_sinr>、9 = <rxlev>、10 = <ss_rsrp>、
			 * 11 = <ss_rsrq>。该位**确实带信噪比**（LTE 邻区同一位置是
			 * <bandwidth>、UMTS 邻区是 <ecno>，语义完全不同），必须按手册解析。 */
			: { len: 12, band: null, bw: null, sinr: 8, rsrp: 10, rsrq: 11, bandEnc: 'nr' };
	}
	return null;
}

/* <umts_band>：手册 §11.1.14 定义为 1 = BAND_UMTS_I … 10 = BAND_UMTS_X，
 * 与 LTE/NR 的编码体系完全不同，必须单独走这张表。 */
var UMTS_BAND_NAME = {
	1: 'B1 (I)', 2: 'B2 (II)', 3: 'B3 (III)', 4: 'B4 (IV)', 5: 'B5 (V)',
	6: 'B6 (VI)', 7: 'B7 (VII)', 8: 'B8 (VIII)', 9: 'B9 (IX)', 10: 'B10 (X)'
};

function parseGtccinfo(text) {
	var out = { serving: null, neighbors: [], rawOk: false };
	if (typeof text !== 'string') return out;
	var lines = text.split('\n');
	for (var i = 0; i < lines.length; i++) {
		var line = lines[i].trim();
		/* **必须先剥掉 `+GTCCINFO:` 前缀**。
		 *
		 * `AT+GTCCINFO?` 的每一行数据恰恰都以这个前缀开头，旧实现却把
		 * 「以 +GTCCINFO 开头」当成噪声行直接 continue —— 于是所有小区行全被
		 * 跳过，serving / neighbors 永远为空，整张邻区扫描表长期无数据。
		 * 后端 signal.rs::service_cell 早就修过同一处死代码并在文档里记了案，
		 * 前端这一份漏掉了。此处与后端保持一致：先剥前缀，再按首字段筛服务小区，
		 * 同时兼容「前缀已被上层剥掉」的输入形态。 */
		var body = line.indexOf('+GTCCINFO:') === 0
			? line.slice('+GTCCINFO:'.length).trim()
			: line;
		if (!body || !/^[0-9]/.test(body)) continue;
		var f = body.split(',');
		if (f.length < 8) continue;
		out.rawOk = true;

		var isServing = f[0].trim() === '1';
		var rat = parseInt(f[1], 10);
		var L = gtccinfoLayout(rat, isServing);

		/* 按布局取字段；未定义的位置为 null，不拿相邻字段凑数 */
		function pick(idx) {
			if (idx == null || idx >= f.length) return '';
			return (f[idx] || '').trim();
		}
		function pickIdx(idx) {
			var v = parseInt(pick(idx), 10);
			return isFinite(v) ? v : null;
		}

		var rawBand = L ? pick(L.band) : '';
		var cell = {
			serving: isServing,
			rat: rat,
			ratName: RAT_NAME[rat] || ('制式 ' + rat),
			mcc: f[2] || '',
			mnc: f[3] || '',
			tac: f[4] || '',
			cellId: f[5] || '',
			arfcn: f[6] || '',
			pci: f[7] || '',
			bandwidth: L ? pickIdx(L.bw) : null,
			rsrpIdx: L ? pickIdx(L.rsrp) : null,
			rsrqIdx: L ? pickIdx(L.rsrq) : null,
			/* 字段数与手册布局不符时标记出来，不把可疑数据当真 */
			layoutOk: !!(L && f.length >= L.len)
		};
		cell.rsrp = rsrpFromIdx(cell.rsrpIdx, rat);
		cell.rsrq = rsrqFromIdx(cell.rsrqIdx, rat);
		cell.sinr = L ? sinrFromRaw(pick(L.sinr)) : null;

		if (!rawBand) {
			var guess = arfcnToBandLabel(cell.arfcn, rat);
			cell.band = guess || '';
			cell.bandGuessed = !!guess;
		} else if (L && L.bandEnc === 'umts') {
			var ub = parseInt(rawBand, 10);
			cell.band = UMTS_BAND_NAME[ub] || ('编号 ' + rawBand);
			cell.bandGuessed = false;
		} else {
			/* 模组上报的是编码：必须解码后再展示，否则同表内会出现
			 * 「5041」（上报，未解码）与「n41 (推算)」两种写法并存。 */
			cell.band = bandName(rawBand, rat);
			cell.bandGuessed = false;
		}
		if (isServing) out.serving = cell;
		else out.neighbors.push(cell);
	}
	return out;
}

/* AT+GTACT? 回显解析。
 *
 * 手册 §11.1.14 的读写响应同构，都是位置参数：
 *     +GTACT: <rat>,<PreferredAct1>,<PreferredAct2>,<band_1>,<band_2>,…
 * 所以第 2、3 位是**优先制式**（合法值仅 2/3/6，空 = 未指定），
 * 从第 4 位起才是频段。
 *
 * 旧实现从 index 1 开始全部当成频段，于是 `+GTACT: 20,6,3,5078`
 * 会解出 bands = [6, 3, 5078]，进而把 PreferredAct 渲染成两个
 * 幽灵频段芯片（B6 / B3）列在「4G 频段矩阵」里；用户一旦勾选它们，
 * 下发的是 `20,6,3,6,3,…` —— 6/3 在手册里是 <umts_band>，
 * 结果是去锁了两个 3G 频段。 */
function parseGtact(text) {
	var out = { mode: null, modeLabel: '未知', modeDesc: '', pref: [], prefNames: [], bands: [], raw: '' };
	if (typeof text !== 'string') return out;
	var m = text.match(/\+GTACT:\s*([^\r\n]*)/);
	if (!m) return out;
	var body = m[1].trim();
	out.raw = body;
	var parts = body.split(',');
	var mode = parseInt(parts[0], 10);
	if (isFinite(mode)) {
		out.mode = mode;
		var info = GTACT_MODE[mode];
		if (info) { out.modeLabel = info.label; out.modeDesc = info.desc; }
		else { out.modeLabel = '自定义模式（' + mode + '）'; }
	}
	for (var i = 1; i <= 2 && i < parts.length; i++) {
		var pv = parts[i].trim();
		if (!/^\d+$/.test(pv)) continue;      // 空位 = 未指定，跳过
		var pn = parseInt(pv, 10);
		out.pref.push(pn);
		out.prefNames.push(PREF_ACT_NAME[pn] || ('非法优先值 ' + pn));
	}
	for (var j = 3; j < parts.length; j++) {
		var v = parts[j].trim();
		if (v === '' || !/^\d+$/.test(v)) continue;
		out.bands.push(parseInt(v, 10));
	}
	return out;
}

/* 实机 AT+GTACT=? 测试响应解析（手册 §11.1.14 的 9 个括号组顺序）：
 *   0:rat 1:PA1 2:PA2 3:gsm 4:umts 5:lte 6:cdma 7:evdo 8:nr
 * 实机只读回显（F22/F27 平台）：
 *   +GTACT: (1,2,4,10,14,16,17,20),(2,3,6),(2,3,6),(),(1,2,4,5,8),(101,...),( ),(),(501,...)
 * 用途：频段锁定矩阵的候选池必须取「模组支持全集」，而不是 AT+GTACT?
 * 回显的「当前已锁频段」—— 否则一旦锁了子集，矩阵就只剩这几个频段，
 * 用户无法勾选子集之外的频段来扩大范围。 */
function parseGtactTest(text) {
	var out = { umts: [], lte: [], nr: [], all: [] };
	if (typeof text !== 'string') return out;
	var m = text.match(/\+GTACT:\s*([^\r\n]*)/);
	if (!m) return out;
	var groups = m[1].match(/\(([^)]*)\)/g) || [];
	if (groups.length < 9) return out;
	function inner(idx) {
		return groups[idx].slice(1, -1).split(',').map(function(s) { return s.trim(); }).filter(function(s) {
			return /^\d+$/.test(s);
		}).map(Number);
	}
	out.umts = inner(4);
	out.lte = inner(5);
	out.nr = inner(8);
	var seen = {};
	out.umts.concat(out.lte, out.nr).forEach(function(v) {
		if (!seen[v]) { seen[v] = true; out.all.push(v); }
	});
	return out;
}

/* 由当前已锁频段生成勾选表（默认勾选 = 当前生效配置，防止用户只想加一个频段
 * 却因默认全不勾而把锁定范围误缩成单个频段）。 */
function gtactBandsSelection(bands) {
	var out = {};
	(bands || []).forEach(function(b) { out[b] = true; });
	return out;
}

/* 由勾选的频段编码生成 AT+GTACT 参数串与说明。
 *
 * 旧实现固定下发 `20,6,3,<codes>`：按手册 Note 5「锁 LTE 频段不影响 NR 频段配置」，
 * 只勾 4G 频段时 NR 依然全频段开放，用户以为限定了 4G 却仍会驻留 5G。
 * mode = 'auto'（默认）：按勾选频段的制式构成推导 <rat>（如纯 LTE → 2、纯 NR → 14、
 *   NR+LTE → 17），PreferredAct 位用空位占位（rat=20 三模全有时给 6,3，属 RAT 组合表合法行）。
 * mode = 'keep'：保持当前 RAT 模式（由 curRat/curPref 传入，未传时回退 20）与偏好顺序，
 * 仅更新勾选频段所属制式的频段列表（手册 Note 5：未涉及制式的频段配置不变）。
 */
function buildGtactBandArgs(codes, mode, curRat, curPref) {
	var uniq = {}, list = [];
	(codes || []).forEach(function(c) {
		var n = parseInt(c, 10);
		if (isFinite(n) && n > 0 && !uniq[n]) { uniq[n] = true; list.push(n); }
	});
	list.sort(function(a, b) { return a - b; });

	var has = { nr: false, lte: false, umts: false }, otherCount = 0;
	for (var i = 0; i < list.length; i++) {
		var kind = gtactBandKind(list[i]);
		/* 未在手册编码表识别的扩展值不在前端硬拒：固件可能新增频段编码，
		 * 后端 validate_gtact 同样放行，交由模组 AT+GTACT 自己裁定并回读核对。 */
		if (kind === 'other') { otherCount++; continue; }
		if (kind !== 'auto') has[kind] = true;
	}

	var rat, pa1 = '', pa2 = '';
	if (mode === 'keep') {
		var cr = parseInt(curRat, 10);
		rat = (GTACT_MODE[cr] && cr !== 10) ? cr : 20;
		/* 必须固定输出 p1、p2 两个位置槽位（空位写空逗号）。parseGtact 会跳过
		 * 空位使 curPref 只有 1 个元素（如实机 `14,6,,501,5078` 解析出 [6]），
		 * 若直接把 [6] join 后拼一个逗号，会得到 `14,6,501,5078` 把 501 顶到
		 * PreferredAct2 位置而被后端拒绝。 */
		var rawPrefs = [];
		if (curPref) {
			var src = (typeof curPref === 'string') ? curPref.split(',') : curPref;
			for (var pi = 0; pi < src.length && rawPrefs.length < 2; pi++) {
				var pv = String(src[pi]).trim();
				if (/^\d+$/.test(pv) && pv !== '') rawPrefs.push(pv);
			}
		}
		pa1 = rawPrefs[0] || '';
		pa2 = rawPrefs[1] || '';
	} else if (has.nr && has.lte && has.umts) { rat = 20; pa1 = '6'; pa2 = '3'; }
	else if (has.nr && has.lte) { rat = 17; }
	else if (has.nr && has.umts) { rat = 16; }
	else if (has.lte && has.umts) { rat = 4; }
	else if (has.nr) { rat = 14; }
	else if (has.lte) { rat = 2; }
	else if (has.umts) { rat = 1; }
	else { rat = 20; pa1 = '6'; pa2 = '3'; } // 空勾选走清锁：默认三模全清

	/* 空勾选不再拒绝，而是显式下发 <Band>=0 恢复自动选频（实机：省略频段参数不清旧锁），
	 * 最终由 applyOp 的二次确认弹窗把关。 */
	var bandPart = list.length ? list.join(',') : '0';
	var args = rat + ',' + pa1 + ',' + pa2 + ',' + bandPart;
	var label = (GTACT_MODE[rat] && GTACT_MODE[rat].label) || ('rat=' + rat);
	var desc;
	if (!list.length) {
		desc = '未勾选频段：下发 <Band>=0 恢复自动选频（制式 ' + label + ' rat=' + rat + '），清除对应频段表的锁定';
	} else {
		desc = '制式 ' + label + '（rat=' + rat + '），限定 ' + list.length + ' 个频段';
	}
	if (otherCount > 0) {
		desc += '。含 ' + otherCount + ' 个手册未列出的扩展频段编码，本地不拦截，由模组裁定';
	}
	if (mode === 'keep') {
		desc += '。保持当前 RAT 模式与优先顺序；手册 Note 5：只改勾选频段所属制式的频段表，未勾选制式的既有频段限制不变。如需同时清除所有旧频段限制，先用「恢复默认（全频段）」';
	}
	return { ok: true, args: args, rat: rat, desc: desc };
}

/* 锁小区参数契约：V2.10 手册未收录 EMMCHLCK，以实机 AT+EMMCHLCK=? 只读实测为准：
 *   +EMMCHLCK: (0-1),(0,2,7),(0,1),(0-46589),(0-511)
 * 完整锁定为 5 个位置参数 `1,<p2>,<p3>,<arfcn>,<pci>`，解除为 `0`。
 * 旧前端硬编码 `1,11,0,<arfcn>,<pci>,3`（6 参数、11 不在枚举内）会被模组拒绝。 */
var EMMCHLCK_P2_NAMES = { 0: 'GSM (2G)', 2: 'UMTS (3G)', 7: 'LTE (4G)' };
/* EMMCHLCK 第 2 位 p2 对应 3GPP <Act> 制式（手册 §11.1.11 后 Defined Values：0 GSM、2 UTRAN、7 E-UTRAN），
 * 实机 =? 枚举仅 (0,2,7) 且频点上限 46589、PCI 上限 511，说明面向 GSM/UMTS/LTE，不支持直接锁 NR 小区。
 * GTCCINFO 的 <rat> 编码（手册 §11.1.15：2=WCDMA、4=LTE、9=NR-RAN）→ EMMCHLCK p2。 */
function emmchlockP2ForGtccRat(rat) {
	var n = Number(rat);
	if (n === 4) return '7';
	if (n === 2) return '2';
	if (n === 0) return '0';
	return null;
}

var EMMCHLCK_LIMITS = {
	p2: [0, 2, 7],
	p3: [0, 1],
	arfcnMin: 0,
	arfcnMax: 46589,
	pciMin: 0,
	pciMax: 511
};

function buildEmmchlockArgs(p2, p3, arfcn, pci) {
	return ['1', String(p2), String(p3), String(arfcn), String(pci)].join(',');
}

/* 校验锁小区表单：error 为硬错误（阻断）；warning 为盲锁风险（需弹窗二次确认，不阻断）。
 * cellsState 可选：含 serving / neighbors 时用于核对小区是否在扫描结果中。 */
function validateEmmchlockCell(pci, arfcn, p2, p3, cellsState) {
	var out = { error: null, warning: null };
	if (!pci) { out.error = '请填写物理小区 PCI'; return out; }
	if (!arfcn) { out.error = '请填写下行频点 ARFCN'; return out; }
	if (!/^\d+$/.test(pci)) { out.error = 'PCI 必须为纯数字'; return out; }
	if (!/^\d+$/.test(arfcn)) { out.error = '频点 ARFCN 必须为纯数字'; return out; }
	if (EMMCHLCK_LIMITS.p2.indexOf(Number(p2)) < 0) {
		out.error = '第 2 位参数只能是 0 / 2 / 7（实机 AT+EMMCHLCK=? 实测枚举）';
		return out;
	}
	if (EMMCHLCK_LIMITS.p3.indexOf(Number(p3)) < 0) {
		out.error = '第 3 位参数只能是 0 / 1（实机 AT+EMMCHLCK=? 实测枚举）';
		return out;
	}
	var pNum = parseInt(pci, 10), aNum = parseInt(arfcn, 10);
	if (pNum < EMMCHLCK_LIMITS.pciMin || pNum > EMMCHLCK_LIMITS.pciMax) {
		out.error = 'PCI 超出实机实测范围（0 ~ ' + EMMCHLCK_LIMITS.pciMax +
			'）。NR 小区 PCI 可达 1007，EMMCHLCK 实测不接受大于 511 的 PCI';
		return out;
	}
	if (aNum < EMMCHLCK_LIMITS.arfcnMin || aNum > EMMCHLCK_LIMITS.arfcnMax) {
		out.error = '频点超出实机实测范围（0 ~ ' + EMMCHLCK_LIMITS.arfcnMax +
			'）。NR-ARFCN（如 627264）超出该上限，请改用「频段锁定」限定 NR 频段';
		return out;
	}
	if (cellsState) {
		var all = (cellsState.neighbors || []).concat(cellsState.serving ? [cellsState.serving] : []);
		var hit = all.some(function(c) {
			return String(c.pci) === String(pNum) && String(c.arfcn) === String(aNum);
		});
		if (!hit) {
			out.warning = '盲锁警告：扫描列表中未发现频点 ' + aNum + '、PCI ' + pNum +
				' 的小区，参数若不属于目标基站将导致无法注册或脱网';
		}
	}
	return out;
}

function parseEmmchlock(text) {
	var out = { locked: false, params: [], raw: '', p2: null, p3: null, arfcn: null, pci: null };
	if (typeof text !== 'string') return out;
	var m = text.match(/\+EMMCHLCK:\s*([^\r\n]*)/);
	if (!m) return out;
	var body = m[1].trim();
	out.raw = body;
	var parts = body.split(',').map(function(x) { return x.trim(); });
	if (parts.length && parts[0] === '0') { out.locked = false; return out; }
	out.locked = parts[0] === '1';
	out.params = parts;
	/* 实机锁定回读为 6 字段：`1,p2,p3,频点,PCI,状态位`（第 6 位为状态位） */
	if (parts.length >= 5) {
		out.p2 = parts[1];
		out.p3 = parts[2];
		out.arfcn = parts[3];
		out.pci = parts[4];
	}
	return out;
}

/* 解析 AT+EPRATL? 回显 `+EPRATL:2,128,4`（手册 §11.1.13：2=UMTS、4=LTE、128=NR）为编码数组 */
function parseEpratl(text) {
	var out = [];
	if (typeof text !== 'string') return out;
	var m = text.match(/\+EPRATL:\s*([^\r\n]*)/);
	if (!m) return out;
	var parts = m[1].trim().split(',');
	var n = parseInt(parts[0], 10);
	if (!isFinite(n) || n <= 0) return out;
	for (var i = 1; i <= n && i < parts.length; i++) {
		var v = parseInt(parts[i], 10);
		if (v === 2 || v === 4 || v === 128) out.push(v);
	}
	return out;
}

function pickResp(pairs, cmd) {
	if (!Array.isArray(pairs)) return '';
	for (var i = 0; i < pairs.length; i++) {
		if (pairs[i] && pairs[i][0] && pairs[i][0].indexOf(cmd) === 0)
			return pairs[i][1] || '';
	}
	return '';
}

/* ================================================================
 * 四、高品质白色毛玻璃样式 (White Glassmorphism UI)
 * ================================================================ */

/* 移动端视口保证：部分固件 LuCI 基座未注入 viewport meta，手机浏览器会按
   980px 布局宽度渲染，导致响应式媒体查询不生效。这里幂等补注，不覆盖已有值。 */
function ensureViewport() {
	if (document.querySelector('meta[name="viewport"]'))
		return;
	var meta = document.createElement('meta');
	meta.setAttribute('name', 'viewport');
	meta.setAttribute('content', 'width=device-width, initial-scale=1.0');
	document.head.appendChild(meta);
}

function injectTheme() {
	ensureViewport();
	var styleId = 'fm350-network-v2-glass';
	if (document.getElementById(styleId)) return;
	var css = [
		':root {',
		'  --fm-glass-bg: rgba(255, 255, 255, 0.78);',
		'  --fm-glass-bg-hover: rgba(255, 255, 255, 0.92);',
		'  --fm-glass-border: rgba(255, 255, 255, 0.88);',
		'  --fm-glass-border-subtle: rgba(203, 213, 225, 0.62);',
		'  --fm-glass-shadow: 0 10px 30px -5px rgba(0, 20, 60, 0.06), 0 2px 8px rgba(0, 0, 0, 0.03);',
		'  --fm-glass-blur: blur(18px) saturate(180%);',
		'  --fm-primary: #2563eb;',
		'  --fm-primary-dark: #1d4ed8;',
		'  --fm-primary-light: rgba(37, 99, 235, 0.1);',
		'  --fm-primary-gradient: linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%);',
		'  --fm-accent-nr: #7c3aed;',
		'  --fm-text-main: #0f172a;',
		'  --fm-text-body: #334155;',
		'  --fm-text-muted: #64748b;',
		'}',
		'@media (prefers-color-scheme: dark) {',
		'  :root {',
		'    --fm-glass-bg: rgba(30, 41, 59, 0.78);',
		'    --fm-glass-bg-hover: rgba(40, 53, 75, 0.9);',
		'    --fm-glass-border: rgba(255, 255, 255, 0.12);',
		'    --fm-glass-border-subtle: rgba(255, 255, 255, 0.11);',
		'    --fm-glass-shadow: 0 12px 35px -5px rgba(0, 0, 0, 0.35);',
		'    --fm-text-main: #f8fafc;',
		'    --fm-text-body: #cbd5e1;',
		'    --fm-text-muted: #94a3b8;',
		'  }',
		'}',
		'.fm350-net2-wrap { max-width: 1240px; margin: 0 auto; padding: 2px 0 30px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--fm-text-main); }',

		/* 卡片：与其他页面一致的白色毛玻璃 + 圆角 */
		'.fm350-glass-card {',
		'  background: var(--fm-glass-bg);',
		'  backdrop-filter: var(--fm-glass-blur);',
		'  -webkit-backdrop-filter: var(--fm-glass-blur);',
		'  border: 1px solid var(--fm-glass-border);',
		'  box-shadow: var(--fm-glass-shadow), inset 0 1px 0 rgba(255, 255, 255, .92);',
		'  border-radius: 20px;',
		'  padding: 22px 24px;',
		'  margin-bottom: 22px;',
		'  transition: box-shadow 0.25s ease, background-color 0.25s ease;',
		'  position: relative;',
		'  overflow: hidden;',
		'}',
		'.fm350-glass-card::before {',
		'  content: ""; position: absolute; top: 0; left: 0; right: 0; height: 1.5px;',
		'  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent);',
		'  pointer-events: none;',
		'}',
		'.fm350-card-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 14px; margin-bottom: 14px; }',
		'.fm350-net2-title { margin: 0; font-size: 16.5px; font-weight: 700; display: flex; align-items: center; gap: 10px; color: var(--fm-text-main); letter-spacing: -0.01em; line-height: 1.35; min-width: 0; }',
		'.fm350-net2-title .fm350-svg-icon { width: 22px; height: 22px; color: var(--fm-primary); flex: 0 0 auto; }',
		'.fm350-net2-title .fm350-icon-band { color: #7c3aed; }',
		'.fm350-net2-title .fm350-icon-target { color: var(--fm-primary); }',
		'.fm350-net2-title .fm350-icon-gear { color: #059669; }',
		'.fm350-card-header > .fm350-badge { flex: 0 1 auto; max-width: 100%; white-space: normal; line-height: 1.4; }',
		'.fm350-net2-sub { margin: -2px 0 16px; font-size: 12.5px; color: var(--fm-text-muted); line-height: 1.65; }',

		/* KPI：桌面 4 列 × 2 行完整网格，不再出现 5+3 或孤立第 7 项 */
		'.fm350-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 13px; margin-bottom: 16px; align-items: stretch; }',
		'.fm350-kpi-box {',
		'  background: rgba(255, 255, 255, 0.54);',
		'  border: 1px solid var(--fm-glass-border-subtle);',
		'  border-radius: 14px;',
		'  padding: 13px 15px;',
		'  min-width: 0;',
		'  display: flex; flex-direction: column; justify-content: space-between; gap: 9px;',
		'  box-shadow: inset 0 1px 2px rgba(255,255,255,0.6);',
		'  transition: background-color 0.2s ease, transform 0.2s ease, border-color 0.2s ease;',
		'}',
		'@media (prefers-color-scheme: dark) {',
		'  .fm350-kpi-box { background: rgba(255, 255, 255, 0.04); box-shadow: none; }',
		'}',
		'.fm350-kpi-box:hover { background: var(--fm-glass-bg-hover); border-color: rgba(37, 99, 235, .18); transform: translateY(-2px); }',
		'.fm350-kpi-label { font-size: 12px; font-weight: 600; color: var(--fm-text-muted); display: flex; align-items: center; justify-content: space-between; gap: 8px; line-height: 1.4; min-width: 0; flex-wrap: wrap; }',
		'.fm350-kpi-label > .fm350-badge { flex: 0 0 auto; }',
		'.fm350-kpi-val { font-size: 21px; font-weight: 700; color: var(--fm-text-main); display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px; line-height: 1.25; min-width: 0; overflow-wrap: anywhere; word-break: break-word; }',
		'.fm350-kpi-val .u { font-size: 11.5px; font-weight: 500; color: var(--fm-text-muted); }',
		'.fm350-kpi-box.is-wide .fm350-kpi-val { font-size: 15.5px; font-weight: 700; line-height: 1.5; align-items: center; }',

		/* 状态徽章与呼吸灯 */
		'.fm350-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 30px; font-size: 11.5px; font-weight: 600; line-height: 1.35; white-space: nowrap; }',
		'.fm350-badge.ok { background: rgba(16, 185, 129, 0.12); color: #059669; }',
		'.fm350-badge.warn { background: rgba(245, 158, 11, 0.12); color: #d97706; }',
		'.fm350-badge.danger { background: rgba(239, 68, 68, 0.12); color: #dc2626; }',
		'.fm350-badge.lock { background: rgba(37, 99, 235, 0.11); color: var(--fm-primary); }',
		'.fm350-badge.nr { background: rgba(124, 58, 237, 0.12); color: #7c3aed; }',
		'.fm350-badge.muted { background: rgba(100, 116, 139, 0.12); color: #64748b; }',
		'.fm350-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; flex: 0 0 auto; }',
		'.fm350-dot.pulse { animation: fm-pulse 2s infinite cubic-bezier(0.4, 0, 0.6, 1); }',
		'@keyframes fm-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.4; transform: scale(1.3); } }',

		/* 趋势图表区 */
		'.fm350-trend-container { background: rgba(255, 255, 255, 0.42); border: 1px solid var(--fm-glass-border-subtle); border-radius: 14px; padding: 14px 16px; margin-top: 14px; }',
		'@media (prefers-color-scheme: dark) { .fm350-trend-container { background: rgba(0, 0, 0, 0.2); } }',
		'.fm350-net2-trend { width: 100%; height: 86px; display: block; overflow: visible; }',

		/* 诊断条目 */
		'.fm350-diag-grid { display: grid; gap: 9px; margin-top: 13px; }',
		'.fm350-net2-diag { padding: 11px 14px; border-radius: 12px; font-size: 12.5px; line-height: 1.65; background: rgba(255, 255, 255, 0.56); border: 1px solid var(--fm-glass-border-subtle); border-left: 4px solid #64748b; color: var(--fm-text-body); overflow-wrap: anywhere; }',
		'@media (prefers-color-scheme: dark) { .fm350-net2-diag { background: rgba(255, 255, 255, 0.04); } }',
		'.fm350-net2-diag.ok { border-left-color: #10b981; background: rgba(16, 185, 129, 0.07); }',
		'.fm350-net2-diag.warn { border-left-color: #f59e0b; background: rgba(245, 158, 11, 0.07); }',
		'.fm350-net2-diag.danger { border-left-color: #ef4444; background: rgba(239, 68, 68, 0.07); }',

		/* 邻区控制工具条：按钮 + 3 组带标签下拉，桌面一行、窄屏网格 */
		'.fm350-neighbor-toolbar { display: grid; grid-template-columns: minmax(170px, auto) repeat(3, minmax(0, 1fr)); gap: 12px; align-items: end; margin: 14px 0 6px; }',
		'.fm350-neighbor-toolbar > .fm350-btn-glass { align-self: end; min-height: 40px !important; padding-left: 16px !important; padding-right: 16px !important; }',
		'.fm350-control-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }',
		'.fm350-control-label { font-size: 12px; font-weight: 600; color: var(--fm-text-muted); line-height: 1.35; padding-left: 2px; white-space: nowrap; }',
		'.fm350-control-field .fm350-glass-input { width: 100%; min-width: 0; }',
		'@media (max-width: 1024px) {',
		'  .fm350-neighbor-toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
		'  .fm350-neighbor-toolbar > .fm350-btn-glass { width: 100%; }',
		'}',

		/* 表格区域 */
		'.fm350-table-scroll-hint { display: none; }',
		'.fm350-table-wrap { overflow-x: auto; margin-top: 12px; border-radius: 12px; border: 1px solid var(--fm-glass-border-subtle); background: rgba(255, 255, 255, .24); scrollbar-width: thin; }',
		'.fm350-net2-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }',
		'.fm350-net2-table th {',
		'  background: rgba(248, 250, 252, 0.88);',
		'  color: var(--fm-text-muted); font-weight: 600; padding: 11px 12px; text-align: left;',
		'  border-bottom: 1px solid var(--fm-glass-border-subtle); cursor: pointer; user-select: none;',
		'  transition: color 0.15s ease, background-color 0.15s ease; white-space: nowrap; line-height: 1.4;',
		'}',
		'@media (prefers-color-scheme: dark) { .fm350-net2-table th { background: rgba(255, 255, 255, 0.06); } }',
		'.fm350-net2-table th:hover { color: var(--fm-primary); background: rgba(37, 99, 235, 0.06); }',
		'.fm350-net2-table td { padding: 10px 12px; border-bottom: 1px solid var(--fm-glass-border-subtle); white-space: nowrap; line-height: 1.45; }',
		'.fm350-net2-table tr:last-child td { border-bottom: none; }',
		'.fm350-net2-table tr:hover td { background: rgba(255, 255, 255, 0.48); }',
		'.fm350-net2-table tr.serving { background: rgba(37, 99, 235, 0.08); font-weight: 600; }',
		'.fm350-net2-table tr.muted td { opacity: 0.55; }',

		/* 信号指示条 */
		'.fm350-meter { display: inline-flex; width: 44px; height: 7px; border-radius: 4px; background: rgba(0,0,0,0.08); overflow: hidden; vertical-align: middle; margin-right: 6px; }',
		'@media (prefers-color-scheme: dark) { .fm350-meter { background: rgba(255,255,255,0.1); } }',
		'.fm350-meter-fill { height: 100%; border-radius: 4px; transition: width 0.3s ease; }',

		/* 频段分组与动作行 */
		'.fm350-band-group { margin-top: 15px; }',
		'.fm350-band-title { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; margin-bottom: 9px; color: var(--fm-text-muted); line-height: 1.4; }',
		'.fm350-band-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; box-shadow: 0 0 0 3px rgba(148,163,184,.12); }',
		'.fm350-action-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; margin-top: 17px; padding-top: 14px; border-top: 1px dashed var(--fm-glass-border-subtle); }',
		'.fm350-action-row .fm350-ctrl-status { font-size: 12px; color: var(--fm-text-muted); line-height: 1.4; }',

		/* 锁小区表单：标签 + 输入 + 按钮网格排齐 */
		'.fm350-cell-form { display: grid; grid-template-columns: minmax(0, 180px) minmax(0, 210px) max-content max-content; gap: 12px; align-items: end; justify-content: start; margin-top: 4px; }',
		'.fm350-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }',
		'.fm350-field-label { font-size: 12px; font-weight: 600; color: var(--fm-text-muted); line-height: 1.35; padding-left: 2px; }',
		'.fm350-cell-form .fm350-glass-input { width: 100% !important; min-width: 0; }',
		'.fm350-cell-form .fm350-btn-glass, .fm350-cell-form .fm350-btn-ghost { justify-self: start; min-height: 40px !important; }',
		'@media (max-width: 900px) {',
		'  .fm350-cell-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
		'  .fm350-cell-form .fm350-btn-glass, .fm350-cell-form .fm350-btn-ghost { width: 100%; justify-self: stretch; }',
		'}',

		/* 交互组件：Chips / 选项卡 */
		'.fm350-chips-flex { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }',
		'.fm350-net2-chip {',
		'  border: 1px solid var(--fm-glass-border-subtle); border-radius: 10px;',
		'  padding: 6px 13px; font-size: 12.5px; font-weight: 500; cursor: pointer; user-select: none;',
		'  background: rgba(255, 255, 255, 0.68); color: var(--fm-text-main); line-height: 1.35;',
		'  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); display: inline-flex; align-items: center; gap: 6px;',
		'}',
		'@media (prefers-color-scheme: dark) { .fm350-net2-chip { background: rgba(255,255,255,0.05); } }',
		'.fm350-net2-chip:hover { transform: translateY(-1.5px); background: var(--fm-glass-bg-hover); border-color: rgba(37, 99, 235, .28); box-shadow: 0 3px 10px rgba(0,0,0,0.05); }',
		'.fm350-net2-chip.on {',
		'  background: var(--fm-primary-gradient);',
		'  color: #ffffff; border-color: transparent;',
		'  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);',
		'}',
		'.fm350-net2-chip.preset {',
		'  background: rgba(37, 99, 235, 0.06); border-color: rgba(37, 99, 235, 0.24); color: var(--fm-primary); font-weight: 600;',
		'}',
		'.fm350-net2-chip.preset:hover { background: rgba(37, 99, 235, 0.14); }',

		/* 兼容旧控件类 */
		'.fm350-ctrl-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 12px 0; }',
		'.fm350-glass-input {',
		'  background: rgba(255, 255, 255, 0.92) !important;',
		'  border: 1px solid var(--fm-glass-border-subtle) !important;',
		'  border-radius: 12px !important; padding: 8px 13px !important;',
		'  font-size: 14px !important; color: var(--fm-text-main) !important;',
		'  outline: none; transition: border-color 0.2s ease, box-shadow 0.2s ease;',
		'}',
		'@media (prefers-color-scheme: dark) { .fm350-glass-input { background: rgba(255,255,255,0.08) !important; } }',
		'.fm350-glass-input:focus { border-color: var(--fm-primary) !important; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.16) !important; }',
		'.fm350-btn-glass {',
		'  background: var(--fm-primary-gradient) !important; color: #fff !important;',
		'  border: none !important; border-radius: 12px !important; padding: 8px 18px !important;',
		'  font-size: 0.875rem !important; font-weight: 600 !important; cursor: pointer; display: inline-flex;',
		'  align-items: center; justify-content: center; gap: 7px; line-height: 1.25;',
		'  box-shadow: 0 6px 18px -4px rgba(37, 99, 235, 0.38); transition: all 0.2s !important;',
		'}',
		'.fm350-btn-glass:hover { transform: translateY(-1px); box-shadow: 0 9px 24px -4px rgba(37, 99, 235, 0.46); }',
		'.fm350-btn-ghost {',
		'  background: rgba(255, 255, 255, 0.88) !important; color: #334155 !important;',
		'  border: 1px solid var(--fm-glass-border-subtle) !important; border-radius: 12px !important;',
		'  padding: 8px 16px !important; font-size: 0.875rem !important; font-weight: 600 !important; cursor: pointer;',
		'  line-height: 1.25; transition: all 0.2s !important;',
		'}',
		'.fm350-btn-ghost:hover { background: #ffffff !important; border-color: rgba(37, 99, 235, .4) !important; color: var(--fm-primary-dark) !important; transform: translateY(-1px); }',

		/* 危险操作弹窗 */
		'.fm350-net2-mask { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(8px); z-index: 99999; display: flex; align-items: center; justify-content: center; }',
		'.fm350-net2-modal {',
		'  background: var(--fm-glass-bg); backdrop-filter: var(--fm-glass-blur); -webkit-backdrop-filter: var(--fm-glass-blur);',
		'  border: 1px solid var(--fm-glass-border); border-radius: 18px; padding: 22px 24px; max-width: 440px; width: 90%;',
		'  box-shadow: 0 20px 45px rgba(0, 0, 0, 0.2); animation: fm-scale 0.2s cubic-bezier(0.16, 1, 0.3, 1);',
		'}',
		'@keyframes fm-scale { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: scale(1); } }',
		'.fm350-net2-modal h4 { margin: 0 0 10px; font-size: 16px; font-weight: 700; color: var(--fm-text-main); }',
		'.fm350-net2-modal p { margin: 0 0 16px; font-size: 13px; color: var(--fm-text-muted); line-height: 1.6; }',

		/* 图标动效（页面内联补充；全站工具类在 controls.css） */
		'.fm350-rot-scan { transform-box: view-box; transform-origin: 12px 12px; animation: fm-spin 2.6s linear infinite; }',
		'@keyframes fm-spin { 100% { transform: rotate(360deg); } }',
		'.fm350-wave-anim { animation: fm-wave 2s ease-in-out infinite alternate; }',
		'@keyframes fm-wave { 0% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 24; } }',

		/* 响应式 */
		'@media (max-width: 767px) {',
		'  .fm350-net2-wrap { padding: 0 0 26px; }',
		'  .fm350-glass-card { padding: 15px 14px; border-radius: 16px; margin-bottom: 14px; }',
		'  .fm350-card-header { align-items: flex-start; gap: 7px 8px; margin-bottom: 10px; }',
		'  .fm350-net2-title { flex-wrap: wrap; font-size: 15px; }',
		'  .fm350-net2-sub { margin-bottom: 12px; }',
		'  .fm350-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }',
		'  .fm350-kpi-box { padding: 10px 11px; gap: 7px; }',
		'  .fm350-kpi-val { font-size: 18px; }',
		'  .fm350-kpi-box.is-wide .fm350-kpi-val { font-size: 14px; }',
		'  .fm350-neighbor-toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; margin-top: 10px; }',
		'  .fm350-neighbor-toolbar > .fm350-btn-glass { grid-column: 1 / -1; width: 100%; }',
		'  .fm350-neighbor-toolbar .fm350-control-field:last-child { grid-column: 1 / -1; }',
		'  .fm350-control-field .fm350-glass-input { min-height: 42px; font-size: 16px !important; }',
		'  .fm350-table-scroll-hint { display: flex; justify-content: flex-end; align-items: center; gap: 4px; margin: 8px 2px -2px; font-size: 11px; color: var(--fm-text-muted); line-height: 1.4; }',
		'  .fm350-net2-table { min-width: 720px; }',
		'  .fm350-table-wrap { -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; }',
		'  .fm350-action-row { gap: 8px; }',
		'  .fm350-action-row .fm350-btn-glass, .fm350-action-row .fm350-btn-ghost { flex: 1 1 auto; min-height: 42px; }',
		'  .fm350-action-row .fm350-ctrl-status { flex: 1 1 100%; }',
		'  .fm350-cell-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }',
		'  .fm350-cell-form .fm350-glass-input { min-height: 42px; font-size: 16px !important; }',
		'  .fm350-cell-form .fm350-btn-glass, .fm350-cell-form .fm350-btn-ghost { min-height: 42px; font-size: 13px !important; padding: 8px 10px !important; }',
		'  .fm350-glass-input { max-width: 100%; }',
		'}',
		'@media (max-width: 480px) {',
		'  .fm350-glass-card { padding: 13px 12px; }',
		'  .fm350-net2-modal { padding: 16px 14px; }',
		'}'
	].join('');
	var style = E('style', { 'id': styleId }, css);
	document.head.appendChild(style);
}

/* ================================================================
 * 五、动态矢量 SVG 图标引擎 (Dynamic Animated SVGs)
 * ================================================================ */

var DYNAMIC_ICONS = {
	/* 态势雷达：旋转扫描扇面 + 呼吸同心环（无重复 gradient id） */
	radar: function(isScanning) {
		return parseSvg(
			'<svg class="fm350-svg-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor">' +
				'<circle class="fm350-svg-breathe" cx="12" cy="12" r="10" stroke-opacity="0.24" stroke-width="1.5"/>' +
				'<circle cx="12" cy="12" r="6" stroke-opacity="0.42" stroke-width="1.2"/>' +
				'<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>' +
				'<g class="' + (isScanning ? 'fm350-svg-spin-fast' : 'fm350-rot-scan') + '">' +
					'<path d="M12 12 L21 7 A10 10 0 0 0 12 2 Z" fill="currentColor" fill-opacity="0.16" stroke="none"/>' +
					'<line x1="12" y1="12" x2="21" y2="7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
				'</g>' +
			'</svg>'
		);
	},
	/* 频段载波：流动频域波浪 */
	band: function() {
		return parseSvg(
			'<svg class="fm350-svg-icon fm350-icon-band" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor">' +
				'<path class="fm350-svg-dash" d="M2 12 C 5 4, 8 4, 11 12 C 14 20, 17 20, 22 12" stroke-width="2" stroke-linecap="round" stroke-dasharray="5 3"/>' +
				'<line x1="2" y1="20" x2="22" y2="20" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.5" stroke-linecap="round"/>' +
				'<circle class="fm350-svg-glow" cx="11" cy="12" r="2" fill="currentColor" stroke="none"/>' +
			'</svg>'
		);
	},
	/* 锁小区：对焦十字与呼吸瞄准环 */
	target: function() {
		return parseSvg(
			'<svg class="fm350-svg-icon fm350-icon-target" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor">' +
				'<circle class="fm350-svg-ping" cx="12" cy="12" r="8.5" stroke-opacity="0.35" stroke-width="1.4"/>' +
				'<circle cx="12" cy="12" r="8.5" stroke-opacity="0.55" stroke-width="1.4"/>' +
				'<circle cx="12" cy="12" r="4" stroke-width="1.8"/>' +
				'<circle class="fm350-svg-breathe" cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>' +
				'<line x1="12" y1="1" x2="12" y2="5" stroke-width="1.8" stroke-linecap="round"/>' +
				'<line x1="12" y1="19" x2="12" y2="23" stroke-width="1.8" stroke-linecap="round"/>' +
				'<line x1="1" y1="12" x2="5" y2="12" stroke-width="1.8" stroke-linecap="round"/>' +
				'<line x1="19" y1="12" x2="23" y2="12" stroke-width="1.8" stroke-linecap="round"/>' +
			'</svg>'
		);
	},
	/* 网络制式齿轮：缓慢啮合旋转 */
	gear: function() {
		return parseSvg(
			'<svg class="fm350-svg-icon fm350-icon-gear" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
				'<g class="fm350-svg-spin-rev">' +
					'<circle cx="12" cy="12" r="3.2"/>' +
					'<path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9L17.3 6.7M6.7 17.3L4.9 19.1"/>' +
				'</g>' +
				'<circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>' +
			'</svg>'
		);
	}
};

/* 信号强度分级评价 */
function gradeOf(kind, v) {
	if (v == null || !isFinite(v)) return { level: 0, text: '未测量', color: '#94a3b8', cls: 'muted' };
	if (kind === 'rsrp') {
		if (v >= -85) return { level: 4, text: '极佳', color: '#10b981', cls: 'ok' };
		if (v >= -95) return { level: 3, text: '良好', color: '#059669', cls: 'ok' };
		if (v >= -105) return { level: 2, text: '中等', color: '#f59e0b', cls: 'warn' };
		if (v >= -115) return { level: 1, text: '较弱', color: '#f97316', cls: 'warn' };
		return { level: 1, text: '极弱', color: '#ef4444', cls: 'danger' };
	}
	if (kind === 'rsrq') {
		if (v >= -10) return { level: 4, text: '极佳', color: '#10b981', cls: 'ok' };
		if (v >= -15) return { level: 3, text: '良好', color: '#059669', cls: 'ok' };
		if (v >= -20) return { level: 2, text: '中等', color: '#f59e0b', cls: 'warn' };
		return { level: 1, text: '较差', color: '#ef4444', cls: 'danger' };
	}
	if (v >= 20) return { level: 4, text: '极佳', color: '#10b981', cls: 'ok' };
	if (v >= 13) return { level: 3, text: '良好', color: '#059669', cls: 'ok' };
	if (v >= 0) return { level: 2, text: '一般', color: '#f59e0b', cls: 'warn' };
	return { level: 1, text: '较差', color: '#ef4444', cls: 'danger' };
}

function signalMeter(grade) {
	var pct = [0, 25, 50, 75, 100][grade.level] || 0;
	return E('span', { 'class': 'fm350-meter', 'title': grade.text }, [
		E('i', { 'class': 'fm350-meter-fill', 'style': 'width:' + pct + '%;background:' + grade.color })
	]);
}

/* ================================================================
 * 六、二次确认模态窗
 * ================================================================ */

function confirmDanger(title, body, okText) {
	return new Promise(function(resolve) {
		var closed = false;
		var onKey = function(ev) {
			if (ev.key === 'Escape' || ev.keyCode === 27) done(false);
		};
		var done = function(v) {
			if (closed) return;
			closed = true;
			document.removeEventListener('keydown', onKey, true);
			if (mask.parentNode) mask.parentNode.removeChild(mask);
			resolve(v);
		};
		var mask = E('div', { 'class': 'fm350-net2-mask' }, [
			E('div', { 'class': 'fm350-net2-modal fm350-confirm-modal', 'role': 'dialog', 'aria-modal': 'true' }, [
				E('div', { 'class': 'fm350-confirm-head' }, [
					E('span', { 'class': 'fm350-confirm-badge' }, [ FmIcons.icon('warn', { size: 19 }) ]),
					E('h4', {}, title),
					E('button', { 'type': 'button', 'class': 'fm350-modal-x', 'title': '关闭', 'aria-label': '关闭',
						'click': function() { done(false); } }, '×')
				]),
				E('p', { 'class': 'fm350-confirm-body' }, body),
				E('div', { 'class': 'fm350-net2-modal-foot' }, [
					E('button', { 'type': 'button', 'class': 'fm350-btn-ghost', 'click': function() { done(false); } }, '取消'),
					E('button', { 'type': 'button', 'class': 'fm350-btn-glass', 'click': function() { done(true); } }, okText || '立即确认')
				])
			])
		]);
		mask.addEventListener('click', function(ev) {
			if (ev.target === mask) done(false);
		});
		document.addEventListener('keydown', onKey, true);
		document.body.appendChild(mask);
	});
}

/* ================================================================
 * 七、视图主体 Controller
 * ================================================================ */

var ACTIVE = null;

return view.extend({
	/* 非 form.Map 页面：去掉 LuCI view 基类默认挂载的 Save & Apply 页脚 */
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
	load: function() {
		return Promise.all([
			api.lock(),
			api.cell(),
			api.net(),
			api.signal()
	,
			api.cssReady(),
			api.rat()
		]);
	},

	render: function(data) {
		FmIcons.ensureCss();
		api.injectCss();
		injectTheme();
		api.injectMobileCss();

		var lockPairs = (data[0] && data[0].ok && data[0].value) || [];
		var cellPairs = (data[1] && data[1].ok && data[1].value) || [];
		var net = (data[2] && data[2].ok && data[2].value) || {};
		var sig = (data[3] && data[3].ok && data[3].value) || null;

		var initGtact = parseGtact(pickResp(lockPairs, 'AT+GTACT?'));
		var state = {
			gtact: initGtact,
			gtactSupported: parseGtactTest(pickResp(lockPairs, 'AT+GTACT=?')),
			bandLockMode: 'keep',
			bandsDirty: false,
			emm: parseEmmchlock(pickResp(lockPairs, 'AT+EMMCHLCK?')),
			cellExtra: { p2: '7', p3: '0' },
			cellExtraTouched: false,
			ratOrder: (data[5] && data[5].ok && typeof data[5].value === 'string') ? data[5].value : '',
			cells: parseGtccinfo(pickResp(cellPairs, 'AT+GTCCINFO?')),
			ca: pickResp(cellPairs, 'AT+GTCAINFO?'),
			net: net,
			history: [],
			pciChanges: 0,
			lastPci: null,
			scanning: false,
			timer: null,
			intervalMs: 0,
			sortKey: 'rsrp',
			sortDesc: true,
			filterRat: '',
			filterMinRsrp: null,
			selectedBands: gtactBandsSelection(initGtact.bands),
			cellForm: null,
			host: null
		};

		applySignal(state, sig);
		if (state.cells.serving) {
			state.lastPci = state.cells.serving.pci;
			state.history.push({
				rsrp: state.cells.serving.rsrp,
				rsrq: state.cells.serving.rsrq,
				sinr: state.cells.serving.sinr
			});
		}

		var host = E('div', { 'class': 'fm350-net2-wrap' });
		state.host = host;
		ACTIVE = state;
		renderAll(host, state);
		return host;
	},

	remove: function() {
		if (ACTIVE && ACTIVE.timer) {
			clearTimeout(ACTIVE.timer);
			ACTIVE.timer = null;
			ACTIVE.intervalMs = 0;
		}
	}
});

function applySignal(state, sig) {
	if (!sig || !state.cells.serving) return;
	var s = state.cells.serving;
	if (sig.rsrp != null) s.rsrp = sig.rsrp;
	if (sig.rsrq != null) s.rsrq = sig.rsrq;
	if (sig.sinr != null) s.sinr = sig.sinr;
	if (sig.band) {
		s.band = sig.band;
		s.bandGuessed = (typeof sig.band_source === 'string' && sig.band_source.indexOf('推算') >= 0);
	}
	if (sig.rat) s.ratName = sig.rat;
}

function renderAll(host, state) {
	while (host.firstChild) host.removeChild(host.firstChild);
	host.appendChild(buildSituation(state, host));
	host.appendChild(buildNeighbors(state, host));
	host.appendChild(buildBandLock(state, host));
	host.appendChild(buildCellLock(state, host));
	host.appendChild(buildRat(state, host));
}

/* ----------------------------------------------------------------
 * 区块一：实时锁定态势与遥测诊断
 * ---------------------------------------------------------------- */
function buildSituation(state, host) {
	var s = state.cells.serving;

	var kpiBox = function(label, val, unit, tag, extraClass) {
		return E('div', { 'class': 'fm350-kpi-box' + (extraClass ? ' ' + extraClass : '') }, [
			E('div', { 'class': 'fm350-kpi-label' }, [
				label,
				tag || ''
			]),
			E('div', { 'class': 'fm350-kpi-val' }, [
				val == null ? '—' : String(val),
				unit ? E('span', { 'class': 'u' }, unit) : ''
			])
		]);
	};

	var bandText = '—';
	if (s) bandText = s.band ? s.band + (s.bandGuessed ? ' (推算)' : '') : '未知';

	var rsrpGrade = gradeOf('rsrp', s ? s.rsrp : null);
	var rsrqGrade = gradeOf('rsrq', s ? s.rsrq : null);
	var sinrGrade = gradeOf('sinr', s ? s.sinr : null);

	var ratBadge = s ? (s.rat === 9 ? 'fm350-badge nr' : 'fm350-badge ok') : 'fm350-badge muted';
	var lockBadge = state.emm.locked ? 'fm350-badge lock' : 'fm350-badge muted';

	var kpis = [
		kpiBox('驻留网络制式', s ? s.ratName : '—', null,
			E('span', { 'class': ratBadge }, [
				E('i', { 'class': 'fm350-dot pulse' }),
				s ? (s.rat === 9 ? '5G 活跃' : '4G 活跃') : '未就绪'
			])
		),
		kpiBox('工作频段 Band', bandText, null),
		kpiBox('物理基站 PCI', s && s.pci ? s.pci : '—', null),
		kpiBox('下行载波频点', s && s.arfcn ? s.arfcn : '—', null),
		kpiBox('信号接收功率 RSRP', fmtNum(s ? s.rsrp : null, 0), 'dBm',
			E('span', { 'class': 'fm350-badge ' + rsrpGrade.cls }, rsrpGrade.text)
		),
		kpiBox('信号接收质量 RSRQ', fmtNum(s ? s.rsrq : null, 1), 'dB',
			E('span', { 'class': 'fm350-badge ' + rsrqGrade.cls }, rsrqGrade.text)
		),
		kpiBox('无线信噪比 SINR', fmtNum(s ? s.sinr : null, 1), 'dB',
			E('span', { 'class': 'fm350-badge ' + sinrGrade.cls }, sinrGrade.text)
		),
		kpiBox('小区锁定状态', gtactSummary(state.gtact), null,
			E('span', { 'class': lockBadge }, state.emm.locked ? '已物理锁定' : '自由驻留'),
			'is-wide'
		)
	];

	return E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, [
			E('h3', { 'class': 'fm350-net2-title' }, [DYNAMIC_ICONS.radar(state.scanning), '实时网络态势与射频指标']),
			E('span', { 'class': 'fm350-badge ' + (s ? 'ok' : 'muted') }, [
				E('i', { 'class': 'fm350-dot ' + (s ? 'pulse' : '') }),
				s ? '模组射频已在线' : '等待信号同步'
			])
		]),
		E('p', { 'class': 'fm350-net2-sub' },
			'毫秒级遥测模组实时射频物理层指标。所有数据由底层 AT 通道直出换算，杜绝插值造假。'),
		E('div', { 'class': 'fm350-kpi-grid' }, kpis),
		buildTrend(state),
		buildDiagnose(state)
	]);
}

/* 动态面积渐变趋势折线图 (Dynamic Gradient Area Chart) */
function buildTrend(state) {
	var pts = state.history.filter(function(h) { return h.rsrp != null; });
	if (pts.length < 2) {
		return E('div', { 'class': 'fm350-trend-container', 'style': 'text-align:center;padding:24px;font-size:12.5px;color:var(--fm-text-muted)' },
			'至少需要连续采样 2 次以绘制射频时序图。请点击下方「立即扫描」或开启自动轮询。');
	}

	var show = pts.slice(-40);
	var W = 100, H = 34;

	function yOfRsrp(v) {
		var t = (v + 125) / 65; // -125dBm 到 -60dBm
		t = Math.max(0, Math.min(1, t));
		return H - t * H;
	}

	function yOfSinr(v) {
		var t = (v + 5) / 35;   // -5dB 到 30dB
		t = Math.max(0, Math.min(1, t));
		return H - t * H;
	}

	var pathRsrp = '', areaRsrp = '';
	var pathSinr = '';

	for (var i = 0; i < show.length; i++) {
		var x = (i / (show.length - 1)) * W;
		var yR = yOfRsrp(show[i].rsrp);
		var seg = (i === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + yR.toFixed(2);
		pathRsrp += seg;
		areaRsrp += seg;

		if (show[i].sinr != null) {
			var yS = yOfSinr(show[i].sinr);
			pathSinr += (pathSinr ? ' L' : 'M') + x.toFixed(2) + ' ' + yS.toFixed(2);
		}
	}
	areaRsrp += ' L' + W + ' ' + H + ' L0 ' + H + ' Z';

	var svg = '<svg class="fm350-net2-trend" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
		'<defs>' +
			'<linearGradient id="rsrp-fill" x1="0" y1="0" x2="0" y2="1">' +
				'<stop offset="0%" stop-color="#2563eb" stop-opacity="0.35"/>' +
				'<stop offset="100%" stop-color="#2563eb" stop-opacity="0.0"/>' +
			'</linearGradient>' +
		'</defs>' +
		'<line x1="0" y1="' + yOfRsrp(-85) + '" x2="' + W + '" y2="' + yOfRsrp(-85) +
			'" stroke="#10b981" stroke-opacity=".3" stroke-width=".4" stroke-dasharray="2 2"/>' +
		'<line x1="0" y1="' + yOfRsrp(-105) + '" x2="' + W + '" y2="' + yOfRsrp(-105) +
			'" stroke="#f59e0b" stroke-opacity=".3" stroke-width=".4" stroke-dasharray="2 2"/>' +
		'<path d="' + areaRsrp + '" fill="url(#rsrp-fill)"/>' +
		'<path d="' + pathRsrp + '" fill="none" stroke="#2563eb" stroke-width="1.2" stroke-linecap="round"/>' +
		'<path d="' + pathSinr + '" fill="none" stroke="#10b981" stroke-width="1.0" stroke-linecap="round" stroke-dasharray="1 0.6"/>' +
	'</svg>';

	return E('div', { 'class': 'fm350-trend-container' }, [
		E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;' }, [
			E('span', { 'style': 'font-size:11.5px;font-weight:600;color:var(--fm-text-muted)' }, '时域射频波动曲线 (最近采样 40 点)'),
			E('div', { 'style': 'display:flex;gap:12px;font-size:11px;' }, [
				E('span', { 'style': 'color:#2563eb;font-weight:600' }, '● RSRP 强度 (dBm)'),
				E('span', { 'style': 'color:#10b981;font-weight:600' }, '■ SINR 质噪比 (dB)')
			])
		]),
		parseSvg(svg)
	]);
}

/* 诊断结论（全部使用空闲态持续微动的自绘动态 SVG，替代 emoji） */
function buildDiagnose(state) {
	var s = state.cells.serving;
	var list = [];
	function diagItem(kind, iconName, text) {
		return E('div', { 'class': 'fm350-net2-diag ' + kind }, [
			FmIcons.icon(iconName, { size: 18 }),
			E('span', {}, text)
		]);
	}

	if (!s) {
		list.push(diagItem('warn', 'info', '模组尚未捕获有效驻留小区信号，建议执行「立即扫描」。'));
		return E('div', { 'class': 'fm350-diag-grid' }, list);
	}

	if (s.rsrp != null) {
		if (s.rsrp < -110) {
			list.push(diagItem('danger', 'warn',
				'弱覆盖预警：当前 RSRP 为 ' + fmtNum(s.rsrp, 0) + ' dBm，极易发生调制降阶或掉网，建议微调天线极化方向或外接高增益天线。'));
		} else if (s.rsrp < -100) {
			list.push(diagItem('warn', 'zap',
				'覆盖边缘：信号接收功率 ' + fmtNum(s.rsrp, 0) + ' dBm，处于小区边缘盲区边缘。'));
		} else {
			list.push(diagItem('ok', 'check',
				'射频链路良好：当前物理信道信号强度充足 (' + fmtNum(s.rsrp, 0) + ' dBm)。'));
		}
	}

	var coAll = state.cells.neighbors.filter(function(n) { return n.arfcn && s.arfcn && n.arfcn === s.arfcn; });
	if (coAll.length > 0) {
		var strong = coAll.filter(function(n) { return n.rsrp != null && s.rsrp != null && n.rsrp > s.rsrp - 6; });
		if (strong.length) {
			list.push(diagItem('warn', 'zap',
				'强同频干扰源：检测到 ' + strong.length + ' 个强同频邻区信号相差不足 6 dB (最强 PCI: ' + (strong[0].pci || '—') + ' / ' + fmtNum(strong[0].rsrp, 0) + ' dBm)，可能压制下行速率，建议手动锁定至纯净 PCI。'));
		}
	}

	if (state.pciChanges >= 2) {
		list.push(diagItem('warn', 'refresh',
			'乒乓重选警报：会话期间物理基站 PCI 已发生 ' + state.pciChanges + ' 次跳变，建议进行物理小区锁定以固化路由。'));
	}

	if (state.emm.locked) {
		list.push(diagItem('ok', 'lock',
			'锁定防护生效：设备已锁定于专有物理小区，漫游及自动重选已被隔离。'));
	}

	return E('div', { 'class': 'fm350-diag-grid' }, list);
}

/* ----------------------------------------------------------------
 * 区块二：邻区扫描 (感知雷达与基站列表)
 * ---------------------------------------------------------------- */
function buildNeighbors(state, host) {
	var scanBtn = E('button', {
		'class': 'fm350-btn-glass',
		'click': function() { doScan(state, host); }
	}, [DYNAMIC_ICONS.radar(state.scanning), state.scanning ? '正在扫描基站…' : '立即全频扫描']);

	var autoSel = E('select', { 'class': 'fm350-glass-input' }, [
		E('option', { 'value': '0' }, '关闭自动扫描'),
		E('option', { 'value': '30000' }, '每 30 秒轮询'),
		E('option', { 'value': '60000' }, '每 1 分钟轮询'),
		E('option', { 'value': '300000' }, '每 5 分钟轮询')
	]);
	autoSel.value = String(state.intervalMs || 0);
	autoSel.addEventListener('change', function(ev) {
		setAutoScan(state, host, parseInt(ev.target.value, 10) || 0);
	});

	var ratSel = E('select', { 'class': 'fm350-glass-input' }, [
		E('option', { 'value': '' }, '全部制式'),
		E('option', { 'value': '9' }, '5G NR'),
		E('option', { 'value': '4' }, '4G LTE')
	]);
	ratSel.value = state.filterRat || '';
	ratSel.addEventListener('change', function(ev) {
		state.filterRat = ev.target.value;
		refreshTable(state, host);
	});

	var minSel = E('select', { 'class': 'fm350-glass-input' }, [
		E('option', { 'value': '' }, '所有信号强度'),
		E('option', { 'value': '-85' }, '≥ -85 dBm (极佳)'),
		E('option', { 'value': '-95' }, '≥ -95 dBm (良)'),
		E('option', { 'value': '-105' }, '≥ -105 dBm (中等)')
	]);
	minSel.value = (state.filterMinRsrp == null) ? '' : String(state.filterMinRsrp);
	minSel.addEventListener('change', function(ev) {
		state.filterMinRsrp = ev.target.value === '' ? null : parseInt(ev.target.value, 10);
		refreshTable(state, host);
	});

	function sortTh(key, label) {
			return E('th', { 'data-key': key, 'tabindex': '0', 'role': 'button', 'aria-label': '按' + label + '排序' }, [
				E('span', { 'class': 'fm-th-inner' }, [ E('span', {}, label), FmIcons.icon('sort', { size: 14, cls: 'fm-ico-sort' }) ])
			]);
		}
		function syncSortIcons() {
			for (var i = 0; i < ths.length; i++) {
				var k = ths[i].getAttribute('data-key');
				var svg = ths[i].querySelector('.fm-ico-sort');
				if (svg) svg.setAttribute('data-sort', state.sortKey === k ? (state.sortDesc ? 'desc' : 'asc') : 'none');
			}
		}
		var tbody = E('tbody');
		var table = E('table', { 'class': 'fm350-net2-table' }, [
		E('thead', {}, [E('tr', {}, [
			E('th', {}, '基站属性'),
			E('th', {}, '制式'),
			E('th', {}, '频段'),
			sortTh('arfcn', '频点 ARFCN'),
			sortTh('pci', '物理小区 PCI'),
			E('th', {}, '基站标识 ECI/NCI'),
			sortTh('rsrp', 'RSRP 强度'),
			sortTh('rsrq', 'RSRQ 质量'),
			sortTh('sinr', 'SINR 信噪比'),
			E('th', { 'style': 'text-align:right' }, '快捷操作')
		])]),
		tbody
	]);

	var ths = table.querySelectorAll('th[data-key]');
	for (var i = 0; i < ths.length; i++) {
		(function(th) {
			th.addEventListener('click', function() {
					var k = th.getAttribute('data-key');
					if (state.sortKey === k) state.sortDesc = !state.sortDesc;
					else { state.sortKey = k; state.sortDesc = true; }
					syncSortIcons();
					refreshTable(state, host);
				});
				th.addEventListener('keydown', function(ev) {
					if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); th.click(); }
				});
			})(ths[i]);
		}
		syncSortIcons();

	state.tbody = tbody;

	var card = E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, [
			E('h3', { 'class': 'fm350-net2-title' }, [DYNAMIC_ICONS.radar(state.scanning), '周边基站感知与邻区扫描']),
			E('span', { 'class': 'fm350-badge ok' }, 'GTCCINFO 引擎')
		]),
		E('p', { 'class': 'fm350-net2-sub' },
			'监听当前地理位置下空口下行同步信令。支持点击表头多维排序，无感静默扫描不中断当前链路。'),
		E('div', { 'class': 'fm350-neighbor-toolbar' }, [
			scanBtn,
			E('label', { 'class': 'fm350-control-field' }, [
				E('span', { 'class': 'fm350-control-label' }, '自动轮询'),
				autoSel
			]),
			E('label', { 'class': 'fm350-control-field' }, [
				E('span', { 'class': 'fm350-control-label' }, '制式过滤'),
				ratSel
			]),
			E('label', { 'class': 'fm350-control-field' }, [
				E('span', { 'class': 'fm350-control-label' }, '信号阈值'),
				minSel
			])
		]),
		E('div', { 'class': 'fm350-table-scroll-hint' }, '← 左右滑动查看全部列 →'),
		E('div', { 'class': 'fm350-table-wrap' }, table)
	]);

	refreshTable(state, host);
	return card;
}

function refreshTable(state, host) {
	var tbody = state.tbody;
	if (!tbody) return;
	while (tbody.firstChild) tbody.removeChild(tbody.firstChild);

	var list = state.cells.neighbors.slice();
	if (state.cells.serving) list.unshift(state.cells.serving);

	if (state.filterRat) {
		list = list.filter(function(c) { return String(c.rat) === state.filterRat; });
	}
	if (state.filterMinRsrp != null) {
		list = list.filter(function(c) { return c.rsrp != null && c.rsrp >= state.filterMinRsrp; });
	}

	var key = state.sortKey || 'rsrp';
	var numeric = (key === 'arfcn' || key === 'pci');
	list.sort(function(a, b) {
		var va = a[key], vb = b[key];
		if (numeric) {
			va = (va === '' || va == null) ? null : parseInt(va, 10);
			vb = (vb === '' || vb == null) ? null : parseInt(vb, 10);
		}
		if (va == null && vb == null) return 0;
		if (va == null) return 1;
		if (vb == null) return -1;
		if (typeof va === 'string') return state.sortDesc ? vb.localeCompare(va) : va.localeCompare(vb);
		return state.sortDesc ? vb - va : va - vb;
	});

	if (!list.length) {
		tbody.appendChild(E('tr', {}, [
			E('td', { 'colspan': '10', 'style': 'text-align:center;padding:26px;color:var(--fm-text-muted)' },
				'未检索到匹配的基站。请尝试重置筛选或执行立即扫描。')
		]));
		return;
	}

	list.forEach(function(c) {
		var g = gradeOf('rsrp', c.rsrp);
		var gq = gradeOf('rsrq', c.rsrq);
		var gs = gradeOf('sinr', c.sinr);
		var cls = [];
		if (c.serving) cls.push('serving');
		if (c.rsrp == null) cls.push('muted');

		var action = '';
		if (!c.serving && c.pci) {
			action = E('button', {
				'class': 'fm350-btn-ghost',
				'style': 'padding:3px 10px!important;font-size:12px!important;',
				'click': function() { quickLockPci(state, host, c); }
			}, '锁定本小区');
		} else if (c.serving) {
			action = E('span', { 'class': 'fm350-badge lock' }, '当前主驻留');
		}

		tbody.appendChild(E('tr', { 'class': cls.join(' ') }, [
			E('td', {}, [
				c.serving ? E('span', { 'class': 'fm350-badge ok' }, '服务小区') : E('span', { 'class': 'fm350-badge muted' }, '邻近候选'),
				/* layoutOk=false 表示该行字段数与手册布局不符，数据不可信，显式标注 */
				c.layoutOk === false ? E('span', { 'class': 'fm350-badge warn' }, '布局异常') : ''
			]),
			E('td', {}, E('span', { 'class': c.rat === 9 ? 'fm350-badge nr' : 'fm350-badge ok' }, c.ratName)),
			E('td', {}, c.band ? (c.band + (c.bandGuessed ? ' (推算)' : '')) : '—'),
			E('td', { 'style': 'font-family:monospace;font-weight:600;' }, c.arfcn || '—'),
			E('td', { 'style': 'font-family:monospace;font-weight:600;' }, c.pci || '—'),
			E('td', { 'style': 'font-family:monospace;font-size:12px;' }, (c.cellId && c.cellId.indexOf('FFFF') < 0) ? c.cellId : '—'),
			E('td', {}, [signalMeter(g), fmtNum(c.rsrp, 0, 'dBm')]),
			E('td', {}, [signalMeter(gq), fmtNum(c.rsrq, 1, 'dB')]),
			E('td', {}, [signalMeter(gs), fmtNum(c.sinr, 1, 'dB')]),
			E('td', { 'style': 'text-align:right' }, action || '—')
		]));
	});
}

function doScan(state, host) {
	if (state.scanning) return;
	state.scanning = true;
	renderAll(host, state);

	return Promise.all([api.cell(), api.lock(), api.signal(), api.rat()]).then(function(r) {
		var cellPairs = (r[0] && r[0].ok && r[0].value) || [];
		var lockPairs = (r[1] && r[1].ok && r[1].value) || [];
		var sig = (r[2] && r[2].ok && r[2].value) || null;
		if (r[3] && r[3].ok && typeof r[3].value === 'string') state.ratOrder = r[3].value;
		state.cells = parseGtccinfo(pickResp(cellPairs, 'AT+GTCCINFO?'));
		state.ca = pickResp(cellPairs, 'AT+GTCAINFO?');
		state.gtact = parseGtact(pickResp(lockPairs, 'AT+GTACT?'));
		var suppText = pickResp(lockPairs, 'AT+GTACT=?');
		if (suppText) state.gtactSupported = parseGtactTest(suppText);
		// 用户未手动改动勾选时，跟随当前生效锁定同步；手动改过后不覆盖用户选择
		if (!state.bandsDirty) state.selectedBands = gtactBandsSelection(state.gtact.bands);
		state.emm = parseEmmchlock(pickResp(lockPairs, 'AT+EMMCHLCK?'));
		applySignal(state, sig);

		if (state.cells.serving) {
			var s = state.cells.serving;
			state.history.push({ rsrp: s.rsrp, rsrq: s.rsrq, sinr: s.sinr });
			if (state.history.length > 40) state.history.shift();
			if (state.lastPci != null && s.pci !== state.lastPci) state.pciChanges++;
			state.lastPci = s.pci;
		}
		state.scanning = false;
		renderAll(host, state);
	}).catch(function(e) {
		state.scanning = false;
		renderAll(host, state);
		ui.addNotification(null, E('p', '射频扫描失败：' + (e && e.message ? e.message : '未知错误')), 'danger');
	});
}

function setAutoScan(state, host, ms) {
	if (state.timer) { clearTimeout(state.timer); state.timer = null; }
	state.intervalMs = ms;
	if (!ms) return;
	var alive = function() { return !!(state.host && document.body.contains(state.host)); };
	var tick = function() {
		if (!alive()) { state.timer = null; return; }
		Promise.resolve(doScan(state, host)).then(function() {
			if (!alive()) { state.timer = null; return; }
			state.timer = setTimeout(tick, ms);
		});
	};
	state.timer = setTimeout(tick, ms);
}

/* ----------------------------------------------------------------
 * 区块三：锁频段 (Frequency Band Lock)
 * ---------------------------------------------------------------- */
function buildBandLock(state, host) {
	/* 矩阵候选优先取 `AT+GTACT=?` 的模组支持频段全集（解析在 parseGtactTest），
	 * 并并入 `AT+GTACT?` 回显的当前已锁频段，避免「锁了子集后矩阵只剩子集、
	 * 无法勾选子集外频段扩选」的死锁。回显中的 1..10 是 <umts_band>（见 gtactBandKind）。 */
	var lockedCodes = state.gtact.bands || [];
	var lockedSet = gtactBandsSelection(lockedCodes);
	var groups = { lte: [], nr: [], umts: [] };
	var seen = {};

	function pushCandidate(b) {
		b = parseInt(b, 10);
		if (!isFinite(b) || b === 0 || seen[b]) return; // 0 = 自动选频不放进手动矩阵
		seen[b] = true;
		var kind = gtactBandKind(b);
		if (kind === 'nr' || kind === 'lte' || kind === 'umts') groups[kind].push(b);
	}
	if (state.gtactSupported && state.gtactSupported.all && state.gtactSupported.all.length) {
		(state.gtactSupported.all || []).forEach(pushCandidate);
	}
	lockedCodes.forEach(pushCandidate);
	Object.keys(groups).forEach(function(k) {
		groups[k].sort(function(a, b) { return a - b; });
	});

	function chipRow(list, dotColor) {
		if (!list.length) return E('div', { 'class': 'fm350-net2-sub' }, '模组未上报此类可用频段。');
		return E('div', { 'class': 'fm350-chips-flex' }, list.map(function(b) {
			var on = !!state.selectedBands[b];
			var isLocked = !!lockedSet[b];
			var diff = null;
			if (on && !isLocked) diff = '将新增';
			else if (!on && isLocked) diff = '将移除';
			var kids = [
				E('i', { 'class': 'fm350-dot', 'style': 'background:' + (on ? '#fff' : dotColor) }),
				gtactBandLabel(b)
			];
			if (diff) {
				kids.push(E('small', {
					'style': 'margin-left:4px;font-size:10px;opacity:.85;font-weight:600;'
				}, '(' + diff + ')'));
			}
			return E('span', {
				'class': 'fm350-net2-chip' + (on ? ' on' : ''),
				'title': '当前生效中：' + (isLocked ? '是' : '否') + '；点击切换勾选，点「应用勾选的频段」后下发',
				'click': function() {
					state.bandsDirty = true;
					if (state.selectedBands[b]) delete state.selectedBands[b];
					else state.selectedBands[b] = true;
					renderAll(host, state);
				}
			}, kids);
		}));
	}

	var selCount = Object.keys(state.selectedBands).length;

	var modeSelect = E('select', {
		'class': 'fm350-glass-input',
		'style': 'max-width:460px;height:auto;padding:7px 10px;font-size:12px;',
		'title': '保持当前制式：仅改勾选频段的频段表，不改变当前 4G/5G 制式模式；收敛制式：按勾选频段推导 rat',
		'change': function(ev) { state.bandLockMode = ev.target.value; }
	}, [
		E('option', { 'value': 'keep' },
			'保持当前 RAT 模式（推荐：只改勾选制式的频段，不动当前制式切换）'),
		E('option', { 'value': 'auto' },
			'按勾选频段推导并切换 RAT（只勾 4G → 仅 4G，会改变制式模式）')
	]);
	modeSelect.value = state.bandLockMode || 'keep';

	var applyBtn = E('button', {
		'class': 'fm350-btn-glass',
		'click': function() {
			var codes = Object.keys(state.selectedBands).map(Number);
			var built = buildGtactBandArgs(codes, state.bandLockMode, state.gtact.mode, state.gtact.pref);
			if (!built.ok) {
				ui.addNotification(null, E('p', built.error), 'warning');
				return;
			}
			applyLockBand(state, host, built.args,
				'即将下发 AT+GTACT=' + built.args + '（' + built.desc + '）');
		}
	}, '应用勾选的频段');

	var presetRow = E('div', { 'class': 'fm350-chips-flex' },
		BAND_PRESETS.map(function(p) {
			return E('button', {
				'type': 'button',
				'class': 'fm350-net2-chip preset',
				'title': p.hint + '（预设参数：' + p.args + '）',
				'click': function() {
					if (p.id === 'auto') {
						applyLockBand(state, host, p.args, '即将恢复默认：下发 AT+GTACT=' + p.args + '（三模 + <Band>=0 显式恢复全频段自动选频）');
					} else {
						applyLockBand(state, host, p.args,
							'即将下发 AT+GTACT=' + p.args + ' 应用「' + p.label + '」预设：' + p.hint);
					}
				}
			}, [ FmIcons.icon('zap', { size: 15 }), E('span', {}, p.label) ]);
		})
	);

	return E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, [
			E('h3', { 'class': 'fm350-net2-title' }, [DYNAMIC_ICONS.band(), '工作频段限定与锁定 (Band Lock)']),
			E('span', { 'class': 'fm350-badge lock' }, '当前：' + gtactSummary(state.gtact))
		]),
		E('p', { 'class': 'fm350-net2-sub' },
			'限定允许驻留的频段白名单（不是锁具体频点/小区，那请用下方「锁小区」）。频段表按制式分桶（手册 Note 5）：只勾 5G 频段只收敛 5G 频段表，4G/3G 桶保持原样；若要彻底只用 5G，请在上方「蜂窝制式首选项」选「仅 5G」。矩阵取模组支持全集（AT+GTACT=?），括号预览「将新增 / 将移除」。全部不勾选后点「应用」= 下发 Band=0 清掉频段锁。'),
		E('div', { 'style': 'margin-bottom:14px;' }, [
			E('div', { 'style': 'font-size:12px;font-weight:600;margin-bottom:8px;color:var(--fm-text-muted)' }, '常用一键预设:'),
			presetRow
		]),
		E('div', { 'class': 'fm350-band-group' }, [
			E('div', { 'class': 'fm350-band-title' }, [ E('i', { 'class': 'fm350-band-dot', 'style': 'background:#7c3aed' }), '5G NR 频段矩阵' ]),
			chipRow(groups.nr, '#7c3aed')
		]),
		E('div', { 'class': 'fm350-band-group' }, [
			E('div', { 'class': 'fm350-band-title' }, [ E('i', { 'class': 'fm350-band-dot', 'style': 'background:#d97706' }), '3G UMTS 频段矩阵' ]),
			chipRow(groups.umts, '#d97706')
		]),
		E('div', { 'class': 'fm350-band-group' }, [
			E('div', { 'class': 'fm350-band-title' }, [ E('i', { 'class': 'fm350-band-dot', 'style': 'background:#2563eb' }), '4G LTE 频段矩阵' ]),
			chipRow(groups.lte, '#2563eb')
		]),
		E('div', { 'class': 'fm350-action-row', 'style': 'flex-wrap:wrap;gap:8px;align-items:center;' }, [
			modeSelect,
			applyBtn,
			E('button', {
				'class': 'fm350-btn-ghost',
				'title': '放弃未下发的勾选改动，重新按模组当前已锁频段勾选',
				'click': function() {
					state.bandsDirty = false;
					state.selectedBands = gtactBandsSelection(state.gtact.bands);
					renderAll(host, state);
				}
			}, '按当前已锁勾选'),
			E('button', {
				'class': 'fm350-btn-ghost',
				'title': '清空勾选后点「应用勾选的频段」即下发 <Band>=0 恢复自动选频（清锁）',
				'click': function() { state.bandsDirty = true; state.selectedBands = {}; renderAll(host, state); }
			}, '清空勾选'),
			E('span', { 'class': 'fm350-ctrl-status' }, '已勾选 ' + selCount + ' / 当前已锁 ' + lockedCodes.length + ' 个频段')
		])
	]);
}

/* ----------------------------------------------------------------
 * 区块四：锁小区 (Cell & PCI Lock)
 * ---------------------------------------------------------------- */
function buildCellLock(state, host) {
	var s = state.cells.serving;
	var derivedP2 = s ? emmchlockP2ForGtccRat(s.rat) : null;
	if (!state.cellForm) {
		state.cellForm = { pci: s ? (s.pci || '') : '', arfcn: s ? (s.arfcn || '') : '' };
	}
	if (!state.cellExtra) state.cellExtra = { p2: '7', p3: '0' };
	var ex = state.cellExtra;
	// 未手动改过 p2 时自动跟随服务小区制式（LTE → 7，UMTS → 2），避免用默认 0 去锁 LTE 而无效
	if (!state.cellExtraTouched && derivedP2) ex.p2 = derivedP2;
	// 若当前已有锁定目标且用户未填表单，优先回填已锁参数便于查看/微调
	if (state.emm.locked && state.emm.pci && !state.cellForm.pci) {
		state.cellForm.pci = state.emm.pci;
		state.cellForm.arfcn = state.emm.arfcn || state.cellForm.arfcn;
	}

	function extraSelect(key, values, tip, labelMap) {
		var sel = E('select', {
			'class': 'fm350-glass-input',
			'title': tip,
			'change': function(ev) {
				ex[key] = ev.target.value;
				state.cellExtraTouched = true;
			}
		}, values.map(function(v) {
			var label = labelMap && labelMap[v] ? (v + ' — ' + labelMap[v]) : String(v);
			return E('option', { 'value': String(v) }, label);
		}));
		sel.value = String(ex[key]);
		return sel;
	}

	var pciInput = E('input', {
		'type': 'text', 'class': 'fm350-glass-input', 'inputmode': 'numeric',
		'placeholder': 'PCI (实测 0~' + EMMCHLCK_LIMITS.pciMax + ')'
	});
	var arfcnInput = E('input', {
		'type': 'text', 'class': 'fm350-glass-input', 'inputmode': 'numeric',
		'placeholder': '频点 (实测 0~' + EMMCHLCK_LIMITS.arfcnMax + ')'
	});
	pciInput.value = state.cellForm.pci;
	arfcnInput.value = state.cellForm.arfcn;
	pciInput.addEventListener('input', function() { state.cellForm.pci = pciInput.value; });
	arfcnInput.addEventListener('input', function() { state.cellForm.arfcn = arfcnInput.value; });

	var fillServingBtn = E('button', {
		'class': 'fm350-btn-ghost',
		'type': 'button',
		'click': function() {
			if (!state.cells.serving) {
				ui.addNotification(null, E('p', '当前未读取到服务小区信息，请先扫描邻区'), 'warning');
				return;
			}
			var cs = state.cells.serving;
			var p2 = emmchlockP2ForGtccRat(cs.rat);
			if (!p2) {
				ui.addNotification(null, E('p', '当前服务小区不是 GSM/UMTS/LTE（可能是 NR 直驻小区），本锁小区命令不支持 NR PCI/ARFCN，请改用频段锁定'), 'warning');
				return;
			}
			state.cellForm.pci = String(cs.pci || '');
			state.cellForm.arfcn = String(cs.arfcn || '');
			ex.p2 = p2;
			state.cellExtraTouched = true;
			renderAll(host, state);
		}
	}, '填入当前服务小区');

	var unlockBtn = E('button', {
		'class': 'fm350-btn-ghost',
		'type': 'button',
		'click': function() {
			applyLockCell(state, host, '0', '即将解除物理小区锁定（AT+EMMCHLCK=0），恢复基站漫游自治');
		}
	}, '解除小区锁定');

	var curBadgeText = state.emm.locked
		? (state.emm.pci ? ('当前已锁定：' + state.emm.arfcn + ' / PCI ' + state.emm.pci) : '当前已物理锁定')
		: '当前未锁小区';

	return E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, [
			E('h3', { 'class': 'fm350-net2-title' }, [DYNAMIC_ICONS.target(), '物理小区锁定 (Cell Lock / PCI)']),
			state.emm.locked ? E('span', { 'class': 'fm350-badge lock' }, [ FmIcons.icon('lock', { size: 13 }), E('span', {}, curBadgeText) ]) : E('span', { 'class': 'fm350-badge muted' }, [ FmIcons.icon('unlock', { size: 13 }), E('span', {}, curBadgeText) ])
		]),
		E('p', { 'class': 'fm350-net2-sub' },
			'在线直发 AT+EMMCHLCK（不重启射频），后端下发后自动回读核对是否锁上。'
			+ '第 2 位 p2 为小区制式：7 = LTE(4G)、2 = UMTS(3G)、0 = GSM(2G)；p3 默认 0。'),
		E('p', { 'class': 'fm350-net2-sub' },
			'注意：实机 =? 实测频点上限 ' + EMMCHLCK_LIMITS.arfcnMax + '、PCI 上限 ' + EMMCHLCK_LIMITS.pciMax
			+ '，仅覆盖 GSM/UMTS/LTE 小区；NR-ARFCN 与大于 511 的 PCI 无法通过本命令锁定（请用上方频段锁定限定 5G 频段，或锁 4G 锚点小区）。'),
		E('p', { 'class': 'fm350-net2-sub', 'style': 'font-family:monospace;font-size:12px;' },
			'当前模组回显：' + (state.emm.raw ? '+EMMCHLCK: ' + state.emm.raw : '未读到（模组离线或查询失败）')),
		E('div', { 'class': 'fm350-cell-form', 'style': 'flex-wrap:wrap;' }, [
			E('label', { 'class': 'fm350-field' }, [
				E('span', { 'class': 'fm350-field-label' }, '物理小区标识 PCI (0~' + EMMCHLCK_LIMITS.pciMax + ')'),
				pciInput
			]),
			E('label', { 'class': 'fm350-field' }, [
				E('span', { 'class': 'fm350-field-label' }, '下行频点 ARFCN (0~' + EMMCHLCK_LIMITS.arfcnMax + ')'),
				arfcnInput
			]),
			E('label', { 'class': 'fm350-field' }, [
				E('span', { 'class': 'fm350-field-label' }, '小区制式 p2（按目标小区选）'),
				extraSelect('p2', EMMCHLCK_LIMITS.p2, 'p2 为 3GPP AcT 制式：0=GSM、2=UMTS、7=LTE（实机 =? 枚举 (0,2,7)，锁 4G 小区必须选 7）', EMMCHLCK_P2_NAMES)
			]),
			E('label', { 'class': 'fm350-field' }, [
				E('span', { 'class': 'fm350-field-label' }, '锁定参数 p3（默认 0）'),
				extraSelect('p3', EMMCHLCK_LIMITS.p3, '实机 AT+EMMCHLCK=? 第 3 组枚举 (0,1)，默认 0 已在实机验证生效')
			]),
			E('button', {
				'class': 'fm350-btn-glass',
				'type': 'button',
				'click': function() {
					var pci = (pciInput.value || '').trim();
					var arfcn = (arfcnInput.value || '').trim();
					var v = validateEmmchlockCell(pci, arfcn, ex.p2, ex.p3, state.cells);
					if (v.error) { ui.addNotification(null, E('p', v.error), 'warning'); return; }
					var args = buildEmmchlockArgs(ex.p2, ex.p3, arfcn, pci);
					var desc = '即将下发 AT+EMMCHLCK=' + args + '（锁定 ' + (EMMCHLCK_P2_NAMES[Number(ex.p2)] || ex.p2) + ' 频点 ' + arfcn + '、PCI ' + pci + '）';
					if (v.warning) desc += '。警告：' + v.warning;
					applyLockCell(state, host, args, desc);
				}
			}, '锁定此小区'),
			fillServingBtn,
			unlockBtn
		])
	]);
}

/* ----------------------------------------------------------------
 * 区块五：网络制式锁定
 * ---------------------------------------------------------------- */

/* 制式锁定状态的完整文字：除了 <rat>，把手册 §11.1.14 的
 * <PreferredAct1>/<PreferredAct2> 一并说出来。
 *
 * 这两个位置参数决定了多模并存时的**驻留优先顺序**（手册 RAT Combination
 * Table），旧版完全不展示，用户看到「三模全开」却不知道其实 NR 优先。 */
function gtactSummary(g) {
	var label = (g && g.modeLabel) || '未知';
	if (!g || !g.prefNames || !g.prefNames.length) return label;
	return label + '·' + g.prefNames.join(' > ');
}

function buildRat(state, host) {
	var cur = state.gtact.mode;
	var modeBtns = Object.keys(GTACT_MODE).map(function(k) {
		var info = GTACT_MODE[k];
		var isCur = String(cur) === String(k);
		return E('button', {
				'type': 'button',
				'class': 'fm350-net2-chip' + (isCur ? ' on' : ''),
				'title': info.desc + '（AT+GTACT 在线切换，后端回读核对）',
				'aria-pressed': isCur ? 'true' : 'false',
				'click': function() {
					if (isCur) return;
					applyRat(state, host, k, '即将切换网络制式为「' + info.label + '」');
				}
			}, [
				E('span', { 'class': 'fm350-dot', 'style': 'background:' + (isCur ? '#fff' : '#059669') }),
				E('span', {}, info.label)
			]);
	});

	/* +EPRATL 优先顺序（手册 §11.1.13：2=UMTS、4=LTE、128=NR，编码与 GTACT 不同） */
	var epr = parseEpratl(state.ratOrder);
	var eprName = { 128: '5G NR', 4: '4G LTE', 2: '3G UMTS' };
	var eprText = epr.length ? epr.map(function(c) { return eprName[c] || String(c); }).join(' > ') : (state.ratOrder ? '模组自动（未设优先列表）' : '读取中…');
	var orderPresets = [
		{ label: '5G > 4G > 3G', order: '128,4,2' },
		{ label: '4G > 5G > 3G', order: '4,128,2' },
		{ label: '4G > 3G（无 5G 优先）', order: '4,2' },
		{ label: '清除优先级（自动）', order: '0' }
	];
	var orderBtns = orderPresets.map(function(o) {
		return E('button', {
			'type': 'button',
			'class': 'fm350-net2-chip preset',
			'title': '下发 AT+EPRATL 优先顺序（编码 ' + o.order + '），不重启射频、不切换当前 GTACT 模式',
			'click': function() { applyRatOrder(state, host, o.order, o.label); }
		}, o.label);
	});

	return E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, [
			E('h3', { 'class': 'fm350-net2-title' }, [DYNAMIC_ICONS.gear(), '蜂窝制式首选项 (RAT Mode)']),
			E('span', { 'class': 'fm350-badge ok' }, gtactSummary(state.gtact))
		]),
		E('p', { 'class': 'fm350-net2-sub' },
			'通过 AT+GTACT 在线直发切换允许驻留的制式组合（手册 Effect Immediately=Yes，无需 CFUN 下电重启），'
			+ '后端下发后立即回读核对。切换制式后模组重新选网通常需 5~20 秒。'),
		E('div', { 'class': 'fm350-chips-flex' }, modeBtns),
		E('div', { 'style': 'margin-top:16px;border-top:1px solid rgba(0,0,0,.06);padding-top:12px;' }, [
			E('div', { 'style': 'font-size:12px;font-weight:600;margin-bottom:6px;color:var(--fm-text-muted)' },
				'制式优先顺序（+EPRATL）：' + eprText),
			E('div', { 'class': 'fm350-chips-flex' }, orderBtns)
		])
	]);
}

/* ================================================================
 * 八、指令下发与安全反馈
 * ================================================================ */

function applyOp(state, host, dangerText, runFn, okMsg) {
	return confirmDanger('射频配置安全确认',
		dangerText + '。指令在线下发并由后端回读核对（不会下电重启模组）；若涉及制式或小区驻留变化，重新选网期间蜂窝连接可能短暂中断约 5~20 秒，确认继续？',
		'立即执行').then(function(yes) {
		if (!yes) return null;
		ui.addNotification(null, E('p', '指令正在在线下发并回读校验，请稍候…'), 'info');
		return runFn().then(function(res) {
			api.notify(res, okMsg);
			if (!res || !res.ok) return null;
			// 重选网期间紧跟查询容易拿到过渡态；分 6s / 20s 两次补扫（含页面存活与在途检查）
			state.bandsDirty = false;
			[6000, 20000].forEach(function(delay) {
				setTimeout(function() {
					if (state.host && document.body.contains(state.host) && !state.scanning) doScan(state, host);
				}, delay);
			});
			return null;
		});
	});
}

function applyLockBand(state, host, args, desc) {
	return applyOp(state, host, desc, function() {
		return api.lockBand(args);
	}, '频段/制式规则已下发并经模组回读确认');
}

function applyLockCell(state, host, args, desc) {
	return applyOp(state, host, desc, function() {
		return api.lockCell(args);
	}, '小区锁定配置已下发并经模组回读确认');
}

/** 制式码 1/2/4/10/14/16/17/20 属于 AT+GTACT（后端走 lock/band 在线原子下发）；
 * 三模显式带 6,3（NR>LTE>UMTS 合法组合），避免裸发 20 后优先位为空。 */
function applyRat(state, host, mode, desc) {
	var args = (String(mode) === '20') ? '20,6,3' : String(mode);
	return applyOp(state, host, desc, function() {
		return api.lockBand(args);
	}, '网络制式已切换并确认生效');
}

/** 制式优先顺序（+EPRATL，编码 2/4/128，与 GTACT 编码不同） */
function applyRatOrder(state, host, order, label) {
	ui.addNotification(null, E('p', '正在下发 +EPRATL 优先顺序：' + label + '…'), 'info');
	return api.rat(order).then(function(res) {
		api.notify(res, '制式优先顺序（EPRATL）已更新：' + label);
		if (res && res.ok) {
			return doScan(state, host);
		}
		return null;
	});
}

function quickLockPci(state, host, cell) {
	var p2 = emmchlockP2ForGtccRat(cell.rat);
	if (!p2) {
		ui.addNotification(null, E('p', '该小区不是 GSM/UMTS/LTE 制式（NR 小区超出 EMMCHLCK 频点/PCI 范围与 p2 枚举），请改用上方「工作频段锁定」限定 NR 频段。'), 'warning');
		return Promise.resolve();
	}
	var ex = state.cellExtra || { p3: '0' };
	var p3 = ex.p3 || '0';
	var v = validateEmmchlockCell(cell.pci, cell.arfcn, p2, p3, null);
	if (v.error) {
		ui.addNotification(null, E('p', '该邻区无法用小区锁定下发：' + v.error), 'warning');
		return Promise.resolve();
	}
	var args = buildEmmchlockArgs(p2, p3, cell.arfcn, cell.pci);
	var desc = '即将下发 AT+EMMCHLCK=' + args + ' 锁定 ' + (EMMCHLCK_P2_NAMES[Number(p2)] || p2) +
		' 小区（频点 ' + cell.arfcn + '、PCI ' + cell.pci + '，强度 ' + fmtNum(cell.rsrp, 0, 'dBm') + '）';
	return applyLockCell(state, host, args, desc);
}
