'use strict';
'require view';
'require ui';
'require fm350.api as api';
'require fm350.icons as FmIcons';

/*
 * luci-app-fm350 —— 状态总览
 * 数据全部来自 Rust 后端 fm350d 实时上报。
 */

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

/* ---------------- 动态 SVG 图标库 ---------------- */
var SVG_ICONS = {
	// 动态升腾热浪测温计
	thermometer: function() {
		return parseSvg(`
			<svg class="fm350-svg-thermo" viewBox="0 0 24 24" fill="none" stroke="currentColor">
				<!-- 顶部交替升腾的热浪微气流 -->
				<path class="fm350-anim-heat-wave fm350-hw-1" d="M9 3.5c-.8.8-.8 1.8 0 2.5" stroke-width="1.6" stroke-linecap="round"/>
				<path class="fm350-anim-heat-wave fm350-hw-2" d="M12 2c-.8.9-.8 2 0 2.8" stroke-width="1.6" stroke-linecap="round"/>
				<path class="fm350-anim-heat-wave fm350-hw-3" d="M15 3.5c-.8.8-.8 1.8 0 2.5" stroke-width="1.6" stroke-linecap="round"/>
				<!-- 玻璃管本体 -->
				<path d="M10 7.5v8.13a4 4 0 1 0 4 0V7.5a2 2 0 0 0-4 0z" stroke-width="1.8" stroke-linejoin="round"/>
				<!-- 液柱与底球 -->
				<path d="M12 11v4.5" stroke-width="2" stroke-linecap="round"/>
				<circle class="fm350-anim-thermo-core" cx="12" cy="18" r="2.2" fill="currentColor"/>
			</svg>
		`);
	},
	// 5G 信号塔
	tower: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<path d="M12 20V10M9 20l3-10 3 10M7 16h10" stroke-linecap="round" stroke-linejoin="round"/>
				<circle cx="12" cy="7" r="2" fill="currentColor"/>
				<circle class="fm350-anim-wave fm350-anim-wave-1" cx="12" cy="7" r="4" stroke="currentColor" stroke-width="1.2" fill="none"/>
				<circle class="fm350-anim-wave fm350-anim-wave-2" cx="12" cy="7" r="7" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2" fill="none"/>
			</svg>
		`);
	},
	// 雷达旋转扫描
	radar: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<circle cx="12" cy="12" r="9" stroke-opacity="0.3"/>
				<circle cx="12" cy="12" r="5" stroke-opacity="0.5"/>
				<circle cx="12" cy="12" r="1.5" fill="currentColor"/>
				<line class="fm350-anim-spin" x1="12" y1="12" x2="12" y2="3" stroke="currentColor" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 芯片硬件
	chip: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<rect x="5" y="5" width="14" height="14" rx="2.5"/>
				<rect class="fm350-anim-pulse-subtle" x="8.5" y="8.5" width="7" height="7" rx="1.5" fill="currentColor" fill-opacity="0.15"/>
				<path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 逐路传感器专用迷你芯片图标
	sensorMini: function(isHot) {
		return parseSvg(`
			<svg class="fm350-svg-sensor-mini ${isHot ? 'fm350-anim-hot-shake' : ''}" viewBox="0 0 20 20" fill="none" stroke="currentColor">
				<rect x="4" y="4" width="12" height="12" rx="2.5" stroke-width="1.5"/>
				<circle cx="10" cy="10" r="${isHot ? 3 : 2}" fill="currentColor" fill-opacity="${isHot ? '0.85' : '0.35'}"/>
				<path d="M7 2v2M13 2v2M7 16v2M13 16v2M2 7h2M2 13h2M16 7h2M16 13h2" stroke-width="1.2" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 网络接口
	ethernet: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<rect x="3" y="4" width="18" height="14" rx="3"/>
				<path d="M7 18v2M17 18v2M9 14v-3M12 14v-3M15 14v-3" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 刷新
	refresh: function() {
		return parseSvg(`
			<svg class="fm350-svg-icon fm350-icon-btn fm350-svg-hover-rotate" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.19" stroke-linecap="round" stroke-linejoin="round"/>
			</svg>
		`);
	}
};

/* ---------------- 基础数据与逻辑 ---------------- */
function bars(csq) {
	var n = parseInt(csq);
	if (isNaN(n) || n < 0 || n >= 99) return 0;
	return Math.min(5, Math.floor(n / 6));
}

function barsFromRsrp(rsrp) {
	var n = parseFloat(rsrp);
	if (isNaN(n)) return 0;
	if (n >= -80) return 5;
	if (n >= -90) return 4;
	if (n >= -100) return 3;
	if (n >= -110) return 2;
	if (n >= -120) return 1;
	return 0;
}

function fmt1(x) {
	if (x == null || x === '') return null;
	var n = parseFloat(x);
	if (isNaN(n)) return '' + x;
	return (Math.round(n * 10) / 10).toFixed(1);
}

function grade(rsrp, sinr) {
	var s = parseFloat(sinr);
	if (!isNaN(s))
		return s >= 20 ? 'good' : (s >= 13 ? 'ok' : (s >= 0 ? 'mid' : 'bad'));
	var r = parseFloat(rsrp);
	if (isNaN(r)) return null;
	return r >= -80 ? 'good' : (r >= -90 ? 'ok' : (r >= -100 ? 'mid' : 'bad'));
}

function gradeText(g) {
	return g === 'good' ? _('优') : (g === 'ok' ? _('良') : (g === 'mid' ? _('中') : (g === 'bad' ? _('差') : null)));
}

function rsrqKind(rsrq) {
	var n = parseFloat(rsrq);
	if (isNaN(n)) return null;
	return n >= -10 ? 'good' : (n >= -15 ? 'ok' : (n >= -19.5 ? 'mid' : 'bad'));
}

function overallKind(score) {
	var n = parseFloat(score);
	if (isNaN(n)) return null;
	return n >= 75 ? 'good' : (n >= 50 ? 'ok' : (n >= 25 ? 'mid' : 'bad'));
}

function v(x, dflt) {
	if (x == null || x === '') return (dflt != null) ? dflt : '-';
	return '' + x;
}

function dot(on) {
	return E('span', { 'class': 'fm350-status-indicator ' + (on ? 'fm350-is-up' : 'fm350-is-down') }, [
		E('span', { 'class': 'fm350-indicator-ping' }),
		E('span', { 'class': 'fm350-indicator-core' })
	]);
}

function signalBars(level) {
	var lvl = Math.max(0, Math.min(5, parseInt(level, 10) || 0));
	var uid = 'fmsig' + Math.random().toString(36).slice(2, 8);
	var rects = [];
	for (var i = 0; i < 5; i++) {
		var h = 14 + i * 6.5;
		rects.push('<rect x="' + (5 + i * 10.5).toFixed(1) + '" y="' + (36 - h).toFixed(1) + '" width="7.4" height="' + h + '" rx="2" fill="'
			+ (i < lvl ? 'url(#' + uid + ')' : 'rgba(148,163,184,0.26)') + '"/>');
	}
	var waveCol = lvl > 0 ? '#0ea5e9' : '#94a3b8';
	var span = E('span', { 'class': 'fm350-signal-meter', 'role': 'img', 'aria-label': _('信号强度 ') + lvl + '/5' });
	span.innerHTML = '<svg viewBox="0 0 64 44" width="64" height="44" aria-hidden="true">'
		+ '<defs><linearGradient id="' + uid + '" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#2563eb"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs>'
		+ rects.join('')
		+ '<path class="fm-sig-wave" d="M4 13a12 12 0 0 1 11 0" fill="none" stroke="' + waveCol + '" stroke-width="2.2" stroke-linecap="round"/>'
		+ '<path class="fm-sig-wave" d="M6.8 17a7 7 0 0 1 5.6 0" fill="none" stroke="' + waveCol + '" stroke-width="2.2" stroke-linecap="round"/>'
		+ '</svg>';
	return span;
}

/* ---------------- 数据展示组件：IP/DNS 芯片、数值单位分级、副标胶囊 ---------------- */

function cleanArr(list) {
	return (list || []).filter(function(x) { return x != null && x !== '' && x !== false; });
}

function cellContent(value) {
	if (value == null || value === '') {
		return E('span', { 'class': 'fm-val-muted' }, '-');
	}
	return value;
}

function miniSvg(kind) {
	if (kind === 'check') {
		return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 5"/></svg>';
	}
	return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M10.5 5.5v-2a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';
}

function iconSpan(kind, cls) {
	var s = E('span', { 'class': cls || 'fm-chip-ico', 'aria-hidden': 'true' });
	s.innerHTML = miniSvg(kind);
	return s;
}

function legacyCopyText(text) {
	try {
		var ta = document.createElement('textarea');
		ta.value = text;
		ta.setAttribute('readonly', '');
		ta.style.position = 'fixed';
		ta.style.left = '-9999px';
		ta.style.top = '0';
		ta.style.opacity = '0';
		document.body.appendChild(ta);
		ta.focus();
		ta.select();
		var ok = document.execCommand('copy');
		document.body.removeChild(ta);
		return Promise.resolve(!!ok);
	} catch (e) {
		return Promise.resolve(false);
	}
}

function writeClipboard(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		return navigator.clipboard.writeText(text).then(function() { return true; }).catch(function() {
			return legacyCopyText(text);
		});
	}
	return legacyCopyText(text);
}

/* 点击芯片/编码文本复制：兼容 HTTPS navigator.clipboard 与普通 HTTP 降级，
 * 复制成功就地在原地变绿并显示对勾动画图标，不弹打扰通知。 */
