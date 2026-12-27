'use strict';
'require view';
'require ui';
'require fm350.api as api';
'require fm350.icons as FmIcons';

/* 常用指令分组与快捷入口（均为只读或安全查询操作） */
var PRESET_GROUPS = [
	{
		group: _('基础信息'),
		items: [
			{ label: _('模组信息'), cmd: 'ATI' },
			{ label: _('USB 模式'), cmd: 'AT+GTUSBMODE?' },
			/* 手册 18.3 仅定义写形式 `+GTSENRDTEMP=<sensor_id>`，无 `?` 读形式；
			   发 `AT+GTSENRDTEMP?` 会返回 +CME ERROR: phone failure。
			   <sensor_id> = 0 表示一次返回全部传感器读数。 */
			{ label: _('模组温度'), cmd: 'AT+GTSENRDTEMP=0' },
			{ label: _('读取 IMEI (只读)'), cmd: 'AT+EGMREXT=0,7' },
			/* 手册 §3.15：读形式就是 `+SIMTYPE?`，回 `+SIMTYPE: <value>`。 */
			{ label: _('SIM 卡类型'), cmd: 'AT+SIMTYPE?' },
			/* 手册 §3.10：执行形式与读形式等价，回 `+CNUM: [<alpha>],<number>,<type>…`。
			   未写卡时可能直接回 ERROR，属正常现象。 */
			{ label: _('本机号码 (MSISDN)'), cmd: 'AT+CNUM' },
			/* 手册 §3.20：一次回 AP 与 MD 两条基线版本，报障时必附。 */
			{ label: _('基线版本 (AP/MD)'), cmd: 'AT+GTBASELINEVER?' }
		]
	},
	{
		/* 本组全部为只读查询（`AT+GTZONERDMAXTEMP=0` 虽带 `=`，但语义上
		   与已在用的 `AT+GTSENRDTEMP=0` 同类，是「读全部」而不是写配置），
		   用于拨号失败 / 脱网 / 限速类问题的第一轮定位。 */
		group: _('诊断与排障'),
		items: [
			/* 手册 §20.1.2：执行形式，回 `+CEER: <category>[,<cause>,<description>]`。
			   拨号失败时这是**最有价值的单条命令** —— +CME ERROR 往往只给
			   「phone failure」，而 CEER 能给出网络侧拒绍的具体原因码。 */
			{ label: _('扩展错误报告 (拨号失败根因)'), cmd: 'AT+CEER' },
			/* 手册 §12.2.2：`+CGATT: <state>`，0 = 未附着、1 = 已附着。
			   未附着时 PDP 激活必然失败，应先查这一条。 */
			{ label: _('分组域附着状态'), cmd: 'AT+CGATT?' },
			/* 手册 §11.1.9：`+CEMODE: <mode>`，UE 的 EPS 工作模式。 */
			{ label: _('EPS 工作模式'), cmd: 'AT+CEMODE?' },
			/* 手册 §11.1.11：`+ERAT:<Act>,<GPRS status>,<RAT mode>,<prefer_rat>`。
			   注意：手册明写 `<prefer_rat>` 为 **ignore（3GPP RAT 下被丢弃）**，
			   不能用它验证 AT+EPRATL 的优先制式是否生效（生效值请读 AT+EPRATL?）；
			   本命令只能看到 <RAT mode> 反映的当前 RAT 模式配置。 */
			{ label: _('当前 RAT 模式与 GPRS 状态'), cmd: 'AT+ERAT?' },
			/* 手册 §18.4：`=<zone_id>`，0 = 一次回全部五个热区
			   （1 CPU、2 PA1、3 PA2、4 Transceiver、5 PMIC）的历史最高温。
			   与 AT+GTSENRDTEMP=0（瞬时温度）互补，降频/限速排障必看。 */
			{ label: _('热区历史最高温'), cmd: 'AT+GTZONERDMAXTEMP=0' }
		]
	},
	{
		group: _('网络与注册'),
		items: [
			{ label: _('信号强度'), cmd: 'AT+CSQ' },
			{ label: _('扩展信号'), cmd: 'AT+CESQ' },
			{ label: _('网络注册'), cmd: 'AT+CEREG?' },
			{ label: _('运营商查询'), cmd: 'AT+COPS?' }
		]
	},
	{
		group: _('PDP 与路由'),
		items: [
			{ label: _('PDP 上下文'), cmd: 'AT+CGDCONT?' },
			{ label: _('PDP 激活状态'), cmd: 'AT+CGACT?' },
			{ label: _('分配 IP 地址'), cmd: 'AT+CGPADDR=1' },
			/* 手册 §12.2.10：`+CGCONTRDP` 执行形式回 <cid>,<bearer_id>,<apn>,
			   <local_addr and subnet_mask>,<gw_addr>,<DNS>,
			   <IM_CN_Signalling_Flag>,<IPv4_MTU>。查询 IP 地址时比 CGPADDR
			   信息更全，还能看出数据 cid 是否被 ims.xxx 承载抢占
			   （IM_CN_Signalling_Flag=1）。
			   注意：实机 `AT+CGPADDR?` 读形式不支持（+CME ERROR: 5378），
			   查询地址一律用手册定义的执行形式 `AT+CGPADDR=<cid>`。 */
			{ label: _('查询 IP 地址与承载参数'), cmd: 'AT+CGCONTRDP=1' },
			/* 厂商私有命令，AT 手册未收录。实机证实主机侧查询只读到标志位：
			   外部 AT 下发 AT+EMBIND=1,"M-RNDIS",1 虽回 OK，MD 内部 RNDIS
			   实例并未绑定（RX 恒 0）。此处仅供观测，不能当作绑定成功判据。 */
			{ label: _('RNDIS 绑定标志位（仅观测）'), cmd: 'AT+EMBIND?' }
		]
	},
	{
		group: _('射频与小区'),
		items: [
			{ label: _('小区与邻区'), cmd: 'AT+GTCCINFO?' },
			{ label: _('载波聚合'), cmd: 'AT+GTCAINFO?' },
			{ label: _('锁频段状态'), cmd: 'AT+GTACT?' },
			/* 上面那条回的是「当前已配置的锁定」（形如 20,6,3,…,101,102,…）；
			   本条是**测试形式**，手册 §11.1.14 定义它依次给出九组候选列表：
			   supported <Rat>s / <PreferredAct1>s / <PreferredAct2>s / <gsm_band>s /
			   <umts_band>s / <lte_band>s / <cdma_band>s / <evdo_band>s / <nr_band>s。
			   想知道「本机到底支持哪些频段」要看这一条，不是上一条。只读，安全。 */
			{ label: _('频段候选表（支持哪些频段）'), cmd: 'AT+GTACT=?' },
			/* 手册 11.1.13 未列 `?` 形式，但实机（FM350-GL）支持：
			   `AT+EPRATL?` 回读 `+EPRATL:<num>,<rat…>`，如 `2,128,4` = NR 优先于 LTE。 */
			{ label: _('优先制式'), cmd: 'AT+EPRATL?' },
			{ label: _('锁小区状态'), cmd: 'AT+EMMCHLCK?' },
			/* 手册 §3.14：执行形式，逐行回本固件**实际支持的全部 AT 命令**。
			   排查「某条命令到底存不存在」时这是唯一权威依据，比任何手册都准。 */
			{ label: _('列出固件支持的全部命令'), cmd: 'AT+CLAC' }
		]
	}
];