function bindCopy(el, text, onState) {
	if (!text) return;
	function doCopy(ev) {
		if (ev) { ev.preventDefault(); ev.stopPropagation(); }
		writeClipboard(text).then(function(ok) {
			if (ok) {
				el.classList.add('is-copied');
				onState(true);
				if (el._fmCopyTimer) clearTimeout(el._fmCopyTimer);
				el._fmCopyTimer = setTimeout(function() {
					el.classList.remove('is-copied');
					onState(false);
				}, 1400);
			}
		});
	}
	el.addEventListener('click', doCopy);
	el.addEventListener('keydown', function(ev) {
		if (ev.key === 'Enter' || ev.key === ' ') doCopy(ev);
	});
}

function isIpv4Text(s) {
	return /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
}

function ipChip(text) {
	if (text == null || text === '') return null;
	var str = ('' + text).trim();
	if (!str) return null;
	var fam = str.indexOf(':') >= 0 ? 'v6' : (isIpv4Text(str) ? 'v4' : 'gen');
	var ico = iconSpan('copy', 'fm-chip-ico');
	var chip = E('span', {
		'class': 'fm-ip-chip fm-ip-' + fam,
		'role': 'button',
		'tabindex': '0',
		'title': _('点击复制：') + str
	}, [
		E('span', { 'class': 'fm-ip-dot', 'aria-hidden': 'true' }),
		E('code', { 'class': 'fm-ip-text' }, str),
		ico
	]);
	bindCopy(chip, str, function(copied) {
		chip.setAttribute('title', copied ? _('已复制到剪贴板') : (_('点击复制：') + str));
		ico.innerHTML = miniSvg(copied ? 'check' : 'copy');
	});
	return chip;
}

function ipChipList(items, emptyText) {
	var seen = {};
	var list = [];
	(items || []).forEach(function(x) {
		var s = ('' + (x == null ? '' : x)).trim();
		if (s && !seen[s]) { seen[s] = true; list.push(s); }
	});
	if (!list.length) {
		return E('span', { 'class': 'fm-val-muted' }, emptyText || '-');
	}
	return E('div', { 'class': 'fm-chip-wrap' }, list.map(ipChip));
}

function monoCopyText(text) {
	if (text == null || text === '') return null;
	var s = '' + text;
	var ico = iconSpan('copy', 'fm-chip-ico');
	var wrap = E('span', { 'class': 'fm-mono-copy', 'title': _('点击复制：') + s, 'role': 'button', 'tabindex': '0' }, [
		E('code', { 'class': 'fm-mono-val' }, s),
		ico
	]);
	bindCopy(wrap, s, function(copied) {
		wrap.classList.toggle('is-copied', !!copied);
		ico.innerHTML = miniSvg(copied ? 'check' : 'copy');
	});
	return wrap;
}

function usbModeNode(raw) {
	var code = ('' + (raw == null ? '' : raw)).trim();
	if (!code) return null;
	var label = _('模式 ') + code;
	var detail = _('USB 接口模式代码 ') + code;
	if (code === '40') {
		label = _('标准模式');
		detail = _('RNDIS + AT + GNSS 定位 + 调试/ADB 接口组合（模式 40）');
	} else if (code === '41') {
		label = _('诊断模式（含底层日志）');
		detail = _('在标准模式基础上额外开放 AP(LOG) 日志与 AP(META) 元数据通道（模式 41）');
	}
	return E('span', { 'class': 'fm-cell-flex', 'title': detail }, [
		E('span', { 'class': 'fm-val-lead' }, label),
		E('span', { 'class': 'fm-mini-tag fm-mini-mono' }, code)
	]);
}

/* 复用经 test_network.js 单测验证的 simSlotText 翻译结果，拆成统一尺寸的标签组，
 * 避免直接以加粗大号纯文本塞进明细表造成行内字号失衡。 */
function simSlotNode(raw) {
	var txt = simSlotText(raw);
	if (!txt) return null;
	var parts = txt.split(' · ').map(function(x) { return x.trim(); }).filter(Boolean);
	if (!parts.length) return null;
	/* 首段卡槽名称作为引导文字放在列首，保证与上下行文字起点严格左对齐；
	 * SUB 编号、制式作为次级标签排列其后。 */
	var children = [E('span', { 'class': 'fm-val-lead' }, parts[0])];
	parts.slice(1).forEach(function(pt, i) {
		var cls = 'fm-mini-tag';
		if (i === 0 && parts.length > 2) cls += ' fm-mini-mono';
		if (i === parts.length - 2 && parts.length > 2) {
			cls += /无服务/.test(pt) ? '' : ' fm-mini-accent';
		}
		children.push(E('span', { 'class': cls }, pt));
	});
	return E('div', { 'class': 'fm-cell-flex' }, children);
}

function monoText(text) {
	if (text == null || text === '') return null;
	return E('code', { 'class': 'fm-mono-plain' }, '' + text);
}

function numVal(val, unit, dflt) {
	if (val == null || val === '' || val === '-') {
		return E('span', { 'class': 'fm-val-muted' }, dflt || _('未知'));
	}
	return E('span', { 'class': 'fm-num-group' }, [
		E('span', { 'class': 'fm-num-val' }, '' + val),
		unit ? E('span', { 'class': 'fm-num-unit' }, unit) : ''
	]);
}

function subCodeEl(text) {
	if (text == null || text === '') return null;
	var parts = ('' + text).split('.');
	var kids = [];
	parts.forEach(function(pt, i) {
		if (i > 0) kids.push('.', E('wbr'));
		kids.push(pt);
	});
	return E('code', { 'class': 'fm-sub-code' }, kids);
}

function plainVal(text) {
	return E('span', { 'class': 'fm-val-text' }, text);
}

function kvMini(k, val) {
	if (val == null || val === '') return '';
	return E('span', { 'class': 'fm-kv-mini' }, [
		E('span', { 'class': 'fm-kv-k' }, k),
		E('span', { 'class': 'fm-kv-v' }, '' + val)
	]);
}

function subChips(list) {
	var items = cleanArr(list);
	if (!items.length) return '';
	return E('div', { 'class': 'fm-sub-chips' }, items);
}

function stateBadge(text, kind) {
	if (!text) return null;
	return E('span', { 'class': 'fm-state-badge fm-state-' + (kind || 'muted') }, [
		E('span', { 'class': 'fm-state-dot', 'aria-hidden': 'true' }),
		E('span', { 'class': 'fm-state-text' }, text)
	]);
}

function regBadge(text) {
	var raw = ('' + (text || '')).trim();
	var s = raw.replace(/\s*\(\d+\)\s*$/, '') || raw;
	var k = 'muted';
	if (/已注册|注册成功|registered|roaming.*ok/i.test(s)) k = 'good';
	else if (/漫游|roam/i.test(s) && !/未/.test(s)) k = 'info';
	else if (/搜索|正在|search/i.test(s)) k = 'mid';
	else if (/未注册|拒绝|denied/i.test(s)) k = 'bad';
	var badge = stateBadge(s || _('未知'), k);
	if (badge && s !== raw) badge.setAttribute('title', raw);
	return badge;
}

function cellFlex(nodes) {
	return E('div', { 'class': 'fm-cell-flex' }, cleanArr(nodes));
}

function bandChips(text) {
	if (!text) return null;
	var parts = ('' + text).split(/[,/;|]+/).map(function(x) { return x.trim(); }).filter(Boolean);
	if (!parts.length) return null;
	if (parts.length === 1) return E('span', { 'class': 'fm-mini-tag' }, parts[0]);
	return E('div', { 'class': 'fm-chip-wrap fm-chip-wrap-sm' }, parts.map(function(p) {
		return E('span', { 'class': 'fm-mini-tag' }, p);
	}));
}

function tokenChips(list, cls) {
	if (!list || !list.length) return null;
	var clean = list.filter(function(x) {
		var str = ('' + (x == null ? '' : x)).trim();
		return str && !/^\+[A-Za-z0-9_]+:$/.test(str);
	});
	if (!clean.length) return null;
	return E('div', { 'class': 'fm-chip-wrap fm-chip-wrap-sm' }, clean.map(function(x) {
		return E('span', { 'class': cls || 'fm-mini-tag' }, '' + x);
	}));
}

function routeList(routes) {
	if (!routes || !routes.length) return null;
	var list = routes.filter(function(r) { return r != null && ('' + r).trim() !== ''; });
	if (!list.length) return null;
	return E('div', { 'class': 'fm-route-list' }, list.map(function(r) {
		return E('div', { 'class': 'fm-route-item' }, [
			E('span', { 'class': 'fm-route-mark', 'aria-hidden': 'true' }),
			E('code', { 'class': 'fm-route-code' }, '' + r)
		]);
	}));
}

function dnsSummary(dnsList) {
	var v4 = 0, v6 = 0;
	(dnsList || []).forEach(function(x) {
		if (isIpv4Text(x)) v4++;
		else if (x && x.indexOf(':') >= 0) v6++;
	});
	if (!v4 && !v6) return _('来自模组 PDP 状态');
	return _('模组 PDP · ') + v4 + ' IPv4 / ' + v6 + ' IPv6';
}

function dnsKindGradeKind(g) {
	return g === 'good' ? 'good' : (g === 'ok' ? 'ok' : (g === 'mid' ? 'mid' : 'bad'));
}

function tag(text, kind) {
	if (!text) return null;
	return E('span', { 'class': 'fm350-pill-tag ' + (kind ? 'fm350-tag-' + kind : '') }, text);
}