/* ---------------- 动态 SVG 矢量图标库 ---------------- */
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

var SVG_ICONS = {
	// 动态命令行控制台
	terminal: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<polyline points="4 17 10 11 4 5" stroke-linecap="round" stroke-linejoin="round"/>
				<line class="fm350-anim-cursor-blink" x1="12" y1="19" x2="20" y2="19" stroke-linecap="round" stroke-width="2.2"/>
			</svg>
		`);
	},
	// 安全沙箱盾牌
	shieldSecurity: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
				<path class="fm350-anim-pulse-subtle" d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/>
			</svg>
		`);
	},
	// 执行火箭/发射微标
	play: function() {
		return parseSvg(`
			<svg style="width:14px;height:14px;display:inline-block;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="currentColor">
				<polygon class="fm350-svg-hover-lift" points="5 3 19 12 5 21 5 3"/>
			</svg>
		`);
	},
	// 清屏扫帚/清空
	clear: function() {
		return parseSvg(`
			<svg class="fm350-svg-hover-lift" style="width:13px;height:13px;display:inline-block;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
				<line class="fm350-svg-blink" x1="10" y1="11" x2="10" y2="17"/>
				<line x1="14" y1="11" x2="14" y2="17"/>
			</svg>
		`);
	},
	// 剪贴板复制
	copy: function() {
		return parseSvg(`
			<svg class="fm350-svg-hover-lift" style="width:13px;height:13px;display:inline-block;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
				<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
			</svg>
		`);
	},
	// 快捷指令库：终端命令卡片动态列表
	commands: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
				<rect x="3" y="4" width="18" height="16" rx="3"/>
				<path d="M7 9l2.5 2.5L7 14M12 14.5h5"/>
				<circle class="fm350-svg-blink" cx="17.5" cy="9.5" r="1.1" fill="currentColor" stroke="none"/>
			</svg>
		`);
	},
	// SSH 转发：双环链路脉冲
	link: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
				<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/>
				<path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/>
				<circle class="fm350-svg-breathe" cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>
			</svg>
		`);
	},
	// 快捷药丸闪电
	bolt: function() {
		return parseSvg(`
			<svg class="fm350-svg-glow" style="width:11px;height:11px;display:inline-block;vertical-align:-1px;margin-right:4px;" viewBox="0 0 24 24" fill="currentColor">
				<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
			</svg>
		`);
	}
};

/* ---------------- 注入白色毛玻璃与终端样式系统 ---------------- */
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