/* 卡片主值级 IP 文本：比小胶囊更醒目、与同级卡片大字号对齐，整段点击复制，
 * IPv6 仅在冒号后插 <wbr> 供窄屏断行，剪贴板仍复制无断行符的原地址。 */
function ipHeroVal(text, ver, fallback) {
	var str = ('' + (text == null ? '' : text)).trim();
	if (!str) return E('span', { 'class': 'fm-val-muted' }, fallback || '-');
	var parts = ver === 'v6' ? str.split(':') : [str];
	var codeKids = [];
	parts.forEach(function(pt, i) {
		if (i > 0) codeKids.push(':', E('wbr'));
		codeKids.push(pt);
	});
	var ico = iconSpan('copy', 'fm-chip-ico');
	var el = E('span', {
		'class': 'fm-ip-hero fm-ip-hero-' + (ver === 'v6' ? 'v6' : 'v4'),
		'role': 'button',
		'tabindex': '0',
		'title': _('点击复制：') + str
	}, [
		E('span', { 'class': 'fm-ip-dot', 'aria-hidden': 'true' }),
		E('code', { 'class': 'fm-ip-hero-code' }, codeKids),
		ico
	]);
	bindCopy(el, str, function(copied) {
		el.setAttribute('title', copied ? _('已复制到剪贴板') : (_('点击复制：') + str));
		ico.innerHTML = miniSvg(copied ? 'check' : 'copy');
	});
	return el;
}

function card(title, valueNode, subText, iconType) {
	var hdrIcon = null;
	if (iconType) {
		try { hdrIcon = FmIcons.icon(iconType, { size: 20 }); } catch (e) { hdrIcon = null; }
		if (!hdrIcon && SVG_ICONS[iconType]) hdrIcon = SVG_ICONS[iconType]();
	}
	var headerNodes = [
		hdrIcon ? E('div', { 'class': 'fm350-card-icon-box' }, hdrIcon) : '',
		E('span', { 'class': 'fm350-card-title' }, title)
	];
	return E('div', { 'class': 'fm350-glass-card' }, [
		E('div', { 'class': 'fm350-card-header' }, headerNodes),
		E('div', { 'class': 'fm350-card-body' }, [
			E('div', { 'class': 'fm350-card-value' }, valueNode),
			E('div', { 'class': 'fm350-card-sub' }, subText || '')
		])
	]);
}

function row(key, value) {
	return E('tr', {}, [
		E('td', { 'class': 'fm350-table-key' }, key),
		E('td', { 'class': 'fm350-table-val' }, cellContent(value))
	]);
}

function joinParts(parts) {
	return parts.filter(function(x) { return x && x !== '-'; }).join(' · ');
}

function operatorText(sig) {
	if (!sig.operator_name) return v(sig.operator);
	return sig.operator_name + (sig.operator ? ' (' + sig.operator + ')' : '');
}

/* 把 AT+GTDUALSIM? 的原始三段响应转成可读文案。
 *
 * 官方格式（FM350 AT Commands User Manual V2.10 §4.3）：
 *   +GTDUALSIM: <sim_app>,<sub_app>,<sys_mode>
 *   <sim_app>   0 = SIM1（物理卡，默认），1 = SIM2（eSIM）
 *   <sub_app>   SUB1 / SUB2（订阅标识）
 *   <sys_mode>  No Service / N(5G) / L(4G) / W(3G)
 *
 * 后端原样透传 `0,"SUB1","NO SERVICE"`；这里按语义翻译，未知取值保留原文，
 * 避免把无法识别的状态误译成已知含义。 */
function simSlotText(raw) {
	var s = ('' + (raw == null ? '' : raw)).trim();
	if (!s) return '';
	var parts = s.split(',').map(function(x) {
		return x.trim().replace(/^"+|"+$/g, '').trim();
	});
	if (parts.length < 2 || (parts[0] !== '0' && parts[0] !== '1')) return s;
	var slot = parts[0] === '0' ? _('卡槽0（物理SIM）') : _('卡槽1（eSIM）');
	var sub = parts[1] || '';
	var mode = (parts[2] || '').toUpperCase();
	var service = {
		'NO SERVICE': _('无服务'),
		'N': _('5G'),
		'L': _('4G'),
		'W': _('3G')
	}[mode] || parts[2] || '';
	return [slot, sub, service].filter(function(x) { return x; }).join(' · ');
}

/* 传感器元数据映射：代码与人类友好的中文释义
 *
 * 完整 23 路以手册 §18.3 的表为权威依据（`AT+GTSENRDTEMP=0` 一次就回全部
 * 23 路）。旧实现只列了 16 路，缺的 5 / 6 / 11 / 12 / 17 / 18 / 23 在界面上
 * 只能降级显示成「传感器 #11」这种占位名；其中 **11 md_4g、12 md_3g、
 * 17 md_rf 正是射频频温升最关键的几路**，缺名字直接影响排障可读性。
 * 与后端 temp.rs::sensor_name 保持逐路一致。 */
function sensorMeta(id) {
	var map = {
		1:  { code: 'soc_max',      name: 'SoC 综合峰值' },
		2:  { code: 'cpu_little0',  name: 'CPU 核心 0' },
		3:  { code: 'cpu_little1',  name: 'CPU 核心 1' },
		4:  { code: 'cpu_little2',  name: 'CPU 核心 2' },
		5:  { code: 'cpu_little3',  name: 'CPU 核心 3' },
		6:  { code: 'gpu0',         name: 'GPU 核心 0' },
		7:  { code: 'gpu1',         name: 'GPU 渲染引擎' },
		8:  { code: 'dramc',        name: 'DRAM 内存控制' },
		9:  { code: 'mmsys',        name: '多媒体系统' },
		10: { code: 'md_5g',        name: '5G 基带核心' },
		11: { code: 'md_4g',        name: '4G 基带核心' },
		12: { code: 'md_3g',        name: '3G 基带核心' },
		13: { code: 'soc_dram_ntc', name: 'SoC/DRAM 热敏' },
		14: { code: 'ltepa_ntc',    name: '4G LTE 功放 NTC' },
		15: { code: 'nrpa_ntc',     name: '5G NR 功放 NTC' },
		16: { code: 'rf_ntc',       name: '射频芯片 NTC' },
		17: { code: 'md_rf',        name: '基带射频前端' },
		18: { code: 'conn_gps',     name: '连接/GNSS 子系统' },
		19: { code: 'pmic',         name: '主电源管理' },
		20: { code: 'pmic_vcore',   name: 'VCore 核心供电' },
		21: { code: 'pmic_vproc',   name: 'VProc 处理器供电' },
		22: { code: 'pmic_vgpu',    name: 'VGPU 显存供电' },
		23: { code: 'crystal',      name: '晶振' }
	};
	return map[id] || { code: 'sensor_' + id, name: _('传感器 #') + id };
}

/* 温度梯级判定：低于45℃清凉(cool)，45~60℃正常(normal)，60~72℃温热(warm)，高于72℃极热(hot) */
function getTempLevel(val) {
	var t = parseFloat(val);
	if (isNaN(t)) return 'normal';
	if (t < 45) return 'cool';
	if (t < 60) return 'normal';
	if (t < 72) return 'warm';
	return 'hot';
}

/* ---------------- 全局样式注入 ---------------- */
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
	var styleId = 'fm350-theme-glass-styles';
	if (document.getElementById(styleId)) return;

	var css = `
		:root {
			--fm-glass-bg: rgba(255, 255, 255, 0.78);
			--fm-glass-bg-hover: rgba(255, 255, 255, 0.94);
			--fm-glass-border: rgba(255, 255, 255, 0.88);
			--fm-glass-shadow: 0 6px 18px 0 rgba(31, 38, 135, 0.05), 0 1px 3px 0 rgba(0, 0, 0, 0.02);
			--fm-glass-blur: blur(12px) saturate(170%);
			--fm-primary: #2563eb;
			--fm-primary-gradient: linear-gradient(135deg, #2563eb 0%, #06b6d4 100%);
			--fm-text-main: #1e293b;
			--fm-text-muted: #64748b;
			--fm-temp-cool: #10b981;
			--fm-temp-normal: #0ea5e9;
			--fm-temp-warm: #f59e0b;
			--fm-temp-hot: #ef4444;
		}

		/* 紧凑基线：所有间距、字号、栅格阈值统一收紧；颜色与动画保持不变。 */
		.fm350-dashboard {
			font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
			color: var(--fm-text-main);
			padding: 2px 0 16px 0;
		}

		.fm350-hero {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.9), rgba(240, 246, 255, 0.78));
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 14px;
			padding: 12px 16px;
			box-shadow: var(--fm-glass-shadow);
			display: flex;
			align-items: center;
			justify-content: space-between;
			flex-wrap: wrap;
			gap: 10px;
			margin-bottom: 12px;
		}
		.fm350-hero-info h2 {
			margin: 0 0 3px 0;
			font-size: 1.18rem;
			font-weight: 700;
			letter-spacing: -0.02em;
			display: flex;
			align-items: center;
			flex-wrap: wrap;
			gap: 8px;
		}
		.fm350-hero-desc { color: var(--fm-text-muted); font-size: 0.76rem; line-height: 1.35; }

		.fm350-glass-card {
			background: var(--fm-glass-bg);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 12px;
			padding: 10px 12px;
			box-shadow: var(--fm-glass-shadow);
			transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
			display: flex;
			flex-direction: column;
			justify-content: space-between;
		}
		.fm350-glass-card:hover {
			background: var(--fm-glass-bg-hover);
			transform: translateY(-1px);
			box-shadow: 0 8px 20px 0 rgba(31, 38, 135, 0.08);
			border-color: #fff;
		}
		.fm350-card-header { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
		.fm350-card-icon-box {
			width: 24px; height: 24px; border-radius: 7px;
			background: rgba(37, 99, 235, 0.08); color: var(--fm-primary);
			display: flex; align-items: center; justify-content: center; flex: 0 0 auto;
		}
		.fm350-card-title {
			font-size: 0.72rem; font-weight: 600; text-transform: uppercase;
			letter-spacing: 0.03em; color: #64748b;
		}
		.fm350-card-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
		.fm350-card-value {
			font-size: 1.06rem; font-weight: 700; color: #0f172a;
			display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px;
			overflow-wrap: anywhere; word-break: break-word;
		}
		.fm350-card-sub {
			font-size: 0.7rem; color: #64748b; line-height: 1.3;
			overflow-wrap: anywhere; word-break: break-word;
		}

		.fm350-section-title {
			font-size: 0.92rem; font-weight: 700; color: #1e293b;
			margin: 14px 0 8px 2px;
			display: flex; align-items: center; gap: 6px;
		}
		/* 阈值 260/280 -> 200/210：桌面同样能多排 1~2 列，不必滚动找信息。 */
		.fm350-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
		.fm350-grid-wide { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }

		.fm350-thermal-dashboard {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.85), rgba(248, 250, 252, 0.75));
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 14px;
			padding: 12px 16px;
			box-shadow: var(--fm-glass-shadow);
			margin-bottom: 10px;
			display: flex; align-items: center; justify-content: space-between;
			flex-wrap: wrap; gap: 12px;
		}
		.fm350-thermal-left { display: flex; align-items: center; gap: 10px; }
		.fm350-thermo-badge {
			width: 44px; height: 44px; border-radius: 12px; flex: 0 0 auto;
			background: linear-gradient(135deg, rgba(239, 68, 68, 0.12), rgba(245, 158, 11, 0.12));
			color: #ef4444; display: flex; align-items: center; justify-content: center;
			box-shadow: 0 3px 9px rgba(239, 68, 68, 0.1);
		}
		.fm350-thermo-badge.level-cool   { background: rgba(16, 185, 129, 0.12); color: #10b981; box-shadow: 0 4px 12px rgba(16, 185, 129, 0.1); }
		.fm350-thermo-badge.level-normal { background: rgba(14, 165, 233, 0.12); color: #0ea5e9; box-shadow: 0 4px 12px rgba(14, 165, 233, 0.1); }
		.fm350-thermo-badge.level-warm   { background: rgba(245, 158, 11, 0.12); color: #f59e0b; box-shadow: 0 4px 12px rgba(245, 158, 11, 0.1); }
		.fm350-thermo-badge.level-hot    { background: rgba(239, 68, 68, 0.14); color: #ef4444; box-shadow: 0 4px 14px rgba(239, 68, 68, 0.16); }
		.fm350-thermal-main-stat { display: flex; flex-direction: column; }
		.fm350-thermal-main-label {
			font-size: 0.72rem; font-weight: 600; color: #64748b;
			text-transform: uppercase; letter-spacing: 0.05em;
		}
		.fm350-thermal-main-val {
			font-size: 1.5rem; font-weight: 800; color: #0f172a; line-height: 1.15;
			display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap;
		}
		.fm350-thermal-main-val small { font-size: 0.85rem; font-weight: 600; color: #64748b; }
		.fm350-thermal-right-metrics { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
		.fm350-thermal-metric-item { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
		.fm350-thermal-metric-k { font-size: 0.68rem; color: #64748b; font-weight: 500; }
		.fm350-thermal-metric-v { font-size: 0.95rem; font-weight: 700; color: #1e293b; overflow-wrap: anywhere; }

		/* 240 -> 165：23 路传感器从单页长列表收成 5~6 列的紧凑矩阵。 */
		.fm350-sensors-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 8px; }
		.fm350-sensor-card {
			background: var(--fm-glass-bg);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 10px;
			padding: 8px 10px;
			box-shadow: 0 2px 10px rgba(0, 0, 0, 0.02);
			transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
			display: flex; flex-direction: column; justify-content: space-between;
			position: relative; overflow: hidden; min-width: 0;
		}
		.fm350-sensor-card:hover {
			background: var(--fm-glass-bg-hover); transform: translateY(-1px);
			box-shadow: 0 6px 16px rgba(31, 38, 135, 0.08); border-color: #fff;
		}
		.fm350-sensor-card.fm350-is-peak {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.95), rgba(254, 242, 242, 0.85));
			border-color: rgba(239, 68, 68, 0.35);
			box-shadow: 0 5px 16px rgba(239, 68, 68, 0.08);
		}
		.fm350-sensor-card.fm350-is-peak::before {
			content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;
			background: linear-gradient(90deg, #f59e0b, #ef4444);
		}
		.fm350-sensor-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 4px; }
		.fm350-sensor-info { display: flex; align-items: center; gap: 5px; min-width: 0; }
		.fm350-sensor-id {
			font-size: 0.68rem; font-weight: 700; color: #64748b;
			background: rgba(100, 116, 139, 0.1); padding: 1px 5px; border-radius: 5px; flex: 0 0 auto;
		}
		.fm350-sensor-name { font-size: 0.74rem; font-weight: 600; color: #334155; overflow-wrap: anywhere; }
		.fm350-sensor-temp-box {
			display: flex; align-items: baseline; justify-content: space-between;
			gap: 4px; margin-top: 2px; margin-bottom: 6px;
		}
		.fm350-sensor-val { font-size: 1.08rem; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
		.fm350-sensor-code {
			font-size: 0.66rem; color: #94a3b8; overflow-wrap: anywhere;
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		}
		.fm350-temp-bar-bg { height: 4px; background: rgba(226, 232, 240, 0.7); border-radius: 999px; overflow: hidden; position: relative; }
		.fm350-temp-bar-fill { height: 100%; border-radius: 999px; transition: width 0.4s ease; }
		.fill-cool   { background: linear-gradient(90deg, #34d399, #10b981); }
		.fill-normal { background: linear-gradient(90deg, #38bdf8, #0ea5e9); }
		.fill-warm   { background: linear-gradient(90deg, #fbbf24, #f59e0b); }
		.fill-hot    { background: linear-gradient(90deg, #f87171, #ef4444); }

		.fm350-pill-tag {
			font-size: 0.68rem; font-weight: 600; padding: 1px 7px; border-radius: 9999px;
			background: rgba(148, 163, 184, 0.15); color: #475569;
			display: inline-flex; align-items: center; flex: 0 0 auto;
		}
		.fm350-tag-good { background: rgba(16, 185, 129, 0.15); color: #047857; }
		.fm350-tag-ok   { background: rgba(6, 182, 212, 0.15); color: #0e7490; }
		.fm350-tag-mid  { background: rgba(245, 158, 11, 0.15); color: #b45309; }
		.fm350-tag-bad  { background: rgba(239, 68, 68, 0.15); color: #b91c1c; }
		.fm350-peak-badge {
			font-size: 0.64rem; font-weight: 700; padding: 1px 5px; border-radius: 5px;
			background: linear-gradient(135deg, #ef4444, #f59e0b); color: #ffffff;
			box-shadow: 0 2px 6px rgba(239, 68, 68, 0.35); flex: 0 0 auto;
			animation: fm350-pulse-subtle 2s infinite ease-in-out;
		}

		.fm350-table-card {
			background: var(--fm-glass-bg);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 12px;
			box-shadow: var(--fm-glass-shadow);
			overflow: hidden;
		}
		.fm350-table-card table { width: 100%; border-collapse: collapse; margin: 0; }
		.fm350-table-card tr { border-bottom: 1px solid rgba(226, 232, 240, 0.5); transition: background 0.2s ease; }
		.fm350-table-card tr:last-child { border-bottom: none; }
		.fm350-table-card tr:hover { background: rgba(255, 255, 255, 0.65); }
		.fm350-table-key { padding: 7px 12px; font-size: 0.78rem; font-weight: 500; color: #64748b; width: 34%; }
		.fm350-table-val {
			padding: 7px 12px; font-size: 0.8rem; font-weight: 600; color: #1e293b;
			overflow-wrap: anywhere; word-break: break-word;
		}

		.fm350-refresh-btn {
			background: var(--fm-primary-gradient) !important;
			border: none !important; color: #ffffff !important;
			padding: 6px 12px !important; border-radius: 9px !important;
			font-size: 0.8rem !important; font-weight: 600 !important;
			display: inline-flex !important; align-items: center !important; gap: 6px !important;
			cursor: pointer; box-shadow: 0 3px 10px rgba(37, 99, 235, 0.28);
			transition: all 0.25s ease !important;
		}
		.fm350-refresh-btn:hover { filter: brightness(1.05); transform: translateY(-1px); }
		.fm350-status-indicator { position: relative; display: inline-flex; width: 9px; height: 9px; margin-right: 5px; flex: 0 0 auto; }
		.fm350-indicator-core { width: 9px; height: 9px; border-radius: 50%; background: #94a3b8; }
		.fm350-indicator-ping { position: absolute; top: 0; left: 0; width: 9px; height: 9px; border-radius: 50%; opacity: 0.75; }
		.fm350-is-up .fm350-indicator-core { background: #10b981; }
		.fm350-is-up .fm350-indicator-ping { background: #34d399; animation: fm350-ping 2s cubic-bezier(0, 0, 0.2, 1) infinite; }
		.fm350-is-down .fm350-indicator-core { background: #ef4444; }
		.fm350-bars-wrap { display: inline-flex; align-items: flex-end; gap: 2px; height: 16px; vertical-align: middle; flex: 0 0 auto; }
		.fm350-bar { width: 3px; background: #cbd5e1; border-radius: 2px; }
		.fm350-bar-on.fm350-bar-lvl-1 { background: #ef4444; }
		.fm350-bar-on.fm350-bar-lvl-2 { background: #f97316; }
		.fm350-bar-on.fm350-bar-lvl-3 { background: #f59e0b; }
		.fm350-bar-on.fm350-bar-lvl-4 { background: #06b6d4; }
		.fm350-bar-on.fm350-bar-lvl-5 { background: #10b981; }

		.fm350-loading-hint {
			display: flex; align-items: center; gap: 8px;
			padding: 8px 12px; margin: 0 0 10px 0; border-radius: 10px;
			background: rgba(37, 99, 235, 0.06); border: 1px solid rgba(37, 99, 235, 0.18);
			color: #1d4ed8; font-size: 0.76rem; font-weight: 600;
			backdrop-filter: blur(8px) saturate(160%);
		}
		.fm350-loading-spin {
			width: 12px; height: 12px; flex: 0 0 auto; border-radius: 50%;
			border: 2px solid rgba(37, 99, 235, 0.25); border-top-color: #2563eb;
			animation: fm350-loading-rotate 0.9s linear infinite;
		}
		@keyframes fm350-loading-rotate { to { transform: rotate(360deg); } }
		/* 无卡 / 后端暂未就绪的轻量提示：中性配色，不制造「插件坏了」的错觉。
		   文字色跟随主题变量，深浅色模式下都保持可读。 */
		.fm350-soft-hint {
			padding: 8px 12px; margin: 0 0 10px 0; border-radius: 10px;
			background: rgba(100, 116, 139, 0.08); border: 1px solid rgba(100, 116, 139, 0.20);
			color: var(--fm-text-muted); font-size: 0.78rem; line-height: 1.5;
		}
		.fm350-soft-hint code { font-size: 0.92em; opacity: 0.8; }
		.fm350-dashboard-host { display: block; }

		/* 底部长说明：改为可折叠，默认只占一行，内容一条不删。 */
		.fm350-footer-note {
			margin-top: 14px; background: rgba(255, 255, 255, 0.55);
			backdrop-filter: var(--fm-glass-blur);
			border: 1px dashed rgba(203, 213, 225, 0.8); border-radius: 10px;
			font-size: 0.72rem; line-height: 1.45; color: #64748b; padding: 0;
		}
		.fm350-footer-summary {
			padding: 7px 12px; cursor: pointer; font-weight: 600; color: #475569;
			list-style: none; user-select: none;
		}
		.fm350-footer-summary::-webkit-details-marker { display: none; }
		.fm350-footer-summary::before {
			content: ""; display: inline-block; width: 0; height: 0;
			margin-right: 7px; vertical-align: middle;
			border-left: 5px solid #64748b;
			border-top: 4px solid transparent; border-bottom: 4px solid transparent;
			transition: transform 0.2s ease;
		}
		.fm350-footer-note[open] .fm350-footer-summary::before { transform: rotate(90deg); }
		.fm350-footer-body { padding: 0 12px 9px 12px; }
		.fm350-footer-note[open] .fm350-footer-body { padding-top: 7px; border-top: 1px dashed rgba(203, 213, 225, 0.8); }

		.fm350-svg-icon { width: 15px; height: 15px; display: block; flex: 0 0 auto; }
		.fm350-svg-thermo { width: 22px; height: 22px; display: block; }
		.fm350-svg-sensor-mini { width: 13px; height: 13px; display: block; flex: 0 0 auto; }
		.fm350-icon-btn { width: 13px; height: 13px; }

		@keyframes fm350-steam-rise {
			0% { transform: translateY(0); opacity: 0.1; }
			50% { opacity: 0.9; }
			100% { transform: translateY(-4px); opacity: 0; }
		}
		.fm350-anim-heat-wave { animation: fm350-steam-rise 1.8s ease-in-out infinite; }
		.fm350-hw-1 { animation-delay: 0.2s; }
		.fm350-hw-2 { animation-delay: 0.6s; }
		.fm350-hw-3 { animation-delay: 1.0s; }
		@keyframes fm350-thermo-pulse {
			0%, 100% { transform: scale(1); opacity: 0.9; }
			50% { transform: scale(1.2); opacity: 1; filter: drop-shadow(0 0 3px currentColor); }
		}
		.fm350-anim-thermo-core { transform-origin: 12px 18px; animation: fm350-thermo-pulse 2.2s ease-in-out infinite; }
		@keyframes fm350-heat-shake {
			0%, 100% { transform: scale(1); }
			50% { transform: scale(1.08); filter: drop-shadow(0 0 2px #ef4444); }
		}
		.fm350-anim-hot-shake { transform-origin: 10px 10px; animation: fm350-heat-shake 1.6s ease-in-out infinite; }
		@keyframes fm350-ping { 75%, 100% { transform: scale(2.2); opacity: 0; } }
		@keyframes fm350-wave { 0% { transform: scale(0.85); opacity: 1; } 100% { transform: scale(1.6); opacity: 0; } }
		.fm350-anim-wave { transform-origin: 12px 7px; animation: fm350-wave 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite; }
		.fm350-anim-wave-1 { animation-delay: 0s; }
		.fm350-anim-wave-2 { animation-delay: 1.1s; }
		@keyframes fm350-spin-radar { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
		.fm350-anim-spin { transform-origin: 12px 12px; animation: fm350-spin-radar 3.5s linear infinite; }
		@keyframes fm350-pulse-subtle { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.05); opacity: 0.85; } }
		.fm350-anim-pulse-subtle { transform-box: fill-box; transform-origin: center; animation: fm350-pulse-subtle 2s infinite ease-in-out; }

		/* ---------------- 手机 / 窄屏专项 ----------------
		   桌面 auto-fit 在窄容器里会退化成单列，长页要滚很久；这里显式固定
		   双列并让长值换行，温控区纵向重排，表格取消横向滚动。 */
		@media (max-width: 767px) {
			.fm350-dashboard { padding: 2px 0 12px 0; }
			.fm350-hero {
				flex-direction: column; align-items: stretch; gap: 8px;
				padding: 10px 12px; margin-bottom: 10px; border-radius: 12px;
			}
			.fm350-hero-info h2 { font-size: 1.02rem; gap: 6px; }
			.fm350-hero-desc { font-size: 0.72rem; }
			.fm350-hero-action { display: flex; justify-content: flex-end; }
			.fm350-refresh-btn { padding: 5px 10px !important; font-size: 0.75rem !important; }
			.fm350-section-title { margin: 12px 0 6px 0; font-size: 0.85rem; gap: 6px; }
			/* 历史样式表 fm350/css/fm350.css 里的 .fm350-grid.fm350-grid-wide（280px 阈值）
			 * 权重为 0,2,0，会压过本块 0,1,0 的媒体查询，导致「网络概览」在手机上仍是单列。
			 * 这里带上外层容器补足权重，且不依赖样式表加载顺序。 */
			.fm350-grid, .fm350-grid-wide,
			.fm350-dashboard .fm350-grid.fm350-grid-wide {
				grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
			}
			.fm350-glass-card { padding: 10px 11px; border-radius: 12px; }
			.fm350-card-header { gap: 5px; margin-bottom: 6px; align-items: flex-start; }
			.fm350-card-icon-box { width: 23px; height: 23px; border-radius: 6px; }
			.fm350-card-title { font-size: 0.71rem; line-height: 1.35; letter-spacing: 0; text-transform: none; }
			.fm350-card-value { font-size: 1rem; line-height: 1.3; gap: 4px; }
			.fm350-card-sub { font-size: 0.7rem; line-height: 1.5; }
			/* 两列后副标题变窄，平衡换行避免出现单字孤行；
			 * 不支持 text-wrap: balance 的内核自动回退为普通换行。 */
			.fm350-card-sub { text-wrap: pretty; }
			.fm350-hero-desc { text-wrap: balance; }
			.fm350-bars-wrap { height: 14px; }
			.fm350-thermal-dashboard {
				flex-direction: column; align-items: stretch; gap: 8px;
				padding: 10px 12px; border-radius: 12px;
			}
			.fm350-thermal-left { gap: 9px; }
			.fm350-thermo-badge { width: 40px; height: 40px; border-radius: 10px; }
			.fm350-thermal-main-val { font-size: 1.32rem; }
			.fm350-thermal-right-metrics {
				display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
				gap: 8px; width: 100%;
			}
			.fm350-thermal-metric-v { font-size: 0.88rem; }
			.fm350-sensors-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
			.fm350-sensor-card { padding: 7px 9px; border-radius: 9px; }
			.fm350-sensor-name { font-size: 0.68rem; }
			.fm350-sensor-val { font-size: 0.98rem; }
			.fm350-sensor-code { display: none; }
			.fm350-table-card { overflow-x: visible; }
			.fm350-table-card table { table-layout: fixed; }
			.fm350-table-key { width: 38%; padding: 6px 8px; font-size: 0.72rem; }
			.fm350-table-val { padding: 6px 8px; font-size: 0.74rem; }
			.fm350-footer-note { margin-top: 12px; }
			.fm350-footer-summary { padding: 6px 10px; }
			.fm350-footer-body { padding: 0 10px 8px 10px; }
			.fm350-loading-hint { padding: 8px 10px; margin-bottom: 8px; font-size: 0.72rem; }
		}
		@media (max-width: 480px) {
			.fm350-grid, .fm350-grid-wide, .fm350-sensors-grid { gap: 8px; }
			.fm350-card-title { font-size: 0.7rem; }
			.fm350-card-value { font-size: 0.98rem; }
			.fm350-card-sub { font-size: 0.69rem; }
			.fm350-sensor-info { gap: 4px; }
			.fm350-sensor-id { padding: 1px 4px; }
			.fm350-pill-tag { font-size: 0.64rem; padding: 1px 5px; }
		}
		@media (max-width: 340px) {
			.fm350-grid, .fm350-grid-wide, .fm350-sensors-grid { grid-template-columns: 1fr; }
		}
		@media (hover: none) {
			.fm350-glass-card:hover, .fm350-sensor-card:hover {
				transform: none; box-shadow: var(--fm-glass-shadow);
			}
		}
		@media (prefers-reduced-motion: reduce) {
			.fm350-glass-card, .fm350-sensor-card, .fm350-temp-bar-fill,
			.fm350-refresh-btn, .fm350-footer-summary::before { transition: none; }
			.fm350-anim-heat-wave, .fm350-anim-thermo-core, .fm350-anim-hot-shake,
			.fm350-anim-wave, .fm350-anim-spin, .fm350-anim-pulse-subtle,
			.fm350-indicator-ping, .fm350-loading-spin, .fm350-peak-badge { animation: none; }
		}
	`;

	var style = E('style', { 'id': styleId }, css);
	document.head.appendChild(style);
}