function injectFrostedGlassTheme() {
	ensureViewport();
	var styleId = 'fm350-at-glass-styles';
	if (document.getElementById(styleId)) return;

	var css = `
		:root {
			--fm-glass-bg: rgba(255, 255, 255, 0.80);
			--fm-glass-bg-hover: rgba(255, 255, 255, 0.94);
			--fm-glass-border: rgba(255, 255, 255, 0.88);
			--fm-glass-shadow: 0 12px 32px 0 rgba(31, 38, 135, 0.05), 0 2px 8px 0 rgba(0, 0, 0, 0.02);
			--fm-glass-blur: blur(18px) saturate(180%);
			--fm-primary: #2563eb;
			--fm-primary-gradient: linear-gradient(135deg, #2563eb 0%, #06b6d4 100%);
			--fm-text-main: #0f172a;
			--fm-text-muted: #64748b;
			--fm-term-bg: #0b1329;
			--fm-term-head: #1e293b;
		}

		.fm350-at-page {
			font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
			color: var(--fm-text-main);
			padding: 4px 0 32px 0;
		}

		/* 顶部 Hero 态势看板 */
		.fm350-at-hero {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.90), rgba(240, 246, 255, 0.82));
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 20px;
			padding: 22px 28px;
			box-shadow: var(--fm-glass-shadow);
			display: flex;
			align-items: center;
			justify-content: space-between;
			flex-wrap: wrap;
			gap: 18px;
			margin-bottom: 22px;
			position: relative;
			overflow: hidden;
		}
		.fm350-at-hero::after {
			content: "";
			position: absolute;
			top: -40px; right: -40px;
			width: 170px; height: 170px;
			background: radial-gradient(circle, rgba(37, 99, 235, 0.08) 0%, transparent 70%);
			border-radius: 50%;
			pointer-events: none;
		}
		.fm350-hero-left {
			display: flex;
			align-items: center;
			gap: 16px;
		}
		.fm350-hero-avatar {
			width: 56px;
			height: 56px;
			border-radius: 16px;
			background: linear-gradient(135deg, rgba(37, 99, 235, 0.12), rgba(6, 182, 212, 0.12));
			color: var(--fm-primary);
			display: flex;
			align-items: center;
			justify-content: center;
			box-shadow: 0 4px 12px rgba(37, 99, 235, 0.1);
		}
		.fm350-hero-meta h2 {
			margin: 0 0 4px 0;
			font-size: 1.4rem;
			font-weight: 700;
			color: #0f172a;
			display: flex;
			align-items: center;
			gap: 10px;
		}
		.fm350-hero-meta p {
			margin: 0;
			font-size: 0.82rem;
			color: var(--fm-text-muted);
		}
		.fm350-hero-status-pill {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			background: rgba(16, 185, 129, 0.12);
			border: 1px solid rgba(16, 185, 129, 0.25);
			color: #047857;
			padding: 5px 12px;
			border-radius: 999px;
			font-size: 0.8rem;
			font-weight: 700;
		}

		/* 安全保护策略提醒卡 */
		.fm350-security-notice {
			background: linear-gradient(135deg, rgba(255, 247, 237, 0.85), rgba(254, 242, 242, 0.85));
			backdrop-filter: var(--fm-glass-blur);
			border: 1px solid rgba(251, 146, 60, 0.35);
			border-radius: 16px;
			padding: 14px 18px;
			margin-bottom: 22px;
			display: flex;
			align-items: flex-start;
			gap: 14px;
			box-shadow: 0 4px 14px rgba(249, 115, 22, 0.05);
		}
		.fm350-sec-icon-wrap {
			color: #ea580c;
			flex-shrink: 0;
			margin-top: 1px;
		}
		.fm350-sec-content {
			font-size: 0.82rem;
			line-height: 1.55;
			color: #9a3412;
		}
		.fm350-sec-content strong {
			color: #c2410c;
		}

		/* ---------------- 指令输入交互卡片 ---------------- */
		.fm350-input-card {
			background: var(--fm-glass-bg);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 18px;
			padding: 18px 22px;
			box-shadow: var(--fm-glass-shadow);
			margin-bottom: 22px;
			display: flex;
			align-items: center;
			gap: 12px;
			flex-wrap: wrap;
			transition: all 0.25s ease;
		}
		.fm350-input-card:hover {
			background: var(--fm-glass-bg-hover);
			box-shadow: 0 16px 36px 0 rgba(31, 38, 135, 0.08);
		}
		.fm350-at-input-box {
			flex: 1;
			min-width: 260px;
			position: relative;
		}
		.fm350-at-input {
			width: 100%;
			box-sizing: border-box;
			background: rgba(255, 255, 255, 0.92) !important;
			border: 1px solid rgba(203, 213, 225, 0.9) !important;
			border-radius: 12px !important;
			padding: 10px 16px !important;
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
			font-size: 0.92rem !important;
			font-weight: 600 !important;
			color: #0f172a !important;
			outline: none !important;
			transition: all 0.2s ease !important;
		}
		.fm350-at-input:focus {
			border-color: var(--fm-primary) !important;
			box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.16) !important;
			background: #ffffff !important;
		}
		.fm350-at-run-btn {
			background: var(--fm-primary-gradient) !important;
			border: none !important;
			color: #ffffff !important;
			padding: 10px 24px !important;
			border-radius: 12px !important;
			font-size: 0.88rem !important;
			font-weight: 600 !important;
			cursor: pointer;
			display: inline-flex !important;
			align-items: center !important;
			box-shadow: 0 4px 14px rgba(37, 99, 235, 0.28) !important;
			transition: all 0.25s ease !important;
			user-select: none;
		}
		.fm350-at-run-btn:hover {
			filter: brightness(1.06);
			transform: translateY(-1px);
			box-shadow: 0 6px 20px rgba(37, 99, 235, 0.38) !important;
		}
		.fm350-at-run-btn:disabled {
			opacity: 0.6;
			cursor: not-allowed;
			transform: none !important;
		}

		/* ---------------- 常用指令分组面板 ---------------- */
		.fm350-presets-card {
			background: var(--fm-glass-bg);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 18px;
			padding: 18px 22px;
			box-shadow: var(--fm-glass-shadow);
			margin-bottom: 22px;
		}
		.fm350-presets-title {
			font-size: 0.84rem;
			font-weight: 700;
			color: #475569;
			text-transform: uppercase;
			letter-spacing: 0.05em;
			margin-bottom: 12px;
			display: flex;
			align-items: center;
			justify-content: space-between;
		}
		.fm350-group-grid {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
			gap: 14px;
		}
		.fm350-group-col {
			display: flex;
			flex-direction: column;
			gap: 6px;
		}
		.fm350-group-label {
			font-size: 0.74rem;
			font-weight: 600;
			color: #94a3b8;
			padding-left: 2px;
		}
		.fm350-chip-btn {
			background: rgba(255, 255, 255, 0.90);
			border: 1px solid rgba(226, 232, 240, 0.9);
			border-radius: 10px;
			padding: 6px 12px;
			font-size: 0.78rem;
			font-weight: 600;
			color: #334155;
			cursor: pointer;
			display: flex;
			align-items: center;
			justify-content: space-between;
			transition: all 0.2s ease;
			user-select: none;
		}
		.fm350-chip-btn code {
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-size: 0.74rem;
			color: var(--fm-primary);
		}
		.fm350-chip-btn:hover {
			background: #ffffff;
			border-color: var(--fm-primary);
			color: var(--fm-primary);
			transform: translateY(-1px);
			box-shadow: 0 3px 10px rgba(37, 99, 235, 0.15);
		}
		.fm350-chip-btn:active {
			transform: translateY(1px);
		}

		/* ---------------- 专业深色亚克力终端控制台 ---------------- */
		.fm350-terminal-card {
			background: var(--fm-term-bg);
			border-radius: 18px;
			border: 1px solid rgba(255, 255, 255, 0.12);
			box-shadow: 0 16px 40px rgba(11, 19, 41, 0.35);
			overflow: hidden;
			display: flex;
			flex-direction: column;
		}
		.fm350-terminal-header {
			background: var(--fm-term-head);
			padding: 10px 18px;
			display: flex;
			align-items: center;
			justify-content: space-between;
			border-bottom: 1px solid rgba(255, 255, 255, 0.08);
		}
		.fm350-mac-dots {
			display: flex;
			align-items: center;
			gap: 7px;
		}
		.fm350-mac-dot {
			width: 11px;
			height: 11px;
			border-radius: 50%;
		}
		.fm350-dot-red    { background: #ef4444; }
		.fm350-dot-yellow { background: #f59e0b; }
		.fm350-dot-green  { background: #10b981; }

		.fm350-term-title {
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-size: 0.78rem;
			font-weight: 600;
			color: #94a3b8;
			letter-spacing: 0.05em;
		}
		.fm350-term-actions {
			display: flex;
			align-items: center;
			gap: 8px;
		}
		.fm350-term-act-btn {
			background: rgba(255, 255, 255, 0.08);
			border: 1px solid rgba(255, 255, 255, 0.12);
			border-radius: 7px;
			padding: 4px 10px;
			font-size: 0.72rem;
			font-weight: 600;
			color: #cbd5e1;
			cursor: pointer;
			transition: all 0.2s ease;
		}
		.fm350-term-act-btn:hover {
			background: rgba(255, 255, 255, 0.18);
			color: #ffffff;
		}

		/* 终端打印区 */
		.fm350-terminal-viewport {
			min-height: 280px;
			max-height: 460px;
			overflow-y: auto;
			padding: 16px 20px;
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-size: 0.86rem;
			line-height: 1.6;
			color: #e2e8f0;
			white-space: pre-wrap;
			word-break: break-all;
		}

		/* 终端内行级高亮颜色 */
		.fm350-term-echo {
			color: #38bdf8;
			font-weight: 700;
			margin-top: 6px;
			display: flex;
			align-items: center;
			gap: 6px;
		}
		.fm350-term-resp {
			color: #f1f5f9;
			margin-left: 12px;
		}
		.fm350-term-ok {
			color: #34d399;
			font-weight: 700;
		}
		.fm350-term-err {
			color: #f87171;
			font-weight: 700;
			background: rgba(239, 68, 68, 0.1);
			padding: 2px 6px;
			border-radius: 4px;
			display: inline-block;
		}
		.fm350-term-wait {
			color: #64748b;
			font-style: italic;
		}

		/* ---------------- SVG 动效 ---------------- */
		.fm350-svg-icon { width: 20px; height: 20px; display: block; }
		@keyframes fm350-cursor-blink {
			0%, 100% { opacity: 1; }
			50% { opacity: 0; }
		}
		.fm350-anim-cursor-blink {
			animation: fm350-cursor-blink 1s infinite;
		}
		@keyframes fm350-pulse-subtle {
			0%, 100% { transform: scale(1); opacity: 1; }
			50% { transform: scale(1.06); opacity: 0.75; }
		}
		.fm350-anim-pulse-subtle {
			transform-origin: 12px 12px;
			animation: fm350-pulse-subtle 2.2s infinite ease-in-out;
		}

		/* ---------------- 响应式布局适配 ----------------
		   仅在小屏（<=767px / <=480px）调整排列、间距与滚动，不改变任何颜色、
		   字体、边框、圆角、阴影等视觉元素；桌面端（>=768px）样式保持不变。 */
		@media (max-width: 767px) {
			.fm350-at-hero { padding: 16px 18px; gap: 12px; }
			.fm350-security-notice { padding: 12px 14px; gap: 10px; }
			.fm350-input-card { padding: 14px 16px; }
			.fm350-presets-card { padding: 14px 16px; }
			.fm350-hero-meta h2 { flex-wrap: wrap; }
			.fm350-terminal-header { flex-wrap: wrap; }
			.fm350-term-title { flex: 1 1 auto; min-width: 120px; }
			.fm350-terminal-actions { flex-wrap: wrap; }
			.fm350-terminal-viewport { padding: 12px 14px; }
			.fm350-at-input-box { min-width: 0; flex-basis: 100%; }
			.fm350-chip-btn code { word-break: break-all; }
		}
		@media (max-width: 480px) {
			.fm350-at-hero { padding: 14px 14px; }
			.fm350-input-card { padding: 12px 12px; }
			.fm350-presets-card { padding: 12px 12px; }
			.fm350-security-notice { padding: 11px 12px; }
			.fm350-presets-title { flex-wrap: wrap; gap: 6px; }
		}
	`;

	var style = E('style', { 'id': styleId }, css);
	document.head.appendChild(style);
}

return view.extend({
	/* 非 form.Map 页面：去掉 LuCI view 基类默认挂载的 Save & Apply 页脚 */
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
	load: function() {
		return api.cssReady();
	},

	render: function() {
		FmIcons.ensureCss();
		api.injectCss();
		injectFrostedGlassTheme();
		api.injectMobileCss();

		var pristine = true;
		var commandHistory = [];
		var historyIndex = -1;

		var wrap = E('div', { 'class': 'fm350-at-page' });

		/* ---------------- 一、Hero 状态顶栏 ---------------- */
		var heroBanner = E('div', { 'class': 'fm350-at-hero' }, [
			E('div', { 'class': 'fm350-hero-left' }, [
				E('div', { 'class': 'fm350-hero-avatar' }, [ FmIcons.icon('at', { size: 26 }) ]),
				E('div', { 'class': 'fm350-hero-meta' }, [
					E('h2', {}, [ _('AT 交互终端'), E('span', { 'class': 'fm-at-hero-tag' }, 'Serial CLI') ]),
					E('p', {}, _('经由 fm350d 守护进程与独占 AT 串口交互 · 支持方向键历史翻阅'))
				])
			]),
			E('div', { 'class': 'fm350-hero-status-pill' }, [
				E('span', { 'style': 'width:8px; height:8px; border-radius:50%; background:#10b981;' }),
				_('通道就绪 · 排他独占')
			])
		]);
		wrap.appendChild(heroBanner);

		/* ---------------- 二、安全策略通知 ---------------- */
		var secNotice = E('div', { 'class': 'fm350-security-notice' }, [
			E('div', { 'class': 'fm350-sec-icon-wrap' }, [ FmIcons.icon('shield', { size: 20 }) ]),
			E('div', { 'class': 'fm350-sec-content' }, [
				E('strong', {}, _('安全沙箱保护机制：')),
				_('IMEI / 串号写入类指令（如 AT+EGMREXT=1,*、AT+EGMR=1,*、AT+SIMEI=*、AT+CGSN=*）由网关防护策略默认拦截。'
					+ '如需维护原厂串号，请至「服务设置」中开启写入开关并使用受控专用接口操作。')
			])
		]);

		/* ---------------- 三、终端屏幕构建 ---------------- */
		var termViewport = E('div', { 'class': 'fm350-terminal-viewport' }, [
			E('span', { 'class': 'fm350-term-wait' }, _('等待输入 AT 指令…（回车发送，键盘 ↑ / ↓ 可快速调用历史指令）'))
		]);

		function append(line, type) {
			if (pristine) {
				termViewport.innerHTML = '';
				pristine = false;
			}

			var rowNode;
			if (type === 'echo') {
				rowNode = E('div', { 'class': 'fm350-term-echo' }, [
					E('span', { 'style': 'color:#38bdf8;' }, 'fm350@modem:~$'),
					E('span', {}, line)
				]);
			} else if (type === 'err') {
				rowNode = E('div', { 'class': 'fm350-term-err' }, line);
			} else {
				// 处理多行文本与 OK / ERROR 语法高亮
				var formatted = line.split('\n').map(function(l) {
					var trimL = l.trim();
					if (trimL === 'OK') {
						return E('div', { 'class': 'fm350-term-ok' }, l);
					} else if (trimL.indexOf('ERROR') !== -1) {
						return E('div', { 'class': 'fm350-term-err' }, l);
					}
					return E('div', {}, l);
				});
				rowNode = E('div', { 'class': 'fm350-term-resp' }, formatted);
			}

			termViewport.appendChild(rowNode);
			termViewport.scrollTop = termViewport.scrollHeight;
		}

		/* ---------------- 指令输入与下发（先构建，停靠进终端窗口底部） ---------------- */
		var running = false;
		var input = E('input', {
			'class': 'fm350-at-input',
			'type': 'text',
			'placeholder': _('AT 指令，如 AT+CSQ'),
			'autocomplete': 'off',
			'autocapitalize': 'off',
			'spellcheck': 'false',
			'aria-label': _('AT 指令输入框')
		});
		var btnRun = E('button', {
			'type': 'button',
			'class': 'fm350-at-run-btn',
			'title': _('下发执行 (Enter)'),
			'aria-label': _('下发执行'),
			'click': function(ev) {
				ev.preventDefault();
				run(input.value.trim());
			}
		}, [ FmIcons.icon('send', { size: 16 }), E('span', {}, _('下发执行')) ]);

		function run(cmd) {
			if (!cmd || running) return;
			running = true;
			btnRun.disabled = true;
			termCard.classList.add('fm-at-busy');
			input.value = '';

			if (commandHistory.length === 0 || commandHistory[commandHistory.length - 1] !== cmd) {
				commandHistory.push(cmd);
			}
			historyIndex = commandHistory.length;

			append(cmd, 'echo');

			function finishRun() {
				running = false;
				btnRun.disabled = false;
				termCard.classList.remove('fm-at-busy');
			}
			return api.at(cmd).then(function(res) {
				if (res && res.ok) {
					var outStr = String(res.value || '').replace(/\r/g, '').trim();
					append(outStr || 'OK');
				} else {
					append(_('执行错误：') + ((res && res.error) || _('未知异常')), 'err');
				}
			}).catch(function(e) {
				append(_('RPC 通信错误：') + e, 'err');
			})['finally'](function() {
				finishRun();
			});
		}

		input.addEventListener('keydown', function(ev) {
			if (ev.key === 'Enter') {
				ev.preventDefault();
				run(input.value.trim());
			} else if (ev.key === 'ArrowUp') {
				ev.preventDefault();
				if (commandHistory.length > 0) {
					if (historyIndex > 0) historyIndex--;
					input.value = commandHistory[historyIndex] || '';
				}
			} else if (ev.key === 'ArrowDown') {
				ev.preventDefault();
				if (commandHistory.length > 0) {
					if (historyIndex < commandHistory.length - 1) {
						historyIndex++;
						input.value = commandHistory[historyIndex];
					} else {
						historyIndex = commandHistory.length;
						input.value = '';
					}
				}
			}
		});

		/* 空态引导（含 3 枚一键体验指令，点击即执行） */
		function renderTermEmpty(msg) {
			termViewport.innerHTML = '';
			var starterRow = E('div', { 'class': 'fm-term-starters' });
			['ATI', 'AT+CSQ', 'AT+CGPADDR=1'].forEach(function(sc) {
				starterRow.appendChild(E('button', {
					'type': 'button',
					'class': 'fm-term-starter',
					'title': _('点击执行 ') + sc,
					'click': function(ev) {
						ev.preventDefault();
						run(sc);
					}
				}, [
					FmIcons.icon('zap', { size: 12 }),
					E('code', {}, sc)
				]));
			});
			var box = E('div', { 'class': 'fm-term-empty' }, [
				E('div', { 'class': 'fm-term-empty-ico' }, [ FmIcons.icon('at', { size: 32 }) ]),
				E('div', { 'class': 'fm-term-empty-title' }, msg || _('终端就绪，等待输入 AT 指令')),
				E('div', { 'class': 'fm-term-empty-sub' }, _('回车发送 · 键盘 ↑ / ↓ 翻阅历史指令')),
				starterRow
			]);
			termViewport.appendChild(box);
			pristine = true;
		}

		var btnClear = E('button', {
			'type': 'button',
			'class': 'fm350-term-act-btn',
			'click': function(ev) {
				ev.preventDefault();
				renderTermEmpty(_('控制台屏幕已清空，随时可下发指令'));
			}
		}, [ FmIcons.icon('trash', { size: 15 }), E('span', {}, _('清屏')) ]);

		var btnCopy = E('button', {
			'type': 'button',
			'class': 'fm350-term-act-btn',
			'click': function(ev) {
				ev.preventDefault();
				var text = termViewport.innerText;
				if (navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(text).then(function() {
						ui.addNotification(null, E('p', _('终端回显内容已成功复制到剪贴板')), 'info');
					}).catch(function() {
						ui.addNotification(null, E('p', _('浏览器限制，未能写入剪贴板')), 'warning');
					});
				} else {
					ui.addNotification(null, E('p', _('浏览器限制，未能直接访问剪贴板')), 'warning');
				}
			}
		}, [ FmIcons.icon('copy', { size: 15 }), E('span', {}, _('复制回显')) ]);

		var termCard = E('div', { 'class': 'fm350-terminal-card' }, [
			E('div', { 'class': 'fm350-terminal-header' }, [
				E('div', { 'class': 'fm350-mac-dots' }, [
					E('span', { 'class': 'fm350-mac-dot fm350-dot-red' }),
					E('span', { 'class': 'fm350-mac-dot fm350-dot-yellow' }),
					E('span', { 'class': 'fm350-mac-dot fm350-dot-green' })
				]),
				E('div', { 'class': 'fm350-term-title-wrap' }, [
					E('div', { 'class': 'fm350-term-title', 'title': 'TTY SESSION : fm350d (RAW_AT)' }, 'TTY · fm350d'),
					E('span', { 'class': 'fm-term-busy-dot', 'aria-hidden': 'true' })
				]),
				E('div', { 'class': 'fm350-term-actions' }, [ btnClear, btnCopy ])
			]),
			termViewport,
			E('div', { 'class': 'fm350-input-card fm-term-dock' }, [
				E('span', { 'class': 'fm-dock-prefix', 'aria-hidden': 'true' }, [
					FmIcons.icon('at', { size: 14 }),
					E('span', {}, 'AT>')
				]),
				E('div', { 'class': 'fm350-at-input-box' }, input),
				btnRun
			])
		]);

		renderTermEmpty();
		wrap.appendChild(termCard);
		wrap.appendChild(secNotice);

		/* ---------------- 五、常用指令快捷分组（原生 button + 语义动态图标） ---------------- */
		var GROUP_STYLE = [
			{ icon: 'chip', cls: 'fm-g-blue' },
			{ icon: 'probe', cls: 'fm-g-amber' },
			{ icon: 'signal', cls: 'fm-g-emerald' },
			{ icon: 'network', cls: 'fm-g-cyan' },
			{ icon: 'band', cls: 'fm-g-violet' }
		];
		var groupCols = PRESET_GROUPS.map(function(grp, gi) {
			var gs = GROUP_STYLE[gi % GROUP_STYLE.length];
			var chips = grp.items.map(function(item) {
				return E('button', {
					'type': 'button',
					'class': 'fm350-chip-btn fm-at-chip',
					'title': _('填入并执行：') + item.cmd,
					'aria-label': item.label + ' (' + item.cmd + ')',
					'title': item.label + ' · ' + item.cmd,
					'click': function(ev) {
						ev.preventDefault();
						run(item.cmd);
					}
				}, [
					E('span', { 'class': 'fm-at-chip-label' }, [
						FmIcons.icon(gs.icon, { size: 15 }),
						E('span', { 'class': 'fm-at-chip-text' }, item.label)
					]),
					E('code', { 'class': 'fm-at-chip-code' }, item.cmd)
				]);
			});

			return E('div', { 'class': 'fm350-group-col ' + gs.cls }, [
				E('div', { 'class': 'fm350-group-label' }, [
					FmIcons.icon(gs.icon, { size: 15 }),
					E('span', {}, grp.group)
				]),
				E('div', { 'class': 'fm350-group-items' }, chips)
			]);
		});

		var presetsCard = E('div', { 'class': 'fm350-presets-card' }, [
			E('div', { 'class': 'fm350-presets-title' }, [
				E('span', { 'class': 'fm350-title-with-icon' }, [
					FmIcons.icon('at', { size: 18 }),
					E('span', {}, _('常用 AT 指令快捷库'))
				]),
				E('span', { 'class': 'fm-at-title-hint' }, _('点击即刻填入并执行'))
			]),
			E('div', { 'class': 'fm350-group-grid' }, groupCols)
		]);
		wrap.appendChild(presetsCard);

		/* ---------------- 六、SSH 转发与模组操作台：宽屏双栏并排、窄屏纵向堆叠 ---------------- */
		var sfState = E('span', { 'class': 'fm-sf-state' }, _('读取中…'));
		var sfBody = E('div', { 'class': 'fm-sf-body' }, E('span', { 'class': 'fm-sf-muted' }, _('正在从守护进程读取转发状态…')));
		var sfActions = E('div', { 'class': 'fm-sf-actions' });

		var mdChan = 'adb';
		var mdOut = E('div', { 'class': 'fm-md-out' }, _('输出将显示在这里。'));
		var mdInput = E('input', {
			'class': 'fm350-at-input fm-md-input',
			'type': 'text',
			'placeholder': _('模组 shell 命令（如 uname -a / ls /etc/init.d/）'),
			'autocomplete': 'off',
			'autocapitalize': 'off',
			'spellcheck': 'false',
			'aria-label': _('模组 shell 命令')
		});

		function mdExecNow() {
			var cmd = mdInput.value.trim();
			if (!cmd || mdRun.disabled) return;
			mdRun.disabled = true;
			mdInput.disabled = true;
			sfSet(mdOut, [ E('span', { 'class': 'fm-md-echo' }, '[' + mdChan + '] $ ' + cmd + ' …') ]);
			api.modexec(mdChan, cmd).then(function(res) {
				var text = (res && res.ok) ? (res.value || _('（无输出）'))
					: _('执行失败：') + ((res && res.error) || _('未知错误'));
				mdOut.textContent = '[' + mdChan + '] $ ' + cmd + '\n' + String(text).replace(/\r/g, '');
				mdOut.scrollTop = mdOut.scrollHeight;
			}).catch(function(e) {
				mdOut.textContent = _('执行异常：') + e;
			})['finally'](function() {
				mdRun.disabled = false;
				mdInput.disabled = false;
			});
		}
		var mdRun = E('button', {
			'type': 'button',
			'class': 'fm350-at-action-btn fm-btn-primary',
			'click': function(ev) { ev.preventDefault(); mdExecNow(); }
		}, [ FmIcons.icon('send', { size: 15 }), E('span', {}, _('执行')) ]);
		mdInput.addEventListener('keydown', function(ev) {
			if (ev.key === 'Enter') { ev.preventDefault(); mdExecNow(); }
		});

		var mdKeyBtn = E('button', {
			'type': 'button',
			'class': 'fm350-at-action-btn fm-btn-warn',
			'click': function(ev) {
				ev.preventDefault();
				if (mdKeyBtn.disabled) return;
				mdKeyBtn.disabled = true;
				api.sshBootstrap().then(function(res) {
					api.notify(res, _('公钥已注入模组 dropbear（幂等）'));
				}).catch(function(e) {
					api.notify({ ok: false, error: String(e) }, _('公钥注入失败'));
				})['finally'](function() {
					mdKeyBtn.disabled = false;
				});
			}
		}, [ FmIcons.icon('key', { size: 15 }), E('span', {}, _('注入 SSH 公钥')) ]);

		var chanBtns = {};
		function mdChanBtn(key, label, iconName) {
			var active = (key === mdChan);
			var b = E('button', {
				'type': 'button',
				'class': 'fm350-at-action-btn fm-chan-btn' + (active ? ' on' : ''),
				'aria-pressed': active ? 'true' : 'false',
				'click': function(ev) {
					ev.preventDefault();
					mdChan = key;
					for (var k in chanBtns) {
						var on = (k === key);
						chanBtns[k].classList.toggle('on', on);
						chanBtns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
					}
				}
			}, [ FmIcons.icon(iconName, { size: 15 }), E('span', {}, label) ]);
			chanBtns[key] = b;
			return b;
		}

		var mdCard = E('div', { 'class': 'fm350-presets-card fm-md-card' }, [
			E('div', { 'class': 'fm350-presets-title' }, [
				E('span', { 'class': 'fm350-title-with-icon' }, [
					FmIcons.icon('at', { size: 18 }),
					E('span', {}, _('模组命令操作台（ADB / SSH）'))
				]),
				E('span', { 'class': 'fm-at-title-hint' }, _('root shell'))
			]),
			E('div', { 'class': 'fm-md-controls' }, [
				mdChanBtn('adb', _('ADB 通道'), 'usb'),
				mdChanBtn('ssh', _('SSH 通道'), 'lock'),
				mdKeyBtn
			]),
			E('div', { 'class': 'fm-md-input-row' }, [ mdInput, mdRun ]),
			mdOut,
			E('div', { 'class': 'fm-md-footnote' },
				_('ADB 通道走 USB 直连；SSH 通道走转发链（首次使用需注入公钥）。命令在模组内以 root 执行，请勿触碰 IMEI / NV 项。'))
		]);

		var sfCard = E('div', { 'class': 'fm350-presets-card fm-sf-card' }, [
			E('div', { 'class': 'fm350-presets-title' }, [
				E('span', { 'class': 'fm350-title-with-icon' }, [
					FmIcons.icon('usb', { size: 18 }),
					E('span', {}, _('模组 SSH 转发（ADB 通道）'))
				]),
				sfState
			]),
			sfBody,
			sfActions
		]);

		wrap.appendChild(E('div', { 'class': 'fm350-at-lower-grid' }, [ sfCard, mdCard ]));

		function sfSet(el, kids) {
			while (el.firstChild) el.removeChild(el.firstChild);
			for (var i = 0; i < kids.length; i++) el.appendChild(kids[i]);
		}

		function sfBtn(label, variant, fn, iconName) {
			return E('button', {
				'type': 'button',
				'class': 'fm350-at-action-btn fm-btn-' + (variant || 'neutral'),
				'click': function(ev) { ev.preventDefault(); fn(); }
			}, iconName ? [ FmIcons.icon(iconName, { size: 15 }), E('span', {}, label) ] : [ E('span', {}, label) ]);
		}

		var sfTimers = [];
		var sfSeq = 0;
		function clearSfTimers() {
			for (var i = 0; i < sfTimers.length; i++) clearTimeout(sfTimers[i]);
			sfTimers = [];
		}
		function sfRefresh() {
			/* 首次调用发生在 render() 内，此时 wrap 尚未由 LuCI 挂载进 document，
			 * 不能据此判 isConnected 提前返回；只在异步回写时确认仍在文档中。 */
			var seq = ++sfSeq;
			return api.sshfwd().then(function(res) {
				if (seq !== sfSeq || !wrap.isConnected) return;
				drawSshfwd(res && res.ok ? (res.value || {}) : null,
					res && res.ok ? '' : ((res && res.error) || _('后端无响应')));
			}).catch(function(e) {
				if (seq !== sfSeq || !wrap.isConnected) return;
				drawSshfwd(null, String(e || _('请求失败')));
			});
		}

		function drawSshfwd(sf, error) {
			var KIND = { good: '#16a34a', warn: '#d97706', bad: '#dc2626', muted: '#94a3b8' };
			function tag(text, kind) {
				return E('span', { 'style': 'font-weight:700; color:' + KIND[kind], 'class': 'fm-sf-tag fm-sf-tag-' + kind }, text);
			}
			function row(label, val, kind) {
				return E('div', { 'class': 'fm-sf-row' }, [
					E('span', { 'class': 'fm-sf-row-k' }, label),
					val == null ? E('span', { 'class': 'fm-sf-row-v' }, '—')
						: E('span', { 'class': 'fm-sf-row-v', 'style': kind ? 'color:' + KIND[kind] + '; font-weight:600;' : '' }, val)
				]);
			}

			if (error || !sf) {
				sfSet(sfState, [ tag(_('不可用'), 'bad') ]);
				sfSet(sfBody, [ E('span', { 'class': 'fm-sf-err' }, _('后端读取失败：') + (error || _('无数据'))) ]);
				sfSet(sfActions, [ sfBtn(_('重试'), 'primary', sfRefresh, 'refresh') ]);
				return;
			}

			var kind, text;
			if (!sf.enabled)            { kind = 'muted'; text = _('未启用'); }
			else if (!sf.supported)     { kind = 'bad';   text = _('环境不支持'); }
			else if (sf.port_conflict)  { kind = 'bad';   text = _('端口冲突'); }
			else if (sf.forward_ok && sf.socat_running) { kind = 'good'; text = _('转发正常'); }
			else if (!sf.adb_online)    { kind = 'warn';  text = _('ADB 离线'); }
			else                        { kind = 'warn';  text = _('就绪中'); }
			sfSet(sfState, [ tag(text, kind) ]);

			var lines = [];
			if (!sf.enabled) {
				lines.push(E('div', { 'class': 'fm-sf-desc' }, _(
					'启用后，守护进程会把模组内 SSH（dropbear:22）经 USB ADB 通道转发到路由器 LAN，'
					+ '即可从局域网直连模组 root shell。无 ADB 通道的模组上不产生任何动作。')));
				lines.push(row(_('LAN 监听端口'), sf.lan_port || 2222));
				lines.push(row(_('adb forward 端口'), sf.fwd_port || 2223));
			} else {
				lines.push(row(_('运行环境'), sf.supported ? _('支持（adb / socat 就绪）') : _('缺少 adb 或 socat'), sf.supported ? 'good' : 'bad'));
				lines.push(row(_('ADB 设备'), sf.adb_online ? _('在线') : _('离线'), sf.adb_online ? 'good' : 'warn'));
				lines.push(row(_('端口转发'), sf.forward_ok
					? _('已建立') + ' (tcp:' + (sf.fwd_port || 2223) + ' → 模组 22)'
					: _('未建立'), sf.forward_ok ? 'good' : 'warn'));
				lines.push(row(_('LAN 监听'), sf.port_conflict
					? _('被其它进程占用')
					: (sf.socat_running ? _('运行中') + ' (0.0.0.0:' + (sf.lan_port || 2222) + ')' : _('未运行')),
					sf.port_conflict ? 'bad' : (sf.socat_running ? 'good' : 'warn')));
				if (sf.detail)
					lines.push(E('div', { 'class': 'fm-sf-detail' }, sf.detail));
			}
			sfSet(sfBody, lines);

			var toggleLabel = sf.enabled ? _('停用转发') : _('启用转发');
			var toggleTo = sf.enabled ? '0' : '1';
			var act = [
				sfBtn(toggleLabel, sf.enabled ? 'danger' : 'success', function() {
					api.set('sshfwd_enable', toggleTo).then(function(res) {
						api.notify(res, _('已保存，守护进程将在下一轮巡检（约 15 秒内）应用'));
						clearSfTimers();
						sfTimers.push(setTimeout(sfRefresh, 8000));
						sfTimers.push(setTimeout(sfRefresh, 20000));
					});
				}, 'power'),
				sfBtn(_('刷新状态'), 'primary', sfRefresh, 'refresh')
			];
			sfSet(sfActions, act);
		}

		sfRefresh();
		return wrap;
	}
});