return view.extend({
	/* 只读状态页：置空基类默认 handleSave/handleSaveApply/handleReset，
	 * LuCI 框架便不会往 #view 底部追加 Save / Save & Apply 页脚。 */
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() {
		/* 关键：不在 load 里阻塞等待后端采集。
		   背景：后端原先每条 AT 命令前会 drain 空等 200 ms，一次 status 串 26 条命令
		   实测约 5.7 s；而 LuCI 在 load() 的 Promise resolve 之前不会调用 render()，
		   整页因此白屏数秒。
		   后端已修复（去空等 + 命令间隔限速），status 现约 1.0 s，但这里仍保留骨架化：
		   一是 AT 通道本身会波动（模组重注册、信号差时单条命令可达数百毫秒），
		   二是界面先可见、再原地补数据，比「整页等一个 Promise」体验稳定得多。 */
		return api.cssReady().then(function() { return null; });
	},

	render: function() {
		api.injectCss();
		injectFrostedGlassTheme();
		api.injectMobileCss();

		var self = this;

		/* build() 即原来的整段渲染逻辑；data 为 null 表示骨架阶段 */
		function build(data, loading) {
		var stRes = (data && data[0]) || {};
		var netRes = (data && data[1]) || {};
		var st = stRes.ok ? (stRes.value || {}) : (loading === true ? {} : null);
		var net = netRes.ok ? (netRes.value || null) : null;

		var info = st ? (st.info || {}) : {};
		var sig = st ? (st.signal || {}) : {};
		var pdp = st ? (st.pdp || {}) : {};
		/* PDP 状态与 IP/DNS 来自 fm350d 对模组的 AT 查询，是会话信息的权威数据源。
		   net.status 仅是主机内核快照，用于接口/路由就绪态，不用于展示当前 PDP IP/DNS。 */
		var pdpActive = !!pdp.active;
		var pdpHasIpv4 = pdpActive && !!pdp.ipv4;
		/* IPv6 地址展示优先看接口实际持有的全球 IPv6（odhcp6c/RA 协商结果），
		 * 兼容模组 AT 侧 CGPADDR 槽位回占位符导致 pdp.ipv6 为空的固件。 */
		var ipv6Addr = api.effectiveIpv6(pdp, net);
		var pdpHasIpv6 = pdpActive && !!ipv6Addr;
		var pdpStatus = pdpActive ? _('已连接') :
			(!info.iccid ? _('SIM 未就绪 / 无服务') :
				(sig.reg_state && sig.reg_state.indexOf('已注册') < 0 ? _('无服务 / 未注册') : _('PDP 未激活')));
		var temp = st ? (st.temperature || null) : null;
		var sensors = (temp && temp.sensors) ? temp.sensors : [];
		/* 无模组工作状态：/api/status 在模组缺席/端口失配时返回结构化待机
		   状态（ok:true + modem_present:false），页面明确提示已暂停拨号与路由守卫，
		   不再把「离线」误显示成固件通道正常。 */
		var modemState = st ? (st.modem_state || (st.modem_present === false ? 'absent' : 'ready')) : '';
		var noModem = modemState === 'absent';
		var portMismatch = modemState === 'port-mismatch';
		var standby = noModem || portMismatch;

		var level = bars(sig.csq) || barsFromRsrp(sig.rsrp);
		var g = grade(sig.rsrp, sig.sinr);
		var gText = gradeText(g);

		var nodes = [];

		/* 顶部 Hero 控制栏 */
		nodes.push(E('div', { 'class': 'fm350-hero' }, [
			E('div', { 'class': 'fm350-hero-info' }, [
				E('h2', {}, [
					FmIcons.icon('signal', { size: 19 }),
					_('FM350-GL 模组状态'),
					loading === true ? tag(_('读取中…'), 'ok')
					                 : noModem ? tag(_('未检测到模组'), 'bad')
					                 : portMismatch ? tag(_('AT 口不可用'), 'bad')
					                 : (st && st.at_ready ? tag(_('已在线'), 'good') : tag(_('离线'), 'bad'))
				]),
				E('div', { 'class': 'fm350-hero-desc' }, [
					noModem
						? _('无模组待机中：已暂停拨号、路由守卫与自愈巡检，插入模组后自动恢复')
						: portMismatch
							? _('检测到 Fibocom 串口但当前配置的 AT 口不可用：仅执行端口看护与自动改选')
							: _('固件版本：') + v(info.firmware, '-') + ' · ' + _('PCIe/USB 实时通道正常运行')
				])
			]),
			E('div', { 'class': 'fm350-hero-action' }, [
				E('button', {
					'class': 'fm350-refresh-btn',
					'click': ui.createHandlerFn(self, function(ev) { ev.preventDefault(); doRefresh(ev.currentTarget); })
				}, [
					FmIcons.icon('refresh', { size: 16 }),
					_('刷新数据')
				])
			])
		]));

		if (loading === true) {
			nodes.push(E('div', { 'class': 'fm350-loading-hint' }, [
				E('span', { 'class': 'fm350-loading-spin' }),
				_('正在从模组读取实时数据…（AT 通道为串行独占采集，通常需要数秒）')
			]));
		}

		if (standby) {
			var standbyRows = [
				E('strong', {}, noModem ? _('未检测到 FM350 模组') : _('AT 口不可用')),
				E('br'),
				E('span', {}, noModem
					? _('插件已进入无模组待机：跳过 AT 轮询、拨号、路由守卫、数据面自愈与公网探测，不修改宿主网络配置；LuCI 请求会立即返回，不会阻塞管理页面。')
					: _('检测到 Fibocom 串口，但配置的 AT 口不可用；插件仅执行端口看护与自动改选，暂停拨号与网络巡检。')),
				E('br'),
				E('span', {}, _('当前配置 AT 口：') + v(st.at_port, '-')),
				st.reason ? E('div', { 'style': 'margin-top: 8px;' }, [ E('code', {}, st.reason) ]) : ''
			];
			nodes.push(E('div', {
				'class': 'fm350-soft-hint',
				'style': 'margin-bottom: 20px;'
			}, standbyRows));
			return E('div', { 'class': 'fm350-dashboard' }, nodes);
		}

		if (!st) {
			/* 后端暂未就绪 / 采集超时属于暂时状态：用轻量提示，
			   只有确认守护未运行 / ubus 调用失败时才给出可操作的排查指引。 */
			var cause = stRes.cause || '';
			var transient = (cause === 'no-envelope' || cause === 'empty' ||
				cause === 'bad-shape' || cause === 'timeout' || cause === 'backend' ||
				cause === 'circuit-open' || cause === 'not-listening');
			var tip = transient
				? _('模组状态暂不可用（无卡、未就绪或后端正在采集）。该状态会自动恢复，无需操作。')
				: _('未能从后端 fm350d 取到状态。请确认服务已启动，且 AT 口未被其它进程占用。');
			nodes.push(E('div', {
				'class': transient ? 'fm350-soft-hint' : 'alert-message warning',
				'style': 'margin-bottom: 20px;'
			}, [
				tip,
				E('br'),
				E('code', {}, v(stRes.error, ''))
			]));
		}

		/* ---------------- 一、网络概览 ---------------- */
		nodes.push(E('div', { 'class': 'fm350-section-title' }, [ SVG_ICONS.radar(), _('网络概览') ]));
		nodes.push(E('div', { 'class': 'fm350-grid fm350-grid-wide' }, [
			card(_('综合信号 (SIGNAL)'),
				cleanArr([ signalBars(sig.overall_level || 0),
				  numVal(sig.overall != null ? fmt1(sig.overall) : null, '/ 100'),
				  sig.overall_grade ? tag(sig.overall_grade, overallKind(sig.overall)) : '' ]),
				'',
				'radar'),

			card(_('运营商'), plainVal(operatorText(sig)), regBadge(v(sig.reg_state, _('未知'))), 'tower'),

			card(_('网络类型'),
				plainVal(v(sig.rat, _('未知'))),
				subChips([
					sig.band ? E('span', { 'class': 'fm-mini-tag fm-mini-accent' }, sig.band) : '',
					sig.bandwidth ? kvMini(_('带宽'), sig.bandwidth) : ''
				]),
				'tower'),

			card(_('信号强度 (RSRP)'),
				cleanArr([ signalBars(level), numVal(sig.rsrp, 'dBm') ]),
				subChips([
					sig.rssi_dbm != null ? kvMini('RSSI', sig.rssi_dbm + ' dBm') : '',
					kvMini('CSQ', v(sig.csq))
				]), 'signal'),

			card(_('信号质量 (RSRQ)'),
				cleanArr([ numVal(sig.rsrq != null ? fmt1(sig.rsrq) : null, 'dB'),
				  sig.rsrq_grade ? tag(sig.rsrq_grade, rsrqKind(sig.rsrq)) : '' ]),
				'', 'band'),

			card(_('信噪比 (SINR)'),
				cleanArr([ numVal(sig.sinr != null ? fmt1(sig.sinr) : null, 'dB'),
				  gText ? tag(gText, dnsKindGradeKind(g)) : '' ]),
				'', 'zap'),

			card(_('服务小区'),
				plainVal(sig.pci != null ? 'PCI ' + sig.pci : _('未知')),
				subChips([
					sig.arfcn ? kvMini('ARFCN', sig.arfcn) : '',
					sig.lac ? kvMini('TAC', sig.lac) : '',
					sig.cid ? kvMini('CID', sig.cid) : ''
				]),
				'target'),

			card(_('模组温度'),
				temp ? numVal(temp.modem != null ? fmt1(temp.modem)
					: (temp.peak != null ? fmt1(temp.peak) : null), '℃') : numVal(null, '℃'),
				temp ? subChips([
					temp.soc_max != null ? kvMini('SoC', fmt1(temp.soc_max) + ' ℃') : '',
					sensors.length ? E('span', { 'class': 'fm-mini-tag' }, sensors.length + _(' 路传感器')) : ''
				]) : '',
				'thermometer')
		]));

		/* ---------------- 二、连接与接口 ---------------- */
		nodes.push(E('div', { 'class': 'fm350-section-title' }, [ SVG_ICONS.chip(), _('连接与接口') ]));
		nodes.push(E('div', { 'class': 'fm350-grid fm350-grid-conn' }, [
			card(_('模组型号'),
				plainVal(v(info.model, _('未知'))),
				E('div', { 'class': 'fm-cell-flex fm-sub-inline' }, cleanArr([
					info.manufacturer ? E('span', { 'class': 'fm-sub-meta-inline' }, info.manufacturer) : '',
					info.firmware ? subCodeEl(info.firmware) : ''
				])),
				'chip'),

			card(_('AT 通道'),
				cleanArr([ dot(st && st.at_ready), plainVal(st && st.at_ready ? _('就绪') : _('不可用')) ]),
				(st && st.at_port) ? subCodeEl(st.at_port) : _('串口未连接'),
				'usb'),

			card(_('PDP 上下文'),
				cleanArr([ dot(pdpActive), plainVal(pdpStatus) ]),
				subChips([
					pdp.apn ? E('span', { 'class': 'fm-mini-tag fm-mini-mono' }, pdp.apn) : '',
					pdp.pdp_type ? E('span', { 'class': 'fm-mini-tag' }, pdp.pdp_type) : ''
				]),
				'network'),

			card(_('IPv4 地址'),
				ipHeroVal((pdpHasIpv4 && pdp.ipv4) ? pdp.ipv4 : '', 'v4', pdpActive ? _('未分配') : _('未连接')),
				subChips([
					pdp.gw4 ? kvMini(_('网关'), pdp.gw4) : '',
					pdp.netmask4 ? kvMini(_('掩码'), pdp.netmask4) : ''
				]),
				'ethernet'),

			card(_('IPv6 地址'),
				ipHeroVal(pdpHasIpv6 ? ipv6Addr : '', 'v6', pdpActive ? _('未分配') : _('未连接')),
				'',
				'ethernet'),

			card(_('DNS 服务器'),
				E('div', { 'class': 'fm-dns-chips' }, ipChipList((pdpActive && pdp.dns) ? pdp.dns : [], '-')),
				dnsSummary((pdpActive && pdp.dns) ? pdp.dns : []), 'network')
		]));

		/* ---------------- 三、信号细节（PC 双栏并排，移动端上下单列） ---------------- */
		nodes.push(E('div', { 'class': 'fm350-section-title' }, [ FmIcons.icon('band', { size: 17 }), _('信号细节') ]));
		var sigQualityRows = [
			row('RSRP', sig.rsrp != null ? numVal(sig.rsrp, 'dBm') : null),
			row('RSRQ', sig.rsrq != null ? numVal(fmt1(sig.rsrq), 'dB') : null),
			row(_('RSRQ 质量等级'), sig.rsrq_grade ? tag(sig.rsrq_grade, rsrqKind(sig.rsrq)) : null),
			row('SINR', sig.sinr != null ? numVal(fmt1(sig.sinr), 'dB') : null),
			row(_('信号等级'), gText ? stateBadge(gText, dnsKindGradeKind(g)) : null),
			row(_('综合信号'), sig.overall != null ? cellFlex([
				numVal(fmt1(sig.overall), '/ 100'),
				sig.overall_grade ? tag(sig.overall_grade, overallKind(sig.overall)) : ''
			]) : null),
			row(_('综合信号构成'), (sig.overall_used && sig.overall_used.length) ? tokenChips(sig.overall_used) : null),
			row('RSSI', sig.rssi_dbm != null ? numVal(sig.rssi_dbm, 'dBm') : null),
			row('CSQ', sig.csq != null ? monoText(sig.csq + (parseInt(sig.csq) >= 99 ? _('（模组不支持）') : '')) : null),
			row('BER', sig.ber != null ? monoText(sig.ber + (parseInt(sig.ber) >= 99 ? _('（不可用）') : '')) : null),
			row(_('信号来源'), sig.source ? E('span', { 'class': 'fm-mini-tag' }, sig.source) : null)
		];
		var sigCellRows = [
			row(_('运营商'), operatorText(sig) ? plainVal(operatorText(sig)) : null),
			row(_('网络类型'), sig.rat ? plainVal(sig.rat) : null),
			row(_('注册状态'), sig.reg_state ? regBadge(sig.reg_state) : null),
			row(_('频段'), bandChips(sig.band)),
			row(_('频段来源'), sig.band_source || null),
			row(_('带宽档位'), sig.bandwidth ? monoText(sig.bandwidth) : null),
			row('PCI', sig.pci != null ? monoText(sig.pci) : null),
			row('ARFCN', sig.arfcn != null ? monoText(sig.arfcn) : null),
			row(_('LAC / TAC'), sig.lac != null ? monoText(sig.lac) : null),
			row(_('小区 ID'), sig.cid != null ? monoText(sig.cid) : null),
			row(_('载波聚合'), (tokenChips(sig.ca, 'fm-mini-tag fm-mini-mono') || E('span', { 'class': 'fm-val-muted' }, _('未启用')))),
		];
		nodes.push(E('div', { 'class': 'fm350-pair-grid' }, [
			E('div', { 'class': 'fm350-table-card' }, [
				E('table', {}, [E('tbody', {}, sigQualityRows)])
			]),
			E('div', { 'class': 'fm350-table-card' }, [
				E('table', {}, [E('tbody', {}, sigCellRows)])
			])
		]));

		/* ---------------- 四、温度传感器（重点优化） ---------------- */
		if (temp && sensors.length) {
			nodes.push(E('div', { 'class': 'fm350-section-title' }, [
				SVG_ICONS.thermometer(),
				_('温度传感器矩阵'),
				E('span', { 'class': 'fm350-pill-tag' }, sensors.length + _(' 路传感器工作在线'))
			]));

			// 统计计算
			var peakVal = temp.peak != null ? parseFloat(temp.peak) : null;
			var sum = 0, count = 0, peakMeta = null;
			sensors.forEach(function(s) {
				var id = Array.isArray(s) ? s[0] : (s && s.id);
				var val = Array.isArray(s) ? s[1] : (s && s.value);
				var f = parseFloat(val);
				if (!isNaN(f)) {
					sum += f;
					count++;
					if (peakVal != null && f === peakVal && !peakMeta) {
						peakMeta = sensorMeta(id);
					}
				}
			});
			var avgVal = count > 0 ? (sum / count) : null;
			var overallLevel = getTempLevel(peakVal != null ? peakVal : 45);

			var levelLabelMap = {
				'cool': _('低温良好'),
				'normal': _('运行平稳'),
				'warm': _('轻微发热'),
				'hot': _('高温告警')
			};

			/* 1. 毛玻璃温控总览看板 */
			var thermalBanner = E('div', { 'class': 'fm350-thermal-dashboard' }, [
				E('div', { 'class': 'fm350-thermal-left' }, [
					E('div', { 'class': 'fm350-thermo-badge level-' + overallLevel }, SVG_ICONS.thermometer()),
					E('div', { 'class': 'fm350-thermal-main-stat' }, [
						E('div', { 'class': 'fm350-thermal-main-label' }, _('全片最高传感器温度')),
						E('div', { 'class': 'fm350-thermal-main-val' }, [
							peakVal != null ? fmt1(peakVal) : '-',
							E('small', {}, '℃'),
							tag(levelLabelMap[overallLevel], overallLevel === 'cool' ? 'good' : (overallLevel === 'normal' ? 'ok' : (overallLevel === 'warm' ? 'mid' : 'bad')))
						])
					])
				]),
				E('div', { 'class': 'fm350-thermal-right-metrics' }, [
					E('div', { 'class': 'fm350-thermal-metric-item' }, [
						E('div', { 'class': 'fm350-thermal-metric-k' }, _('最高温度源')),
						E('div', { 'class': 'fm350-thermal-metric-v' }, peakMeta ? peakMeta.name : _('SoC/PA'))
					]),
					E('div', { 'class': 'fm350-thermal-metric-item' }, [
						E('div', { 'class': 'fm350-thermal-metric-k' }, _('全片平均温')),
						E('div', { 'class': 'fm350-thermal-metric-v' }, avgVal != null ? fmt1(avgVal) + ' ℃' : '-')
					]),
					temp.soc_max != null ? E('div', { 'class': 'fm350-thermal-metric-item' }, [
						E('div', { 'class': 'fm350-thermal-metric-k' }, _('SoC 核心峰值')),
						E('div', { 'class': 'fm350-thermal-metric-v' }, fmt1(temp.soc_max) + ' ℃')
					]) : ''
				])
			]);
			nodes.push(thermalBanner);

			/* 2. 传感器网格排版 (Frosted Card Grid) */
			var sensorCards = sensors.map(function(s) {
				var id = Array.isArray(s) ? s[0] : (s && s.id);
				var val = Array.isArray(s) ? s[1] : (s && s.value);
				var meta = sensorMeta(id);
				var fVal = parseFloat(val);
				var hot = (peakVal != null && !isNaN(fVal) && fVal === peakVal);
				var lvl = getTempLevel(val);

				// 进度百分比标定：按 30℃～85℃ 区间换算
				var pct = 0;
				if (!isNaN(fVal)) {
					// 0~100℃ 直观标尺：原 30~85℃ 区间把 36~39℃ 全压成 10%~15% 小条、16℃ 归零，看不出差异。
					pct = Math.min(100, Math.max(3, Math.round(fVal)));
				}

				return E('div', { 'class': 'fm350-sensor-card' + (hot ? ' fm350-is-peak' : '') }, [
					E('div', { 'class': 'fm350-sensor-head' }, [
						E('div', { 'class': 'fm350-sensor-info' }, [
							FmIcons.icon(hot ? 'thermometer' : 'chip', { size: 13 }),
							E('span', { 'class': 'fm350-sensor-id' }, '#' + id),
							E('span', { 'class': 'fm350-sensor-name', 'title': meta.name }, meta.name)
						]),
						hot ? E('span', { 'class': 'fm350-peak-badge' }, _('峰值')) : ''
					]),
					E('div', { 'class': 'fm350-sensor-temp-box' }, [
						E('span', { 'class': 'fm350-sensor-val' }, [
							fmt1(val),
							E('span', { 'style': 'font-size: 0.85rem; font-weight: 500; color: #64748b; margin-left: 2px;' }, '℃')
						]),
						E('span', { 'class': 'fm350-sensor-code' }, meta.code)
					]),
					E('div', { 'class': 'fm350-temp-bar-bg' }, [
						E('div', {
							'class': 'fm350-temp-bar-fill fill-' + lvl,
							'style': 'width: ' + pct + '%'
						})
					])
				]);
			});

			nodes.push(E('div', { 'class': 'fm350-sensors-grid' }, sensorCards));
		}

		/* ---------------- 五、识别信息 ---------------- */
		nodes.push(E('div', { 'class': 'fm350-section-title' }, [ SVG_ICONS.chip(), _('识别信息') ]));
		nodes.push(E('div', { 'class': 'fm350-table-card' }, [
			E('table', {}, [
				E('tbody', {}, [
					row('IMEI', monoCopyText(info.imei)),
					row(_('序列号'), info.serial ? monoCopyText(info.serial) : null),
					row('IMSI', monoCopyText(info.imsi)),
					row('ICCID', monoCopyText(info.iccid)),
					row(_('USB 模式'), usbModeNode(info.usb_mode)),
					row(_('SIM 卡槽'), simSlotNode(info.sim_slot)),
					row(_('短信中心'), info.sms_center ? monoCopyText(info.sms_center) : null)
				])
			])
		]));

		/* ---------------- 六、网络接口 ---------------- */
		if (net) {
			nodes.push(E('div', { 'class': 'fm350-section-title' }, [ SVG_ICONS.ethernet(), _('网络接口') ]));
			var linkReady = (pdpActive && net.up &&
				((pdpHasIpv4 && net.default4) ||
					(pdpHasIpv6 && net.ipv6 && net.ipv6.length && net.default6)));
			nodes.push(E('div', { 'class': 'fm350-table-card' }, [
				E('table', {}, [
					E('tbody', {}, [
						row(_('IPv4 接口'), net.iface ? E('span', { 'class': 'fm-mini-tag fm-mini-mono' }, net.iface) : null),
						row(_('IPv6 接口'), net.iface_v6 ? E('span', { 'class': 'fm-mini-tag fm-mini-mono' }, net.iface_v6) : null),
						row(_('物理网卡'), net.dev ? E('span', { 'class': 'fm-mini-tag fm-mini-mono' }, net.dev) : null),
						row(_('PDP IPv4 地址'), pdpHasIpv4 ? ipChip(pdp.ipv4) : null),
						row(_('接口 IPv6 地址'), pdpHasIpv6 ? ipChip(ipv6Addr) : null),
						row(_('模组 AT 侧 IPv6'), (pdpActive && pdp.ipv6) ? ipChip(pdp.ipv6) : (pdpHasIpv6 ? E('span', { 'class': 'fm-val-muted' }, _('AT 未单独回报')) : null)),
						row(_('默认路由 IPv4'), pdpHasIpv4 && net.default4 != null ? stateBadge(net.default4 ? _('已就位') : _('未就位'), net.default4 ? 'good' : 'mid') : null),
						(pdpHasIpv6 && net.ipv6 && net.ipv6.length)
							? row(_('默认路由 IPv6'), net.default6 != null ? stateBadge(net.default6 ? _('已就位') : _('未就位'), net.default6 ? 'good' : 'mid') : null)
							: null,
						row(_('PDP DNS'), (pdpActive && pdp.dns && pdp.dns.length) ? ipChipList(pdp.dns) : null),
						row(_('接口路由'), ((pdpHasIpv4 || pdpHasIpv6) && net.routes && net.routes.length) ? routeList(net.routes) : null),
						row(_('接口状态'), stateBadge(net.up ? _('已启用') : _('未启用'), net.up ? 'good' : 'bad')),
						row(_('链路就绪'), stateBadge(linkReady ? _('是') : _('否'), linkReady ? 'good' : 'bad'))
					])
				])
			]));
		}

		/* 底部半透明提示卡 */
		nodes.push(E('details', { 'class': 'fm350-footer-note' }, [
			E('summary', { 'class': 'fm350-footer-summary' }, _('数据说明与口径（点击展开）')),
			E('div', { 'class': 'fm350-footer-body' }, [
			_('本页所有数值均为模组实时上报，未取到的项显示 “-”。'),
			_('「频段」与「带宽档位」会把模组上报的原始编码解码为频段名与带宽值；'),
			_('频段未上报时按 ARFCN 推算，两种情况均由「频段来源」标注；'),
			_('「运营商」名称来自插件内置 MCC/MNC 表，数字码为模组上报值。'),
			E('br'),
			_('「RSRQ 质量等级」「信号等级」「综合信号（SIGNAL）」均为派生值：'),
			_('综合信号由 RSRP / RSRQ / SINR 归一化到 0..100 后按'),
			_('SINR 0.40 / RSRP 0.35 / RSRQ 0.25 加权平均（仅对已取到的指标计算，'),
			_('并按可用权重重新归一化），得分构成见「信号细节」表，不参与任何链路判定。'),
			_('阈值参考：RSRQ 优 ≥ -10 dB、良 ≥ -15 dB、中 ≥ -19.5 dB；SINR 优 ≥ 20 dB、良 ≥ 13 dB、中 ≥ 0 dB。'),
			E('br'),
			_('IMEI 与序列号在此页为只读展示。写入需在「服务设置」页显式开启开关并二次确认，'),
			_('后端会在写入前自动备份原值到 /etc/fm350/imei.backup。')
		])
	]));

		return E('div', { 'class': 'fm350-dashboard' }, nodes);
		}

		var host = E('div', { 'class': 'fm350-dashboard-host' });
		var refreshSeq = 0;
		var refreshing = false;
		function doRefresh(manualBtn) {
			if (refreshing) return;
			refreshing = true;
			var seq = ++refreshSeq;
			if (manualBtn && manualBtn.classList) manualBtn.classList.add('is-refreshing');
			Promise.all([ api.status(), api.net() ]).then(function(data) {
				if (seq !== refreshSeq || !host.isConnected) return;
				while (host.firstChild) host.removeChild(host.firstChild);
				host.appendChild(build(data, false));
			}).catch(function(e) {
				if (seq !== refreshSeq || !host.isConnected) return;
				var hint = host.querySelector('.fm350-loading-hint');
				if (hint) hint.textContent = _('读取实时数据失败：') + e;
			})['finally'](function() {
				refreshing = false;
				if (manualBtn && manualBtn.classList) manualBtn.classList.remove('is-refreshing');
			});
		}

		/* 1) 先出骨架：界面立刻可见；数据到达后原地软刷新，不整页 reload */
		host.appendChild(build(null, true));
		doRefresh(null);

		/* 2) 20s 低频自动软刷新：页面隐藏时暂停，视图卸载后自清理 */
		var autoTimer = setInterval(function() {
			if (!host.isConnected) { clearInterval(autoTimer); return; }
			if (document.visibilityState === 'visible') doRefresh(null);
		}, 20000);

		FmIcons.ensureCss();
		return host;
	}
});
