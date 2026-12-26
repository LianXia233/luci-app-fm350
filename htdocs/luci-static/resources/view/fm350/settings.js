/*
 * LuCI FM350-GL 5G 模组服务设置页面 (White Frosted Glass Edition)
 * 支持动态矢量动效、毛玻璃卡片、自适应响应式布局与现代化交互
 */
'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require fm350.api as api';
'require fm350.icons as FmIcons';

/* 统一风险操作二次确认弹窗（与 network 页 confirmDanger 同一套玻璃拟态视觉）：
 * 支持 Esc、遮罩点击、右上角小 × 关闭；只有点击主按钮才 resolve(true)。
 * 打开后 Promise 不会悬挂，也不会因为连续关闭抛 removeChild 异常。 */
function confirmFm(title, body, okText, danger) {
	return new Promise(function(resolve) {
		var closed = false;
		function onKey(ev) {
			if (ev.key === 'Escape' || ev.keyCode === 27)
				done(false);
		}
		function done(v) {
			if (closed) return;
			closed = true;
			document.removeEventListener('keydown', onKey, true);
			if (mask.parentNode) mask.parentNode.removeChild(mask);
			resolve(v);
		}
		var okBtn = E('button', {
			'type': 'button',
			'class': danger === false ? 'fm350-btn-glass' : 'fm350-confirm-danger',
			'click': function() { done(true); }
		}, okText || _('确认执行'));
		var mask = E('div', { 'class': 'fm350-net2-mask' }, [
			E('div', {
				'class': 'fm350-net2-modal fm350-confirm-modal',
				'role': 'dialog',
				'aria-modal': 'true'
			}, [
				E('div', { 'class': 'fm350-confirm-head' }, [
					E('span', { 'class': 'fm350-confirm-badge' + (danger === false ? ' is-info' : '') }, [
						FmIcons.icon(danger === false ? 'info' : 'warn', { size: 19 })
					]),
					E('h4', {}, title),
					E('button', {
						'type': 'button',
						'class': 'fm350-modal-x',
						'title': _('关闭'),
						'aria-label': _('关闭'),
						'click': function() { done(false); }
					}, '×')
				]),
				E('p', { 'class': 'fm350-confirm-body' }, body),
				E('div', { 'class': 'fm350-net2-modal-foot' }, [
					E('button', {
						'type': 'button',
						'class': 'fm350-btn-ghost',
						'click': function() { done(false); }
					}, _('取消')),
					okBtn
				])
			])
		]);
		mask.addEventListener('click', function(ev) {
			if (ev.target === mask) done(false);
		});
		document.addEventListener('keydown', onKey, true);
		document.body.appendChild(mask);
		try { okBtn.focus(); } catch (e) {}
	});
}

/* 后端 imei::state.backup 返回备份文件内容（JSON 字符串），格式化为可读摘要 */
function formatImeiBackup(raw) {
	if (!raw) return _('暂无备份文件');
	try {
		var obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
		if (obj && typeof obj === 'object' && typeof obj.imei === 'string') {
			return obj.imei ? _('已备份原厂串号：') + obj.imei : _('已备份（原串号为空）');
		}
	} catch (e) {}
	var s = String(raw);
	return s.length <= 32 ? s : _('已备份至 /etc/fm350/imei.backup');
}

/* IMEI Luhn 校验位验证（算法与后端 imei::luhn_ok 一致）。
   仅作客户端提示，不阻断提交——部分厂商 IMEI 不严格符合 Luhn。 */
function imeiLuhnOk(v) {
	if (!/^[0-9]{15}$/.test(v))
		return false;
	var sum = 0;
	for (var i = 0; i < 15; i++) {
		var d = v.charCodeAt(i) - 48;
		if ((14 - i) % 2 === 1) {
			d *= 2;
			if (d > 9)
				d -= 9;
		}
		sum += d;
	}
	return sum % 10 === 0;
}

/* 后端调用统一走 fm350.api（rpcd ucode 代理 → fm350d） */
function notify(res, okMsg) {
	api.notify(res, okMsg);
}

/* 权威时间展示：只格式化后端 epoch（/api/time 返回），不拿浏览器时钟当时间源。
 * 时区由后端解析：系统时区优先，未配置/UTC 时默认北京时间（Asia/Shanghai）。
 * 优先用 Intl 按 IANA 时区格式化（支持夏令时），失败再按后端偏移兜底。 */
function fmtBackendTime(ms, t) {
	if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0)
		return '-';
	t = t || {};
	var zone = (typeof t.timezone === 'string' && t.timezone) ? t.timezone : 'Asia/Shanghai';
	var offset = (typeof t.utcOffsetMinutes === 'number' && isFinite(t.utcOffsetMinutes))
		? t.utcOffsetMinutes : 480;
	function p2(n) { return n < 10 ? '0' + n : '' + n; }
	function fromOffset() {
		var d = new Date(ms + offset * 60000);
		if (isNaN(d.getTime()))
			return '-';
		return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' '
			+ p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
	}
	try {
		if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
			var fmt = new Intl.DateTimeFormat('en-CA', {
				timeZone: zone,
				year: 'numeric', month: '2-digit', day: '2-digit',
				hour: '2-digit', minute: '2-digit', second: '2-digit',
				hourCycle: 'h23'
			});
			var parts = {};
			fmt.formatToParts(new Date(ms)).forEach(function(p) { parts[p.type] = p.value; });
			if (parts.year && parts.month && parts.day && parts.hour && parts.minute && parts.second) {
				var hh = parts.hour === '24' ? '00' : parts.hour;
				return parts.year + '-' + parts.month + '-' + parts.day + ' '
					+ hh + ':' + parts.minute + ':' + parts.second;
			}
		}
	} catch (e) { /* 非 IANA 时区串等场景回退固定偏移 */ }
	return fromOffset();
}

function fmtOffsetMs(v) {
	if (typeof v !== 'number' || !isFinite(v))
		return '-';
	return (v >= 0 ? '+' : '') + v.toFixed(1) + ' ms';
}

function splitNtpServers(value) {
	if (Array.isArray(value))
		return value.map(function(v) { return String(v).trim(); }).filter(function(v) { return v.length > 0; });
	return String(value == null ? '' : value)
		.split(/[\s,]+/)
		.map(function(v) { return v.trim(); })
		.filter(function(v) { return v.length > 0; });
}

function ntpStatusNode(t) {
	t = t || {};
	var synced = t.synced === true;
	var enabled = t.enabled !== false;
	var warn = !synced && enabled;
	var title = synced
		? (_('NTP 已同步') + (t.stale ? _('（结果已过期，正在重试）') : ''))
		: (enabled ? _('尚未同步（当前回退设备时钟）') : _('NTP 同步已关闭（当前使用设备时钟）'));
	if (enabled && t.syncing && !synced)
		title = _('正在同步 NTP 时间…');
	var tz = t.timezone || 'Asia/Shanghai';
	var tzSource = (t.timezoneSource === 'system') ? _('系统时区') : _('默认北京时间');
	var stateClass = synced ? 'is-ok' : (enabled ? 'is-warn' : 'is-off');

	function kv(label, val, opts) {
		opts = opts || {};
		return E('div', { 'class': 'fm350-ntp-kv' + (opts.error ? ' is-error' : '') }, [
			E('span', { 'class': 'fm350-ntp-k' }, label),
			E('span', { 'class': 'fm350-ntp-v' + (opts.mono ? ' fm350-ntp-mono' : '') }, val)
		]);
	}

	var rows = [
		kv(_('当前时间'), fmtBackendTime(t.nowMs, t), { mono: true }),
		kv(_('时区'), tz + '（' + tzSource + '）'),
		kv(_('时间来源'), t.source === 'ntp' ? 'NTP' : _('设备时钟'))
	];
	if (synced) {
		rows.push(kv(_('服务器'), t.server || '-', { mono: true }));
		rows.push(kv(_('偏差'), fmtOffsetMs(t.offsetMs), { mono: true }));
		rows.push(kv(_('往返'), typeof t.rttMs === 'number' ? t.rttMs.toFixed(1) + ' ms' : '-', { mono: true }));
		rows.push(kv(_('层级'), String(t.stratum || '-')));
		rows.push(kv(_('最近同步'), fmtBackendTime(t.lastSyncAtMs, t), { mono: true, error: false }));
	}
	if (t.lastError)
		rows.push(kv(_('最近错误'), t.lastError, { error: true }));

	return E('div', { 'class': 'fm350-hold-badge fm350-ntp-status ' + stateClass + (warn || t.lastError ? ' is-warn-style' : '') }, [
		E('div', { 'class': 'fm350-ntp-head' }, [
			E('span', { 'class': 'fm350-ntp-dot' }),
			E('strong', { 'class': 'fm350-ntp-title' }, title)
		]),
		E('div', { 'class': 'fm350-ntp-kv-list' }, rows)
	]);
}

function updateNtpStatusNode(t) {
	if (typeof document === 'undefined')
		return;
	var node = document.querySelector('[id$="-_ntp_status"]');
	if (!node)
		return;
	node.innerHTML = '';
	node.appendChild(ntpStatusNode(t));
}

/* ---------------- 移动网络二态开关 ---------------- */
function cfunLevel(raw) {
	if (typeof raw !== 'string')
		return null;

	var m = /\+CFUN:\s*(\d+)/.exec(raw);
	if (!m)
		return null;

	/* 官方 AT 手册 v2.2 §4.2：AT+CFUN? 返回的是 `+CFUN: <power_mode>,<STK_mode>`，
	   其中 <power_mode> 只有 1=开机 / 2=无效 / 4=飞行模式，**并非回显 <fun>**；
	   <fun> 的取值 0/1/4/5/6/7/8/15 只出现在 AT+CFUN=? 的测试响应里。
	   实测：下发 AT+CFUN=0（最小功能）后回读得到 4 —— 手册定义 4 即 Airplane mode，
	   故 4 必须映射为飞行态，否则用户切到飞行模式后刷新页面会看到「状态未知」。
	   0 与 15 属防御性冗余（个别固件可能直接回显 <fun>），其中 15 = Reset。 */
	if (m[1] === '0' || m[1] === '4')
		return false;
	if (m[1] === '1' || m[1] === '15')
		return true;
	return null;
}

/* 自绘二态开关：点击立即下发 AT+CFUN，下发期间锁定防止连点，
   失败回滚到点击前的状态。LuCI 的 form.Flag 语义是「保存后生效」，
   与「点击即下发」不符，因此这里自绘控件。 */
function createRadioSwitch(initial) {
	var state = { online: initial, busy: false, failed: false };

	var stateLabel = E('span', { 'class': 'fm350-switch-state' });
	var hint = E('span', { 'class': 'fm350-switch-hint' },
		_('开启＝在线模式，可上网与收发短信；关闭＝飞行模式，停止射频收发，节约功耗并降温'));
	var knob = E('span', { 'class': 'fm350-switch-knob' });
	var track = E('span', {
		'class': 'fm350-switch-track',
		'role': 'switch',
		'tabindex': '0',
		'aria-label': _('移动网络')
	}, [ knob ]);

	function paint() {
		var known = state.online === true || state.online === false;
		var on = state.online === true;

		track.classList.toggle('is-on', known && on);
		track.classList.toggle('is-unknown', !known);
		track.classList.toggle('is-busy', state.busy);
		track.setAttribute('aria-checked', known && on ? 'true' : 'false');
		track.setAttribute('aria-disabled', state.busy ? 'true' : 'false');

		stateLabel.classList.toggle('is-off', known && !on);

		if (state.busy)
			stateLabel.textContent = _('正在下发 AT+CFUN 指令，请稍候…');
		else if (!known)
			stateLabel.textContent = state.failed
				? _('未能读取当前状态（可点击开关尝试恢复在线）')
				: _('当前状态未知');
		else
			stateLabel.textContent = on
				? _('在线 · 射频正常收发')
				: _('飞行模式 · 已停用射频信号');
	}

	function toggle() {
		if (state.busy)
			return false;

		var target = state.online === true ? '0' : '1';
		var previous = state.online;

		state.busy = true;
		state.failed = false;
		paint();

		api.cfun(target).then(function(res) {
			state.busy = false;

			if (res && res.ok) {
				state.online = (target === '1');
				paint();
				ui.addNotification(null, E('p', target === '1'
					? _('已切换为在线模式，模组正在重新注册网络，信号稍后恢复')
					: _('已进入飞行模式，模组已停止收发信号')), 'success');
			} else {
				state.online = previous;
				state.failed = true;
				paint();
				ui.addNotification(null, E('p', _('切换失败：')
					+ ((res && res.error) || _('未知错误'))
					+ _('。若提示串口被占用，请到「AT 串口管理」确认端口状态')), 'danger');
			}
		});

		return false;
	}

	track.addEventListener('click', toggle);
	track.addEventListener('keydown', function(ev) {
		if (ev.key === 'Enter' || ev.key === ' ') {
			ev.preventDefault();
			toggle();
		}
	});

	paint();

	var root = E('div', { 'class': 'fm350-radio-switch' }, [
		track,
		E('div', { 'class': 'fm350-switch-meta' }, [ stateLabel, hint ])
	]);

	/* 异步状态注入接口：页面渲染不再等待 AT+CFUN?（模组缺席时该命令
	 * 以前要等满 at_timeout，经 rpcd 同步转发会堵住整个 ubus 通道），
	 * 现在先以「状态未知」渲染，数据回来后再更新。 */
	root.updateState = function(v) {
		state.online = v;
		state.failed = (v == null);
		paint();
	};

	return root;
}

/* ---------------- 动态矢量 SVG 渲染组件库 ---------------- */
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
	// 守护进程：双动力同步啮合齿轮
	cogs: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<g class="fm350-anim-spin-cw">
					<circle cx="9" cy="9" r="3.2"/>
					<path d="M9 1.5v2.2M9 14.3v2.2M1.5 9h2.2M14.3 9h2.2M3.7 3.7l1.6 1.6M12.7 12.7l1.6 1.6M3.7 14.3l1.6-1.6M12.7 5.3l1.6-1.6" stroke-linecap="round"/>
				</g>
				<g class="fm350-anim-spin-ccw">
					<circle cx="17.2" cy="17.2" r="2.2"/>
					<path d="M17.2 12.8v1.4M17.2 20.2v1.4M12.8 17.2h1.4M20.2 17.2h1.4M14.1 14.1l1 1M19.3 19.3l1 1M14.1 20.3l1-1M19.3 15.1l1-1" stroke-linecap="round"/>
				</g>
			</svg>
		`);
	},
	// 串口通信：端口端子与动态脉冲数据流
	serial: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<rect x="2.5" y="5.5" width="19" height="13" rx="3.5"/>
				<circle cx="6.5" cy="12" r="1.5" fill="currentColor"/>
				<circle cx="12" cy="12" r="1.5" fill="currentColor"/>
				<circle cx="17.5" cy="12" r="1.5" fill="currentColor"/>
				<line class="fm350-anim-tx" x1="6.5" y1="1.5" x2="6.5" y2="5.5" stroke="currentColor" stroke-linecap="round"/>
				<line class="fm350-anim-rx" x1="17.5" y1="1.5" x2="17.5" y2="5.5" stroke="currentColor" stroke-linecap="round"/>
				<circle class="fm350-anim-pulse-point" cx="12" cy="12" r="3.2" stroke="currentColor" stroke-opacity="0.3"/>
			</svg>
		`);
	},
	// 模组控制：无线电基站天线与动态脉冲波
	radioMode: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<path d="M12 18v3M8 21h8" stroke-linecap="round"/>
				<circle cx="12" cy="15" r="2" fill="currentColor"/>
				<path class="fm350-anim-wave-1" d="M8.5 11.5a5 5 0 0 1 7 0" stroke-linecap="round"/>
				<path class="fm350-anim-wave-2" d="M5.5 8.5a9 9 0 0 1 13 0" stroke-linecap="round"/>
				<path class="fm350-anim-wave-3" d="M2.5 5.5a13.5 13.5 0 0 1 19 0" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 安全警示盾牌：高危锁闭与呼吸光环 (IMEI 维护)
	shieldDanger: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<path d="M12 2.5l7 3.2v6.1c0 5.4-3.5 9.8-7 11.2-3.5-1.4-7-5.8-7-11.2V5.7l7-3.2z"/>
				<line x1="12" y1="8" x2="12" y2="12.5" stroke-width="2" stroke-linecap="round"/>
				<circle class="fm350-anim-danger-blink" cx="12" cy="16.2" r="1.3" fill="currentColor"/>
			</svg>
		`);
	},
	// 硬件诊断芯片：微处理器与发光引脚
	diagnostic: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<rect x="5" y="5" width="14" height="14" rx="2.5"/>
				<rect class="fm350-anim-chip-die fm350-svg-breathe" x="9" y="9" width="6" height="6" rx="1" fill="currentColor" fill-opacity="0.15"/>
				<path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" stroke-linecap="round"/>
			</svg>
		`);
	},
	// 权威时间：时钟表盘与指针
	clock: function(cls) {
		return parseSvg(`
			<svg class="fm350-svg-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
				<circle class="fm350-svg-ping" cx="12" cy="12" r="9.2" stroke-opacity="0.3"/>
				<circle cx="12" cy="12" r="9.2"/>
				<path d="M12 6.8V12l3.4 2.1" stroke-linecap="round" stroke-linejoin="round"/>
				<circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/>
				<path d="M12 2.8v1.4M21.2 12h-1.4M12 21.2v-1.4M2.8 12h1.4" stroke-linecap="round" opacity="0.55"/>
			</svg>
		`);
	},
	// 端口雷达探测
	probe: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<circle cx="12" cy="12" r="9.5" stroke-opacity="0.3"/>
				<path class="fm350-anim-spin-cw fm350-svg-spin" d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5" stroke-linecap="round"/>
				<circle class="fm350-svg-breathe" cx="12" cy="12" r="2.2" fill="currentColor"/>
			</svg>
		`);
	},
	// SIM 卡切换
	simSwitch: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H14l5 5v12.5a2.5 2.5 0 0 1-2.5 2.5h-10A2.5 2.5 0 0 1 4 19.5v-15z"/>
				<path d="M8 12h8M13 9l3 3-3 3" stroke-linecap="round" stroke-linejoin="round"/>
			</svg>
		`);
	},
	// USB 模式切换
	usbMode: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<circle cx="12" cy="19" r="2" fill="currentColor"/>
				<path d="M12 17V5M12 5l-2.5 2.5M12 5l2.5 2.5"/>
				<path d="M12 12h4.5a1.5 1.5 0 0 0 1.5-1.5V9"/>
				<circle cx="18" cy="8" r="1.5"/>
				<path d="M12 14.5H7.5A1.5 1.5 0 0 1 6 13V11"/>
				<rect x="4.5" y="8" width="3" height="3"/>
			</svg>
		`);
	},
	// 模组重启 / 冷复位
	reboot: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l.67.75" stroke-linecap="round" stroke-linejoin="round"/>
			</svg>
		`);
	},
	// 备份原厂 IMEI
	backup: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
				<polyline points="17 21 17 13 7 13 7 21"/>
				<polyline points="7 3 7 8 15 8"/>
			</svg>
		`);
	},
	// 下发写入 IMEI
	writeKey: function(cls) {
		return parseSvg(`
			<svg class="fm350-btn-icon ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
				<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
			</svg>
		`);
	}
};

/* ---------------- 注入白色毛玻璃现代设计系统 ---------------- */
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
	var styleId = 'fm350-service-glass-styles';
	if (document.getElementById(styleId)) return;

	var css = `
		:root {
			/* 白色毛玻璃核心变量体系 (Light Glass Theme) */
			--fm-glass-bg: rgba(255, 255, 255, 0.76);
			--fm-glass-bg-hover: rgba(255, 255, 255, 0.92);
			--fm-glass-bg-card: rgba(255, 255, 255, 0.82);
			--fm-glass-border: rgba(255, 255, 255, 0.95);
			--fm-glass-border-subtle: rgba(226, 232, 240, 0.8);
			--fm-glass-border-focus: rgba(37, 99, 235, 0.45);
			--fm-glass-shadow: 0 10px 30px -4px rgba(15, 23, 42, 0.05), 0 4px 12px -2px rgba(15, 23, 42, 0.02);
			--fm-glass-shadow-hover: 0 16px 38px -4px rgba(37, 99, 235, 0.09), 0 6px 16px -2px rgba(15, 23, 42, 0.03);
			--fm-glass-blur: blur(22px) saturate(190%);

			/* 品牌与状态色彩 */
			--fm-primary: #2563eb;
			--fm-primary-dark: #1d4ed8;
			--fm-primary-gradient: linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%);
			--fm-primary-glow: 0 6px 20px -2px rgba(37, 99, 235, 0.35);

			--fm-danger: #ef4444;
			--fm-danger-gradient: linear-gradient(135deg, #f43f5e 0%, #e11d48 100%);
			--fm-danger-glow: 0 6px 20px -2px rgba(225, 29, 72, 0.35);

			--fm-success: #10b981;
			--fm-warning: #f59e0b;

			--fm-text-title: #0f172a;
			--fm-text-body: #334155;
			--fm-text-muted: #64748b;
			--fm-text-light: #94a3b8;
		}

		/* 页面容器整体微调 */
		.fm350-service-page {
			font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
			color: var(--fm-text-body);
			padding: 6px 0 36px 0;
			position: relative;
		}

		/* 顶部服务 Hero 看板 (Bento 态势展示) */
		.fm350-serv-hero {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.92) 0%, rgba(240, 246, 255, 0.85) 100%);
			backdrop-filter: var(--fm-glass-blur);
			-webkit-backdrop-filter: var(--fm-glass-blur);
			border: 1px solid var(--fm-glass-border);
			border-radius: 22px;
			padding: 22px 28px;
			box-shadow: var(--fm-glass-shadow), inset 0 1px 1px 0 rgba(255, 255, 255, 0.95);
			display: flex;
			align-items: center;
			justify-content: space-between;
			flex-wrap: wrap;
			gap: 18px;
			margin-bottom: 24px;
			position: relative;
			overflow: hidden;
			transition: all 0.3s ease;
		}
		.fm350-serv-hero:hover {
			box-shadow: var(--fm-glass-shadow-hover);
			transform: translateY(-1px);
		}
		.fm350-serv-hero::after {
			content: "";
			position: absolute;
			top: -45px; right: -45px;
			width: 180px; height: 180px;
			background: radial-gradient(circle, rgba(14, 165, 233, 0.12) 0%, transparent 70%);
			border-radius: 50%;
			pointer-events: none;
		}
		.fm350-hero-left {
			display: flex;
			align-items: center;
			gap: 16px;
			z-index: 1;
		}
		.fm350-hero-avatar {
			width: 58px;
			height: 58px;
			border-radius: 17px;
			background: linear-gradient(135deg, rgba(37, 99, 235, 0.12) 0%, rgba(14, 165, 233, 0.16) 100%);
			border: 1px solid rgba(255, 255, 255, 0.9);
			color: var(--fm-primary);
			display: flex;
			align-items: center;
			justify-content: center;
			box-shadow: 0 8px 18px -4px rgba(37, 99, 235, 0.18);
			position: relative;
			flex-shrink: 0;
		}
		.fm350-hero-meta h3 {
			margin: 0 0 5px 0;
			font-size: 1.35rem;
			font-weight: 700;
			display: flex;
			align-items: center;
			gap: 10px;
			color: var(--fm-text-title);
			letter-spacing: -0.01em;
		}
		.fm350-hero-meta p {
			margin: 0;
			font-size: 0.84rem;
			color: var(--fm-text-muted);
			display: flex;
			align-items: center;
			gap: 6px;
			flex-wrap: wrap;
		}

		/* 状态胶囊徽标 */
		.fm350-status-pill {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 3px 10px;
			border-radius: 999px;
			font-size: 0.74rem;
			font-weight: 600;
			background: rgba(16, 185, 129, 0.12);
			color: #047857;
			border: 1px solid rgba(16, 185, 129, 0.25);
		}
		.fm350-status-pill.is-offline {
			background: rgba(239, 68, 68, 0.12);
			color: #b91c1c;
			border-color: rgba(239, 68, 68, 0.25);
		}
		.fm350-dot-pulse {
			width: 7px;
			height: 7px;
			border-radius: 50%;
			background: currentColor;
			box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.35);
			animation: fm350-pulse-ring 2s infinite ease-in-out;
		}
		.fm350-status-pill.is-offline .fm350-dot-pulse {
			box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.35);
			animation: none;
		}

		/* Hero 右侧监控芯片 */
		.fm350-hero-chips {
			display: flex;
			align-items: center;
			gap: 10px;
			flex-wrap: wrap;
			z-index: 1;
		}
		.fm350-chip-badge {
			display: inline-flex;
			align-items: center;
			gap: 7px;
			background: rgba(255, 255, 255, 0.88);
			border: 1px solid rgba(226, 232, 240, 0.9);
			padding: 6px 14px;
			border-radius: 12px;
			font-size: 0.82rem;
			font-weight: 600;
			color: var(--fm-text-body);
			box-shadow: 0 2px 6px rgba(15, 23, 42, 0.03);
			transition: all 0.2s ease;
		}
		.fm350-chip-badge:hover {
			border-color: rgba(37, 99, 235, 0.3);
			background: #ffffff;
		}
		.fm350-chip-badge code {
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			color: var(--fm-primary);
			font-size: 0.84rem;
			background: rgba(37, 99, 235, 0.06);
			padding: 2px 6px;
			border-radius: 6px;
		}

		/* ---------------- 毛玻璃表单卡片 (Section) ---------------- */
		.fm350-service-page .cbi-map { margin: 0; }
		.fm350-service-page .cbi-map-descr {
			color: var(--fm-text-muted);
			font-size: 0.88rem;
			margin-bottom: 22px;
			padding-left: 4px;
			line-height: 1.5;
		}
		.fm350-service-page .cbi-section {
			background: var(--fm-glass-bg) !important;
			backdrop-filter: var(--fm-glass-blur) !important;
			-webkit-backdrop-filter: var(--fm-glass-blur) !important;
			border: 1px solid var(--fm-glass-border) !important;
			border-radius: 20px !important;
			padding: 24px 26px !important;
			box-shadow: var(--fm-glass-shadow), inset 0 1px 0 rgba(255, 255, 255, 0.95) !important;
			margin-bottom: 24px !important;
			transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1) !important;
			position: relative;
		}
		.fm350-service-page .cbi-section:hover {
			background: var(--fm-glass-bg-hover) !important;
			box-shadow: var(--fm-glass-shadow-hover), inset 0 1px 0 rgba(255, 255, 255, 0.95) !important;
		}

		/* 卡片标题与图标栏 */
		.fm350-service-page .cbi-section-legend,
		.fm350-service-page .cbi-section > h3 {
			font-size: 1.1rem !important;
			font-weight: 700 !important;
			color: var(--fm-text-title) !important;
			border-bottom: 1px solid rgba(226, 232, 240, 0.7) !important;
			padding-bottom: 14px !important;
			margin-bottom: 16px !important;
			display: flex !important;
			align-items: center !important;
			gap: 10px !important;
			letter-spacing: -0.01em;
		}
		.fm350-legend-icon {
			width: 26px;
			height: 26px;
			border-radius: 8px;
			background: rgba(37, 99, 235, 0.08);
			color: var(--fm-primary);
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex-shrink: 0;
		}
		.fm350-legend-icon svg {
			width: 17px;
			height: 17px;
		}

		.fm350-service-page .cbi-section-descr {
			font-size: 0.83rem !important;
			color: var(--fm-text-muted) !important;
			margin-bottom: 18px !important;
			line-height: 1.55 !important;
		}

		/* 表单项行样式 */
		.fm350-service-page .cbi-value {
			padding: 12px 0 !important;
			border-bottom: 1px dashed rgba(226, 232, 240, 0.65) !important;
			display: flex;
			align-items: center;
			flex-wrap: wrap;
			transition: background-color 0.15s ease;
		}
		.fm350-service-page .cbi-value:hover {
			background-color: rgba(248, 250, 252, 0.5);
			border-radius: 8px;
		}
		.fm350-service-page .cbi-value:last-child {
			border-bottom: none !important;
		}
		.fm350-service-page .cbi-value-title {
			font-size: 0.88rem !important;
			font-weight: 600 !important;
			color: #334155 !important;
			width: 26% !important;
			min-width: 140px !important;
		}
		.fm350-service-page .cbi-value-field {
			flex: 1 !important;
		}

		/* ---------------- IMEI 高危区域专属毛玻璃样式 ---------------- */
		.fm350-danger-card {
			background: linear-gradient(135deg, rgba(255, 255, 255, 0.90) 0%, rgba(255, 241, 242, 0.84) 100%) !important;
			border: 1px solid rgba(244, 63, 94, 0.3) !important;
			box-shadow: 0 10px 30px -4px rgba(225, 29, 72, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.95) !important;
		}
		.fm350-danger-card::before {
			content: "";
			position: absolute;
			top: 0; left: 0; right: 0;
			height: 3.5px;
			background: var(--fm-danger-gradient);
			border-radius: 20px 20px 0 0;
		}
		.fm350-danger-card .fm350-legend-icon {
			background: rgba(244, 63, 94, 0.12);
			color: #e11d48;
		}

		/* 冷复位危险操作卡片：图标 + 标题/说明 + 右侧按钮，窄屏纵向堆叠 */
		.fm350-service-page .fm350-danger-row {
			display: flex !important;
			align-items: center !important;
			gap: 14px !important;
			background: linear-gradient(135deg, rgba(255, 251, 245, 0.97), rgba(255, 241, 242, 0.92)) !important;
			border: 1px solid rgba(244, 63, 94, 0.26) !important;
			border-left: 1px solid rgba(244, 63, 94, 0.26) !important;
			border-radius: 16px !important;
			padding: 15px 17px !important;
			margin-top: 14px !important;
			box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 8px 20px -12px rgba(225, 29, 72, 0.22) !important;
		}
		.fm350-service-page .fm350-danger-row:hover,
		.fm350-service-page .fm350-danger-row:focus-within {
			background: linear-gradient(135deg, rgba(255, 252, 247, 0.99), rgba(255, 238, 240, 0.96)) !important;
			border-color: rgba(244, 63, 94, 0.38) !important;
		}
		.fm350-danger-icon {
			width: 40px;
			height: 40px;
			border-radius: 12px;
			background: rgba(244, 63, 94, 0.10);
			border: 1px solid rgba(244, 63, 94, 0.18);
			color: #e11d48;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
		}
		.fm350-danger-icon svg {
			width: 19px;
			height: 19px;
			display: block;
		}
		.fm350-danger-meta {
			flex: 1 1 auto;
			min-width: 0;
			display: flex;
			flex-direction: column;
			gap: 4px;
		}
		.fm350-danger-title {
			font-size: 0.92rem;
			font-weight: 700;
			color: #9f1239;
			line-height: 1.35;
			letter-spacing: -0.01em;
		}
		.fm350-danger-desc {
			font-size: 0.79rem;
			color: #64748b;
			line-height: 1.55;
			overflow-wrap: anywhere;
			white-space: normal;
		}
		.fm350-danger-action {
			flex: 0 0 auto;
			display: flex;
			align-items: center;
		}
		.fm350-danger-action .cbi-button-reset {
			min-width: 138px;
			min-height: 40px !important;
			padding: 8px 16px !important;
		}

		/* 输入框与选择控件优化 */
		.fm350-service-page input[type="text"],
		.fm350-service-page select {
			background: rgba(255, 255, 255, 0.92) !important;
			border: 1px solid var(--fm-glass-border-subtle) !important;
			border-radius: 11px !important;
			padding: 8px 14px !important;
			font-size: 0.88rem !important;
			color: #1e293b !important;
			transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
			outline: none !important;
			box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02) !important;
		}
		.fm350-service-page input[type="text"]:focus,
		.fm350-service-page select:focus {
			border-color: var(--fm-primary) !important;
			box-shadow: 0 0 0 3.5px rgba(37, 99, 235, 0.15), 0 2px 8px rgba(37, 99, 235, 0.08) !important;
			background: #ffffff !important;
		}
		.fm350-service-page .cbi-value-description {
			font-size: 0.79rem !important;
			color: var(--fm-text-muted) !important;
			margin-top: 6px !important;
			line-height: 1.5 !important;
			white-space: normal !important;
			overflow-wrap: anywhere;
		}
		.fm350-service-page textarea.cbi-input-textarea,
		.fm350-service-page textarea {
			width: 100% !important;
			max-width: 100% !important;
			min-height: 108px;
			box-sizing: border-box !important;
			background: rgba(255, 255, 255, 0.94) !important;
			border: 1px solid var(--fm-glass-border-subtle) !important;
			border-radius: 11px !important;
			padding: 10px 12px !important;
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
			font-size: 0.86rem !important;
			line-height: 1.6 !important;
			color: #1e293b !important;
			resize: vertical;
		}
		.fm350-service-page textarea:focus {
			border-color: var(--fm-primary) !important;
			box-shadow: 0 0 0 3.5px rgba(37, 99, 235, 0.15) !important;
			background: #fff !important;
			outline: none !important;
		}
		.fm350-service-page .fm350-ntp-status {
			display: block !important;
			width: 100%;
			max-width: 360px;
			box-sizing: border-box;
			padding: 0 !important;
			border: 1px solid rgba(203, 213, 225, 0.95) !important;
			border-radius: 14px !important;
			background: rgba(255, 255, 255, 0.92) !important;
			box-shadow: 0 4px 14px -8px rgba(15, 23, 42, 0.16) !important;
			font-family: inherit !important;
			font-size: 0.82rem !important;
			color: #334155 !important;
			line-height: 1.5 !important;
			white-space: normal !important;
			word-break: normal !important;
			overflow-wrap: anywhere;
			overflow: hidden;
		}
		.fm350-service-page .fm350-ntp-status.is-ok {
			border-color: rgba(16, 185, 129, 0.30) !important;
		}
		.fm350-service-page .fm350-ntp-status.is-warn {
			border-color: rgba(245, 158, 11, 0.38) !important;
			background: linear-gradient(135deg, #fffdf7 0%, #fff8eb 100%) !important;
		}
		.fm350-service-page .fm350-ntp-status.is-off {
			background: rgba(248, 250, 252, 0.92) !important;
		}
		.fm350-service-page .fm350-ntp-head {
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 10px 13px;
			background: rgba(248, 250, 252, 0.72);
			border-bottom: 1px solid rgba(226, 232, 240, 0.82);
		}
		.fm350-service-page .fm350-ntp-status.is-ok .fm350-ntp-head {
			background: linear-gradient(90deg, rgba(236, 253, 245, 0.96), rgba(240, 253, 250, 0.72));
			border-bottom-color: rgba(16, 185, 129, 0.18);
		}
		.fm350-service-page .fm350-ntp-status.is-warn .fm350-ntp-head {
			background: linear-gradient(90deg, rgba(255, 251, 235, 0.96), rgba(255, 247, 237, 0.72));
			border-bottom-color: rgba(245, 158, 11, 0.22);
		}
		.fm350-service-page .fm350-ntp-dot {
			width: 8px;
			height: 8px;
			border-radius: 50%;
			background: #94a3b8;
			box-shadow: 0 0 0 3px rgba(148, 163, 184, 0.15);
			flex: 0 0 auto;
		}
		.fm350-service-page .fm350-ntp-status.is-ok .fm350-ntp-dot {
			background: #10b981;
			box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
			animation: fm350-ntp-pulse 2.4s ease-in-out infinite;
		}
		.fm350-service-page .fm350-ntp-status.is-warn .fm350-ntp-dot {
			background: #f59e0b;
			box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.18);
		}
		@keyframes fm350-ntp-pulse {
			0%, 100% { box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16); }
			50% { box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.07); }
		}
		.fm350-service-page .fm350-ntp-title {
			display: block;
			margin: 0 !important;
			font-size: 0.84rem !important;
			font-weight: 700 !important;
			line-height: 1.4 !important;
			color: #334155;
			overflow-wrap: anywhere;
		}
		.fm350-service-page .fm350-ntp-status.is-ok .fm350-ntp-title { color: #047857; }
		.fm350-service-page .fm350-ntp-status.is-warn .fm350-ntp-title { color: #b45309; }
		.fm350-service-page .fm350-ntp-status.is-off .fm350-ntp-title { color: #64748b; }
		.fm350-service-page .fm350-ntp-kv-list {
			display: flex;
			flex-direction: column;
			padding: 7px 13px 8px;
		}
		.fm350-service-page .fm350-ntp-kv {
			display: grid;
			grid-template-columns: 4.7em minmax(0, 1fr);
			gap: 8px;
			align-items: baseline;
			padding: 4px 0;
			border-bottom: 1px dashed rgba(226, 232, 240, 0.62);
		}
		.fm350-service-page .fm350-ntp-kv:last-child {
			border-bottom: 0;
			padding-bottom: 2px;
		}
		.fm350-service-page .fm350-ntp-k {
			font-size: 0.74rem;
			font-weight: 500;
			color: #64748b;
			line-height: 1.5;
			white-space: nowrap;
		}
		.fm350-service-page .fm350-ntp-v {
			min-width: 0;
			font-size: 0.8rem;
			font-weight: 500;
			color: #1e293b;
			line-height: 1.5;
			overflow-wrap: anywhere;
			word-break: break-word;
		}
		.fm350-service-page .fm350-ntp-mono {
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-size: 0.77rem !important;
			letter-spacing: -0.01em;
		}
		.fm350-service-page .fm350-ntp-kv.is-error .fm350-ntp-v { color: #dc2626; }

		/* ---------------- 现代化按钮体系 (美观毛玻璃与交互) ---------------- */
		.fm350-service-page .cbi-button {
			display: inline-flex !important;
			align-items: center !important;
			justify-content: center !important;
			gap: 7px !important;
			padding: 8px 18px !important;
			border-radius: 12px !important;
			font-size: 0.86rem !important;
			font-weight: 600 !important;
			cursor: pointer !important;
			transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
			text-decoration: none !important;
			user-select: none !important;
			border: none !important;
		}

		/* 主要操作按钮 (蓝色渐变) */
		.fm350-service-page .cbi-button-apply {
			background: var(--fm-primary-gradient) !important;
			color: #ffffff !important;
			box-shadow: var(--fm-primary-glow) !important;
		}
		.fm350-service-page .cbi-button-apply:hover {
			filter: brightness(1.08) !important;
			transform: translateY(-1.5px) !important;
			box-shadow: 0 8px 24px -2px rgba(37, 99, 235, 0.42) !important;
		}
		.fm350-service-page .cbi-button-apply:active {
			transform: translateY(0.5px) scale(0.98) !important;
		}

		/* 危险 / 复位按钮 (玫瑰红渐变与警示毛玻璃) */
		.fm350-service-page .cbi-button-reset {
			background: linear-gradient(135deg, rgba(254, 242, 242, 0.95), rgba(255, 228, 230, 0.95)) !important;
			border: 1px solid rgba(244, 63, 94, 0.35) !important;
			color: #e11d48 !important;
			box-shadow: 0 2px 8px rgba(225, 29, 72, 0.08) !important;
		}
		.fm350-service-page .cbi-button-reset:hover {
			background: var(--fm-danger-gradient) !important;
			color: #ffffff !important;
			border-color: transparent !important;
			transform: translateY(-1.5px) !important;
			box-shadow: var(--fm-danger-glow) !important;
		}
		.fm350-service-page .cbi-button-reset:active {
			transform: translateY(0.5px) scale(0.98) !important;
		}

		/* 按钮内部内联 SVG 微标 */
		.fm350-btn-icon {
			width: 15px;
			height: 15px;
			flex-shrink: 0;
			vertical-align: -2px;
		}

		/* 状态微徽章 (AT Hold Badge) */
		.fm350-hold-badge {
			display: inline-block;
			background: rgba(255, 255, 255, 0.9);
			border: 1px solid rgba(203, 213, 225, 0.8);
			border-radius: 10px;
			padding: 8px 14px;
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-size: 0.82rem;
			color: #334155;
			line-height: 1.6;
			box-shadow: 0 2px 6px rgba(0, 0, 0, 0.02);
		}
		.fm350-hold-badge.is-warn {
			background: rgba(254, 242, 242, 0.95);
			border-color: rgba(239, 68, 68, 0.4);
			color: #b91c1c;
		}

		/* ---------------- SVG 动效关键帧 ---------------- */
		.fm350-svg-icon {
			width: 22px;
			height: 22px;
			display: block;
		}
		@keyframes fm350-spin-clockwise {
			from { transform: rotate(0deg); }
			to { transform: rotate(360deg); }
		}
		@keyframes fm350-spin-c-clockwise {
			from { transform: rotate(0deg); }
			to { transform: rotate(-360deg); }
		}
		.fm350-anim-spin-cw {
			transform-origin: 9px 9px;
			animation: fm350-spin-clockwise 7.5s linear infinite;
		}
		.fm350-anim-spin-ccw {
			transform-origin: 17.2px 17.2px;
			animation: fm350-spin-c-clockwise 5s linear infinite;
		}

		/* 串口收发数据流动效 */
		@keyframes fm350-data-tx {
			0%, 100% { opacity: 0.3; transform: translateY(0); }
			50% { opacity: 1; transform: translateY(2px); stroke: #0ea5e9; }
		}
		@keyframes fm350-data-rx {
			0%, 100% { opacity: 0.3; transform: translateY(0); }
			50% { opacity: 1; transform: translateY(-2px); stroke: #2563eb; }
		}
		.fm350-anim-tx { animation: fm350-data-tx 1.3s infinite ease-in-out; }
		.fm350-anim-rx { animation: fm350-data-rx 1.3s infinite ease-in-out 0.65s; }
		@keyframes fm350-pulse-pt {
			0%, 100% { transform: scale(0.9); opacity: 0.2; }
			50% { transform: scale(1.3); opacity: 0.8; }
		}
		.fm350-anim-pulse-point {
			transform-origin: 12px 12px;
			animation: fm350-pulse-pt 2s infinite ease-in-out;
		}

		/* 射频天线广播波 */
		@keyframes fm350-wave-pulse {
			0% { opacity: 0.2; }
			50% { opacity: 1; stroke: #2563eb; }
			100% { opacity: 0.2; }
		}
		.fm350-anim-wave-1 { animation: fm350-wave-pulse 2s infinite ease-in-out; }
		.fm350-anim-wave-2 { animation: fm350-wave-pulse 2s infinite ease-in-out 0.4s; }
		.fm350-anim-wave-3 { animation: fm350-wave-pulse 2s infinite ease-in-out 0.8s; }

		/* 危险闪烁 */
		@keyframes fm350-danger-blink {
			0%, 100% { opacity: 0.35; }
			50% { opacity: 1; filter: drop-shadow(0 0 4px #ef4444); }
		}
		.fm350-anim-danger-blink { animation: fm350-danger-blink 1.8s ease-in-out infinite; }

		@keyframes fm350-pulse-ring {
			0%, 100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.4); }
			50% { box-shadow: 0 0 0 4px rgba(16, 185, 129, 0); }
		}

		/* ---------------- 移动网络二态开关 (iOS/macOS 白色毛玻璃风格) ---------------- */
		.fm350-radio-switch {
			display: flex;
			align-items: center;
			gap: 16px;
			flex-wrap: wrap;
		}
		.fm350-switch-track {
			position: relative;
			flex: none;
			box-sizing: border-box;
			width: 56px;
			height: 32px;
			border-radius: 999px;
			background: rgba(148, 163, 184, 0.38);
			border: 1px solid rgba(148, 163, 184, 0.55);
			cursor: pointer;
			outline: none;
			transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
			box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.05);
		}
		.fm350-switch-track.is-on {
			background: var(--fm-primary-gradient);
			border-color: rgba(37, 99, 235, 0.85);
			box-shadow: 0 4px 14px -2px rgba(37, 99, 235, 0.38), inset 0 1px 1px rgba(255, 255, 255, 0.4);
		}
		.fm350-switch-track.is-unknown {
			border-style: dashed;
		}
		.fm350-switch-track.is-busy {
			cursor: progress;
			opacity: 0.65;
		}
		.fm350-switch-track:focus-visible {
			box-shadow: 0 0 0 3.5px rgba(37, 99, 235, 0.28);
		}
		.fm350-switch-knob {
			position: absolute;
			top: 3.5px;
			left: 4px;
			width: 23px;
			height: 23px;
			border-radius: 50%;
			background: #ffffff;
			box-shadow: 0 2px 6px rgba(15, 23, 42, 0.25);
			transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
		}
		.fm350-switch-track.is-on .fm350-switch-knob {
			transform: translateX(25px);
		}
		.fm350-switch-meta {
			display: flex;
			flex-direction: column;
			gap: 3px;
			min-width: 0;
		}
		.fm350-switch-state {
			font-size: 0.88rem;
			font-weight: 600;
			color: #334155;
		}
		.fm350-switch-state.is-off {
			color: #b45309;
		}
		.fm350-switch-hint {
			font-size: 0.78rem;
			color: var(--fm-text-muted);
		}

		/* ---------------- 移动端与响应式适配 ---------------- */
		@media (max-width: 767px) {
			.fm350-serv-hero { padding: 18px 20px; gap: 14px; }
			.fm350-service-page .cbi-section { padding: 18px 18px !important; }
			.fm350-service-page .cbi-value { align-items: flex-start !important; padding: 11px 0 !important; }
			.fm350-service-page .cbi-value-title { width: 100% !important; min-width: 0 !important; margin-bottom: 6px; line-height: 1.35; }
			.fm350-service-page .cbi-value-description { margin-top: 6px !important; line-height: 1.55 !important; }
			.fm350-service-page .cbi-section-legend,
			.fm350-service-page .cbi-section > h3 { flex-wrap: wrap; }
			.fm350-hero-meta h3 { flex-wrap: wrap; }
			.fm350-hold-badge { word-break: break-all; }
			.fm350-service-page .cbi-button { width: 100%; margin-top: 4px; }
			.fm350-service-page .fm350-danger-row { flex-wrap: wrap; align-items: flex-start !important; gap: 11px !important; padding: 13px 13px !important; }
			.fm350-danger-meta { flex: 1 1 calc(100% - 56px); }
			.fm350-danger-action { flex: 1 1 100%; }
			.fm350-danger-action .cbi-button-reset { width: 100%; margin-top: 0 !important; }
			.fm350-service-page .fm350-ntp-status { max-width: 100%; }
		}
		@media (max-width: 480px) {
			.fm350-serv-hero { padding: 14px 16px; border-radius: 16px; }
			.fm350-service-page .cbi-section { padding: 15px 14px !important; border-radius: 16px !important; }
			.fm350-service-page .cbi-map-descr { margin-bottom: 14px; }
		}
	`;

	var style = E('style', { 'id': styleId }, css);
	document.head.appendChild(style);
}

return view.extend({
	/* 页面加载只做 sysfs 只读扫描（probe=0）：不做逐口独占探测、不碰 AT 通道。
	 * 模组未识别时本页必须在亚秒内渲染完成 —— 此前 load 即 probe=1 + AT 透传，
	 * 后端慢时经 rpcd 同步转发把整个 ubus 通道堵住，高级配置页会拖垮全局 LuCI。
	 * 占用探测只由「重新探测扫描」按钮显式触发。 */
	load: function() {
		return Promise.all([
			uci.load('fm350'),
			api.info(),
			api.imeiRead(),
			api.ports('0'),
			api.time()
	,
			api.cssReady()
		]);
	},

	render: function(data) {
		FmIcons.ensureCss();
		api.injectCss();
		injectFrostedGlassTheme();
		api.injectMobileCss();

		var info = (data[1] && data[1].ok && data[1].value) || {};
		var imei = (data[2] && data[2].ok && data[2].value) || {};
		var portsRes = data[3] || {};
		var pdata = (portsRes.ok && portsRes.value) || {};
		var timeRes = data[4] || {};
		var timeInfo = (timeRes.ok && timeRes.value) || { enabled: true, source: 'device' };
		var portList = pdata.ports || [];
		var atStats = pdata.stats || {};
		/* 端口扫描失败原因：用于在 AT 串口管理区给出显式诊断，
		   而不是让用户面对一个静默的空下拉框 */
		var portsError = portsRes.ok ? '' : (portsRes.error || _('后端无响应'));
		var curPort = pdata.current
			|| uci.get('fm350', 'main', 'at_port')
			|| '/dev/ttyUSB1';
		var writeEnabled = ('' + uci.get('fm350', 'main', 'imei_write')) === '1'
			|| imei.write_enabled === true;

		var isExclOk = atStats.open === true && (!atStats.other_pids || atStats.other_pids.length === 0);
		/* CFUN 状态不再阻塞页面渲染：渲染时按「状态未知」绘制，render 完成后
		   异步拉取并注入（见下方 _radio 选项与 fetchCfun）。 */
		var cfunNow = null;

		var m, s, o;

		m = new form.Map('fm350', _('FM350 服务设置'),
			_('守护进程 fm350d 核心运行参数与硬件交互。除「本地 API 端口」需重启服务生效外，其余修改保存后即时生效。'));

		/* ---------------- 一、服务设置 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('守护进程设置'));
		s.anonymous = false;

		o = s.option(form.Flag, 'enabled', _('启用守护进程'),
			_('关闭后将停止后台周期巡检与断线重拨逻辑，LuCI 页面仍可手动下发指令'));
		o.default = '1';

		o = s.option(form.Value, 'poll_interval', _('巡检周期（秒）'),
			_('守护进程巡检 PDP 驻网状态与补齐默认路由的间隔，最小设定 5 秒'));
		o.datatype = 'and(uinteger,min(5))';
		o.default = '30';

		o = s.option(form.Value, 'api_port', _('本地 API 端口'),
			_('仅监听 127.0.0.1 供 rpcd ucode 代理调用，默认 8766，不对外网及局域网开放'));
		o.datatype = 'and(port,min(1))';
		o.default = '8766';

		/* ---------------- 一之二、蜂窝接口与网关 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('蜂窝接口与网关'));
		s.description = _('RNDIS 数据通道不提供 DHCP，IPv4 由守护静态配置。默认 auto 模式会'
			+ '按同网段 .1 推导网关并实测其 ARP 是否可解析：可达则按「/24 + 网关」下发默认路由，'
			+ '不可达自动回退到无网关的 onlink 设备路由（旧行为）。'
			+ '无网关方案依赖模组对任意公网 IP 做 ARP 代理，部分运营商下会完全不通。');
		s.anonymous = false;

		o = s.option(form.ListValue, 'gateway_mode', _('网关模式'),
			_('auto：推导并实测同网段 .1 网关，失败自动回退；static：使用下方指定网关；off：不使用网关（/32 + onlink 直连）'));
		o.value('auto', _('auto（自动推导并实测）'));
		o.value('static', _('static（指定网关）'));
		o.value('off', _('off（无网关 onlink 直连）'));
		o.default = 'auto';
		o.rmempty = false;

		o = s.option(form.Value, 'gateway', _('静态网关'),
			_('gateway_mode=static 时必填；auto 模式实测成功后会把实际网关回写到此处，便于排查'));
		o.datatype = 'ip4addr';
		o.depends('gateway_mode', 'static');
		o.rmempty = false;

		o = s.option(form.Value, 'netmask', _('子网掩码'),
			_('留空表示由网关模式决定：有网关取 255.255.255.0，无网关取 255.255.255.255'));
		o.datatype = 'ip4addr';
		o.rmempty = true;

		o = s.option(form.Flag, 'data_guard', _('数据面健康巡检与自愈'),
			_('网卡出现「tx_errors 持续上涨而 tx_packets 不动」（RNDIS 数据端点 stall）时，'
				+ '按「复位数据网卡 → 重新拨号 → 重启模组」三级依次恢复，各级之间冷却 5 分钟'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Value, 'data_guard_rounds', _('自愈触发轮数'),
			_('连续多少轮判定数据面无进展才触发自愈，最小 1 轮'));
		o.datatype = 'and(uinteger,min(1))';
		o.default = '3';
		o.depends('data_guard', '1');

		o = s.option(form.ListValue, 'unbound_policy', _('RNDIS 未绑定时的自愈策略'),
			_('模组侧「TX 持续增长、rx_packets 恒为 0」说明 RNDIS 未绑定到 PDN。'
				+ '已刷配套固件（atproxy 2.3.0）时模组内部会自动完成绑定；'
				+ '没有配套固件的设备不能永久停止主机侧自愈，否则真实故障也不再尝试恢复。'
				+ '三种策略下 IPv6 子接口维护都会被抑制，不产生周期性抖动'));
		o.value('auto', _('auto（自动等待绑定与恢复）'));
		o.value('assisted', _('assisted（配套固件抑制自愈）'));
		o.value('legacy', _('legacy（保留主机侧分级自愈）'));
		o.default = 'auto';
		o.rmempty = false;

		o = s.option(form.Value, 'unbound_fallback_secs', _('配套固件等待时长（秒）'),
			_('仅 auto 生效：抑制主机侧自愈、等待模组内部完成绑定的时长。'
				+ '超时后自动恢复主机侧分级自愈并打印告警，确保未刷配套固件的设备不会永久躺平'));
		o.datatype = 'uinteger';
		o.validate = function(section_id, value) {
			var n = parseInt(value, 10);
			if (/^\d+$/.test(value) && n >= 30 && n <= 3600)
				return true;
			return _('请输入 30-3600 的整数秒数');
		};
		o.default = '600';
		o.rmempty = false;
		o.depends('unbound_policy', 'auto');

		/* ---------------- 一之三、强制 DNS ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('强制 DNS'));
		s.description = _('拨号成功后，插件会把下面四组公共 DNS 直接写入自己创建的 '
			+ 'fm350 / fm350v6 接口，并关闭 peerdns，覆盖运营商通过 AT+GTDNS / '
			+ 'AT+CGCONTRDP 上报的 DNS。IPv6 DNS 同时写入 dhcp.lan.dns 通告给局域网，'
			+ '优先由 odhcpd 下发，odhcpd 未运行时由 dnsmasq 兜底。'
			+ '修改保存后由守护在下一轮巡检自动下发，无需重拨；'
			+ '关闭开关后则从下次拨号起恢复运营商 DNS；某一项留空则跳过该项。');
		s.anonymous = false;

		o = s.option(form.Flag, 'dns_force', _('启用强制 DNS'),
			_('关闭后不再覆盖：从下次拨号起沿用模组上报的运营商 DNS'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Value, 'dns4_primary', _('IPv4 首选 DNS'),
			_('建议值 119.29.29.29（DNSPod）'));
		o.datatype = 'ip4addr';
		o.default = '119.29.29.29';
		o.rmempty = false;
		o.depends('dns_force', '1');

		o = s.option(form.Value, 'dns4_secondary', _('IPv4 备用 DNS'),
			_('建议值 223.5.5.5（阿里云）'));
		o.datatype = 'ip4addr';
		o.default = '223.5.5.5';
		o.rmempty = false;
		o.depends('dns_force', '1');

		o = s.option(form.Value, 'dns6_primary', _('IPv6 首选 DNS'),
			_('建议值 2402:4e00::（DNSPod）'));
		o.datatype = 'ip6addr';
		o.default = '2402:4e00::';
		o.rmempty = false;
		o.depends('dns_force', '1');

		o = s.option(form.Value, 'dns6_secondary', _('IPv6 备用 DNS'),
			_('建议值 2400:3200::1（阿里云）'));
		o.datatype = 'ip6addr';
		o.default = '2400:3200::1';
		o.rmempty = false;
		o.depends('dns_force', '1');

		/* ---------------- 一之四、权威 NTP 时间同步 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('时间同步（NTP）'));
		s.description = _('独立的权威时间源：daemon 周期性向 NTP 服务器校准时钟偏移，'
			+ '短信发件时间、事件与任务时间戳均以此为准；未同步或同步失败时如实回退设备时钟，'
			+ '不阻塞拨号、巡检与 LuCI。修改保存后下一轮同步周期生效。');
		s.anonymous = false;

		o = s.option(form.Flag, 'ntp_enable', _('启用 NTP 时间同步'),
			_('关闭后不再发起 NTP 查询，业务时间回退设备时钟'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.DynamicList, 'ntp_servers', _('NTP 服务器'),
			_('按顺序尝试，最多 8 个；支持域名、IP 或 host:port。默认使用 '
				+ 'ntp.tencent.com、time.cloudflare.com、ntp.aliyun.com'));
		o.placeholder = _('输入地址后点击 + 添加');
		o.default = 'ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com';
		o.rmempty = false;
		o.allowduplicates = false;
		o.depends('ntp_enable', '1');
		/* 后端与 UCI 保存逗号分隔字符串；界面使用可增删的地址列表（与 DNS 列表一致），
		 * 每项独立输入框 + × 删除，底部输入框 + 添加。 */
		o.cfgvalue = function(section_id) {
			var raw = uci.get('fm350', section_id || 'main', 'ntp_servers');
			if (raw == null || raw === '')
				raw = this.default;
			return splitNtpServers(raw);
		};
		o.onchange = function(ev, section_id, value) {
			if (Array.isArray(value) && value.length > 8)
				ui.addNotification(_('NTP 服务器最多 8 个，超出部分保存时会被忽略'), 'warning');
		};
		o.write = function(section_id, formvalue) {
			var items = splitNtpServers(formvalue);
			var cleaned = [];
			items.forEach(function(v) {
				if (cleaned.indexOf(v) === -1 && cleaned.length < 8) cleaned.push(v);
			});
			uci.set('fm350', section_id || 'main', 'ntp_servers', cleaned.join(','));
		};
		o.validate = function(section_id, value) {
			/* CBI 校验器挂在列表容器 div 上，触发校验时传入的 value 恒为空串；
			 * 此时应从控件实例读取完整条目数组。新增输入框的即时校验传入的是
			 * 字符串，直接按单项校验并拒绝空白/逗号。 */
			var items;
			if (Array.isArray(value)) {
				items = splitNtpServers(value);
			} else if (value != null && String(value).trim() !== '') {
				if (/[\s,]/.test(String(value).trim()))
					return _('服务器地址格式非法：') + String(value).trim();
				items = splitNtpServers(value);
			} else {
				var elem = this.getUIElement(section_id);
				items = splitNtpServers(elem && typeof elem.getValue === 'function'
					? elem.getValue() : this.cfgvalue(section_id));
			}
			if (items.length < 1 || items.length > 8)
				return _('请输入 1-8 个服务器地址');
			var seen = {};
			for (var i = 0; i < items.length; i++) {
				if (seen[items[i]])
					return _('服务器地址重复：') + items[i];
				seen[items[i]] = true;
				if (!/^(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9][A-Za-z0-9.-]*)(:\d{1,5})?$/.test(items[i]))
					return _('服务器地址格式非法：') + items[i];
				var m = /:(\d{1,5})$/.exec(items[i]);
				if (m && (parseInt(m[1], 10) < 1 || parseInt(m[1], 10) > 65535))
					return _('端口必须在 1-65535 之间：') + items[i];
			}
			return true;
		};

		o = s.option(form.Value, 'ntp_sync_interval', _('同步周期（秒）'),
			_('60-86400 秒，默认 1800 秒（30 分钟）。启动后立即同步一次，之后按此周期校准'));
		o.datatype = 'and(uinteger,min(60),max(86400))';
		o.default = '1800';
		o.rmempty = false;
		o.depends('ntp_enable', '1');

		o = s.option(form.DummyValue, '_ntp_status', _('当前时间同步状态'));
		o.description = _('实时读取后端权威时间源快照，不触碰 AT 串口；NTP 同步失败时保留上次偏移量并回退设备时钟');
		o.rawhtml = true;
		o.cfgvalue = function() { return ntpStatusNode(timeInfo); };

		o = s.option(form.Button, '_btn_ntp_sync', _('手动同步'));
		o.inputtitle = _('立即同步时间');
		o.inputstyle = 'apply';
		o.description = _('请求后端立即执行一轮 NTP 同步（后台 1 秒内响应），完成后自动刷新上方状态');
		o.onclick = function() {
			var baseline = timeInfo.lastAttemptAtMs || 0;
			return api.timeSync().then(function(res) {
				if (!res || !res.ok) {
					ui.addNotification(null,
						E('p', _('同步请求失败：') + ((res && res.error) || _('未知错误'))), 'danger');
					return;
				}
				var tries = 0;
				function poll() {
					return api.time().then(function(r) {
						var t = (r && r.ok) ? r.value : null;
						if (t)
							updateNtpStatusNode(t);
						tries++;
						if (t && !t.syncing && t.lastAttemptAtMs > baseline) {
							if (t.lastError) {
								ui.addNotification(null,
									E('p', _('NTP 同步失败：') + t.lastError), 'danger');
							} else {
								ui.addNotification(null,
									E('p', _('NTP 时间同步成功，来源：') + t.server), 'success');
							}
							return;
						}
						if (tries >= 16) {
							ui.addNotification(null,
								E('p', _('已提交同步请求，仍在等待结果，请稍后刷新页面查看')), 'info');
							return;
						}
						return new Promise(function(resolve) {
							setTimeout(resolve, 500);
						}).then(poll);
					});
				}
				return poll();
			});
		};

		/* ---------------- 二、IPv6 接口 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('IPv6 接口'));
		s.description = _('默认走 dhcpv6 模式：交给 netifd 的 odhcp6c 在用户态收 RA/'
			+ 'DHCPv6，不受内核 accept_ra 影响，并可把 /64 前缀委派给 LAN。'
			+ 'ra 模式由内核按运营商 RA 自动配置；static 模式把模组侧地址以 /128 '
			+ '静态写入；off 不托管 IPv6。修改保存后需重新拨号（或重启服务）才会生效。');
		s.anonymous = false;

		o = s.option(form.Flag, 'ipv6', _('启用 IPv6 子接口'),
			_('关闭后不再创建 fm350v6 子接口，蜂窝侧仅使用 IPv4'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.ListValue, 'v6_mode', _('IPv6 获取方式'),
			_('dhcpv6：交给 netifd 的 odhcp6c（与主流第三方插件同款，推荐）——'
				+ 'odhcp6c 在用户态自己收 RA，不受内核 accept_ra 影响，'
				+ '并可把 /64 前缀委派给 LAN；'
				+ 'ra：由内核按运营商 RA 自动配置；'
				+ 'static：把模组侧地址以 /128 静态写入并补无网关默认路由；'
				+ 'off：不托管 IPv6'));
		o.value('dhcpv6', _('dhcpv6（odhcp6c 获取/委派）'));
		o.value('ra', _('ra（内核按运营商 RA 自动配置）'));
		o.value('static', _('static（模组侧地址静态写入）'));
		o.value('off', _('off（不托管 IPv6）'));
		o.default = 'dhcpv6';
		o.rmempty = false;
		o.depends('ipv6', '1');

		o = s.option(form.Value, 'v6_poll_interval', _('IPv6 模组轮询周期（秒）'),
			_('守护进程会按此周期通过 AT+CGPADDR/AT+CGCONTRDP 读取模组侧最新 IPv6；发现模组侧 IPv6 变化时会把它静态应用到 IPv6 接口。设为 0 可关闭独立 V6 轮询'));
		o.datatype = 'uinteger';
		o.validate = function(section_id, value) {
			var n = parseInt(value, 10);
			if (/^\d+$/.test(value) && (n === 0 || n >= 60))
				return true;
			return _('请输入 0，或不小于 60 的整数秒数');
		};
		o.default = '300';
		o.rmempty = false;
		o.depends('ipv6', '1');

		o = s.option(form.Value, 'v6_refresh_interval', _('IPv6 定时刷新周期（秒）'),
			_('守护进程会按此周期校验接口上的 IPv6 地址并按需重新应用模组侧地址；设为 0 可关闭定时刷新。即使关闭，巡检发现没有有效全局 IPv6 时仍会自动恢复'));
		o.datatype = 'uinteger';
		o.validate = function(section_id, value) {
			var n = parseInt(value, 10);
			if (/^\d+$/.test(value) && (n === 0 || n >= 60))
				return true;
			return _('请输入 0，或不小于 60 的整数秒数');
		};
		o.default = '1800';
		o.rmempty = false;
		o.depends('ipv6', '1');

		/* ---------------- 三、AT 串口管理 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('AT 串口管理'));
		s.description = _('插件独占 AT 口：fm350d 运行期间持续持有该端口并申请排他锁，'
			+ '其它申请排他锁的程序将无法并发争抢；若有进程绕过锁强开，下方状态栏将直接列出其 PID。'
			+ '候选端口带内核驱动标识与占用探测。★ 标记的为稳定路径：'
			+ 'udev 环境下是 /dev/serial/by-id/…（含 USB 序列号）；'
			+ '精简固件（无 udev）下由内核 sysfs 的 USB 物理拓扑推导（形如 usb-usb2-2-1:1.6）。'
			+ '两者都指向同一物理接口，USB 重枚举后 ttyUSB 编号漂移时依然有效，推荐优先选用。'
			+ '更改端口保存即生效。');

		/* 扫描失败或未发现候选端口时，给出显式诊断与操作指引，
		   而不是只留下一个空下拉框让用户无从下手 */
		if (portsError || portList.length === 0) {
			o = s.option(form.DummyValue, '_port_scan_warn', _('端口扫描状态'));
			o.rawhtml = true;
			o.cfgvalue = function() {
				var msg = portsError
					? _('后端扫描失败：') + portsError
						+ _('。请确认 /usr/sbin/fm350d 已安装且可由 rpcd 执行'
							+ '（重装后执行 /etc/init.d/rpcd reload），'
							+ '或直接使用下方「手动输入其他路径…」。')
					: _('未发现任何候选串口（/dev/ttyUSB*、/dev/ttyACM*）。'
						+ '请确认模组已正确枚举（在终端执行 ls /dev/ttyUSB* 核对），'
						+ '或直接使用下方「手动输入其他路径…」。');
				return E('div', { 'class': 'fm350-hold-badge is-warn' }, msg);
			};
		}

		var latestPortList = portList.slice();

		function portValue(p) {
			return p.by_id || p.stable || p.path;
		}
		function findPortForValue(list, value) {
			if (!value) return null;
			for (var i = 0; i < list.length; i++) {
				var p = list[i];
				if (p.path === value || p.by_id === value || p.stable === value || portValue(p) === value)
					return p;
			}
			return null;
		}
		function portIfaceTag(p) {
			var m = /:(\d+\.\d+)$/.exec(p.stable || '');
			if (m) return _('接口 ') + m[1];
			if (p.interface && p.interface !== 'USB COM Port') return p.interface;
			return '';
		}
		function portStatusText(p, isCur) {
			if (isCur) return p.at_ok === true ? _('当前使用 · AT 已应答') : _('当前使用');
			if (p.at_ok === true) return _('AT 已应答');
			if (p.at_ok === false) return _('未应答 AT');
			if (p.busy === true) return _('被占用');
			if (p.busy === false) return _('空闲');
			return _('待探测');
		}
		function portLabel(p, selected) {
			var isCur = p.current || (selected && (
				selected === p.path || selected === p.by_id ||
				selected === p.stable || selected === portValue(p)));
			var parts = [ (isCur ? '★ ' : '') + (p.name || p.path.replace(/^\/dev\//, '')) ];
			var iface = portIfaceTag(p);
			if (iface) parts.push(iface);
			parts.push(portStatusText(p, isCur));
			if (!p.likely_fm350) parts.push(_('非 FM350'));
			return parts.join(' · ');
		}
		function buildPortItems(list, selected) {
			var items = [];
			var seen = {};
			var ordered = list.slice().sort(function(a, b) {
				var ac = (a.current || portValue(a) === selected || a.path === selected) ? 1 : 0;
				var bc = (b.current || portValue(b) === selected || b.path === selected) ? 1 : 0;
				if (ac !== bc) return bc - ac;
				var at = a.at_ok === true ? 1 : 0, bt = b.at_ok === true ? 1 : 0;
				if (at !== bt) return bt - at;
				return (a.name || '').localeCompare(b.name || '');
			});
			ordered.forEach(function(p) {
				var v = portValue(p);
				if (seen[v]) return;
				seen[v] = true;
				items.push([ v, portLabel(p, selected) ]);
			});
			if (selected && selected !== '__custom__' && !seen[selected])
				items.unshift([ selected, selected + _('（当前配置）') ]);
			items.push([ '__custom__', _('手动输入其他路径…') ]);
			return items;
		}
		function currentPortValue() {
			var saved = uci.get('fm350', 'main', 'at_port') || pdata.current || '/dev/ttyUSB1';
			var match = findPortForValue(latestPortList, saved);
			return match ? portValue(match) : saved;
		}

		var curPortValue = currentPortValue();
		var curPort = curPortValue;

		var atPortOption = o = s.option(form.ListValue, 'at_port', _('AT 端口选择'),
			_('候选端口来自后端扫描；每项显示接口号与 AT 应答状态，'
				+ 'AT 应答正常的口会排在前面。点击「重新探测扫描」可刷新识别结果'));
		o.default = '/dev/ttyUSB1';
		o.rmempty = false;
		o.forcewrite = true;
		o.cfgvalue = function(section_id) {
			return currentPortValue();
		};

		buildPortItems(latestPortList, curPortValue).forEach(function(it) {
			o.value(it[0], it[1]);
		});

		o.write = function(section_id, formvalue) {
			if (formvalue === '__custom__')
				formvalue = (this.section.getOption('_at_port_manual').formvalue(section_id) || '').trim();

			if (!formvalue)
				return;

			var matched = findPortForValue(latestPortList, formvalue);
			if (matched)
				formvalue = portValue(matched);

			uci.set('fm350', section_id, 'at_port', formvalue);
		};

		function refreshPortSelect(list) {
			if (!Array.isArray(list) || list.length === 0)
				return;
			latestPortList = list.slice();
			/* widget.node 是 CBI 外层容器，真正的 <select> 是带 widget.* id 的节点 */
			var el = document.getElementById('widget.cbid.fm350.main.at_port');
			if (!el) {
				var widget = atPortOption.getUIElement(s.section);
				var node = widget && widget.node;
				el = node ? (node.tagName === 'SELECT' ? node : node.querySelector('select')) : null;
			}
			if (!el)
				return;
			var selected = el.value;
			var items = buildPortItems(latestPortList, selected);
			el.innerHTML = '';
			items.forEach(function(it) {
				var optEl = document.createElement('option');
				optEl.value = it[0];
				optEl.textContent = it[1];
				el.appendChild(optEl);
			});
			var valid = false;
			for (var i = 0; i < items.length; i++) {
				if (items[i][0] === selected) { valid = true; break; }
			}
			if (!valid && items.length)
				selected = items[0][0];
			el.value = selected;
			if (typeof el.dispatchEvent === 'function')
				el.dispatchEvent(new Event('change', { bubbles: true }));
		}

		/* 页面先用 probe=0 秒开，随后后台静默发 AT 识别真正的 AT 口，
		 * 结果回来后就地刷新下拉选项（不阻塞首屏、不改已选端口）。 */
		function autoProbePorts() {
			api.ports('1').then(function(res) {
				if (res && res.ok && res.value && Array.isArray(res.value.ports) && res.value.ports.length)
					refreshPortSelect(res.value.ports);
			}).catch(function() {});
		}

		var hasAnyStable = latestPortList.some(function(p) {
			return !!(p.by_id || p.stable);
		});

		/* 稳定路径不可用时的显式说明：不要让用户面对一个「推荐选 ★」
		   却永远看不到 ★ 的下拉框。给出后端实际能力与替代方案。 */
		if (!hasAnyStable && latestPortList.length > 0) {
			var stableHint = s.option(form.DummyValue, '_stable_hint', _('稳定路径可用性'));
			stableHint.rawhtml = true;
			stableHint.cfgvalue = function() {
				return E('div', { 'class': 'fm350-hold-badge' },
					_('本设备未提供稳定路径：后端既未发现 udev 生成的 '
						+ '/dev/serial/by-id，也无法从 sysfs 推导 USB 拓扑标识。'
						+ '此时请优先选择「疑似 FM350」标注的口；若 USB 重枚举后 '
						+ 'ttyUSB 编号漂移导致失联，重新保存一次端口即可。'));
			};
		}

		o = s.option(form.Value, '_at_port_manual', _('自定义 AT 端口'),
			_('仅在上方选择「手动输入其他路径…」时生效。填写绝对路径，例如 /dev/ttyUSB2'));
		o.cfgvalue = function() { return ''; };
		o.write = function() {};
		o.depends('at_port', '__custom__');

		o = s.option(form.Button, '_port_probe', _('端口占用探测'));
		o.inputtitle = _('重新探测扫描');
		o.inputstyle = 'apply';
		o.description = _('主动触发后端扫描候选 AT 端口与占用状态。不会修改已保存的配置项');
		o.onclick = function() {
			return api.ports('1').then(function(res) {
				if (!res || !res.ok) {
					ui.addNotification(null,
						E('p', _('探测失败：') + ((res && res.error) || _('未知错误'))), 'danger');
					return;
				}

				var plist = res.ports || [];
				var atPorts = plist.filter(function(p) { return p.current || p.at_ok === true; });
				refreshPortSelect(plist);

				var list = plist.map(function(p) {
					return portLabel(p, null);
				});

				ui.addNotification(null, E('div', {}, [
					E('p', {}, _('探测完成：') + (atPorts.length
						? _('已识别 ') + atPorts.length + _(' 个 AT 应答口，已刷新下拉选项')
						: _('未发现应答 AT 的端口'))),
					E('p', { 'style': 'font-size:0.85em;opacity:0.85;' },
						list.length ? list.join('；') : _('未发现候选端口'))
				]), atPorts.length ? 'info' : 'warning');
			});
		};

		o = s.option(form.DummyValue, '_at_hold', _('AT 口当前状态'));
		o.description = _('实时遥测：持续排他独占持有时长、打开与释放计数，以及是否存在并发冲突进程');
		o.rawhtml = true;
		o.cfgvalue = function() {
			var hold = atStats.open === true
				? (_('已独占持有时长：') + (atStats.held_secs || 0) + _(' 秒'))
				: _('尚未打开（等待首次通信请求激活）');

			var others = atStats.other_pids || [];
			var isWarn = others.length > 0;
			var excl = atStats.open !== true ? ''
				: (others.length
					? _(' ｜ 警告：另有 ') + others.length + _(' 个进程占用中（PID: ') + others.join('、') + _('），独占已被破坏！')
					: _(' ｜ 独占有效：无冲突进程'));

			var statsText = _(' ｜ 累计打开 ') + (atStats.opens || 0) + _(' 次 / 释放 ') + (atStats.releases || 0) + _(' 次');
			return E('div', { 'class': 'fm350-hold-badge' + (isWarn ? ' is-warn' : '') }, hold + excl + statsText);
		};

		o = s.option(form.ListValue, 'baudrate', _('串行波特率'));
		[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].forEach(function(b) {
			o.value(String(b), String(b));
		});
		o.default = '115200';

		o = s.option(form.Value, 'at_timeout', _('指令超时上限（秒）'));
		o.datatype = 'and(uinteger,min(1))';
		o.default = '10';

		/* ---------------- 四、模组控制指令 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('模组控制指令'));
		s.description = _('日常运维常用控制。「移动网络」开关点击即时生效；切换 USB 模式后模组需重新枚举，耗时约 20–30 秒。');

		o = s.option(form.DummyValue, '_radio', _('移动网络'));
		o.rawhtml = true;
		o.description = _('开启＝在线模式（CFUN=1），关闭＝飞行模式（CFUN=0）。点击开关立即下发生效，无需保存配置');
		o.cfgvalue = function() {
			var sw = createRadioSwitch(cfunNow);
			/* 页面渲染完成后异步读取 CFUN 状态（不阻塞 render，不参与 load 的
			   Promise.all）——模组缺席时这里只会安静失败，开关保持「状态未知」 */
			api.at('AT+CFUN?').then(function(res) {
				sw.updateState(cfunLevel((res && res.ok && res.value) || null));
			});
			return sw;
		};

		o = s.option(form.ListValue, '_sim', _('SIM 卡槽'));
		o.description = _('选择物理卡槽或板载 eSIM 后，点击右侧按钮下发指令');
		o.value('0', _('卡槽 0（物理 SIM 卡）'));
		o.value('1', _('卡槽 1（板载 eSIM）'));
		o.cfgvalue = function() { return null; };
		o.write = function() {};

		o = s.option(form.Button, '_btn_sim', _('切换 SIM 卡槽'));
		o.inputtitle = _('切换卡槽');
		o.inputstyle = 'apply';
		o.onclick = function() {
			var slot = this.section.getOption('_sim').formvalue(this.section.section) || '0';
			return confirmFm(_('切换 SIM 卡槽确认'),
				_('即将下发切换至卡槽 ') + (slot === '0' ? '0（物理 SIM）' : '1（板载 eSIM）') +
				_(' 的指令，模组射频会重新注册网络，蜂窝数据与短信连接会短暂中断数秒。确认继续？'),
				_('确认切换卡槽'), true).then(function(ok) {
				if (!ok) return false;
				return api.sim(slot).then(function(res) {
					notify(res, _('SIM 卡槽切换指令已下发'));
				});
			});
		};

		var usbNow = ('' + (info.usb_mode || '')).trim();

		o = s.option(form.ListValue, '_usb', _('USB 接口模式'));
		o.description = _('模组 USB 端口组合配置。模式 40 为标准组合（上网 + AT 管理 + GNSS 定位）；'
			+ '模式 41 额外开放模组日志与元数据通道，适用于深度排障。写入后模组将重新枚举。');
		o.value('40', _('标准模式 40（推荐）'));
		o.value('41', _('诊断模式 41（含底层日志）'));
		if (usbNow !== '' && usbNow !== '40' && usbNow !== '41')
			o.value(usbNow, _('当前配置 ') + usbNow + _('（自定义组合）'));
		o.cfgvalue = function() { return usbNow !== '' ? usbNow : '40'; };
		o.write = function() {};

		o = s.option(form.Button, '_btn_usb', _('应用 USB 模式'));
		o.inputtitle = _('下发模式切换');
		o.inputstyle = 'apply';
		o.onclick = function() {
			var mode = this.section.getOption('_usb').formvalue(this.section.section) || '';

			if (!mode)
				return ui.addNotification(null, E('p', _('请先选择要切换到的 USB 模式')), 'warning');
			if (mode === usbNow)
				return ui.addNotification(null, E('p', _('当前已处于该模式，无需重复下发')), 'info');

			return confirmFm(_('USB 接口模式切换确认'),
				_('模组切换到 USB 模式 ') + mode + _(' 后将重新枚举 USB 设备，期间网络与 AT 通道中断约 20–30 秒。请确认 USB 端口配置正常后再继续。'),
				_('确认下发模式'), true).then(function(ok) {
				if (!ok) return false;
				return api.usbmode(mode).then(function(res) {
					notify(res, _('USB 模式已切换，模组正在重新枚举，约 20–30 秒后恢复通信'));
				});
			});
		};

		o = s.option(form.Button, '_reboot', _('模组冷复位'));
		o.inputtitle = _('执行模组重启');
		o.inputstyle = 'reset';
		o.description = _('下发 AT+CFUN=1,1 指令，模组底层软重启并重新寻网注册。约中断联网 30 秒。');
		o.onclick = function() {
			return confirmFm(_('模组冷复位确认'),
				_('将下发 AT+CFUN=1,1 软重启模组，上网、通话、短信与寻网注册会中断约 30 秒。确认执行模组冷复位？'),
				_('执行模组冷复位'), true).then(function(ok) {
				if (!ok) return false;
				return api.reboot().then(function(res) { notify(res, _('重启指令已下发')); });
			});
		};

		/* ---------------- 五、IMEI / 设备识别码维护 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('IMEI / 设备识别码维护'));
		s.description = _('安全警告：写入 IMEI 属于高风险底层操作，不当变更可能导致基站鉴权失败或拒绝入网。'
			+ '仅限设备维修与合法原厂串号恢复使用。默认锁定保护。');

		o = s.option(form.Flag, 'imei_write', _('解锁 IMEI 写入权限'),
			_('默认锁定。开启并保存后，仍需在下方完成二次知情确认方可下发写入'));
		o.default = '0';

		o = s.option(form.DummyValue, '_imei_now', _('当前生效 IMEI'));
		o.cfgvalue = function() { return imei.imei || info.imei || _('读取失败'); };

		o = s.option(form.DummyValue, '_imei_backup', _('已有自动备份'));
		o.cfgvalue = function() { return formatImeiBackup(imei.backup); };

		o = s.option(form.Value, '_imei_new', _('设定新 IMEI 串号'),
			_('请输入 15 位数字。前端将自动进行 Luhn 校验位复核'));
		o.cfgvalue = function() { return ''; };
		o.write = function() {};

		o = s.option(form.Flag, '_imei_confirm', _('我已知晓并确认风险'),
			_('勾选此项确认已妥善备份原厂串号，并自愿承担操作风险'));
		o.cfgvalue = function() { return '0'; };
		o.write = function() {};

		o = s.option(form.Button, '_btn_imei', _('下发写入'));
		o.inputtitle = _('执行写入新 IMEI');
		o.inputstyle = 'reset';
		o.onclick = function() {
			var sec = this.section.section;
			var value = (this.section.getOption('_imei_new').formvalue(sec) || '').trim();
			var confirmed = this.section.getOption('_imei_confirm').formvalue(sec);

			if (!/^[0-9]{15}$/.test(value))
				return ui.addNotification(null, E('p', _('IMEI 必须为 15 位连续数字')), 'warning');
			if (!writeEnabled)
				return ui.addNotification(null,
					E('p', _('请先在上方勾选“解锁 IMEI 写入权限”并点击页面底部保存配置')), 'warning');
			if (!confirmed)
				return ui.addNotification(null,
					E('p', _('请先勾选“我已知晓并确认风险”二次确认复选框')), 'warning');

			if (!imeiLuhnOk(value))
				ui.addNotification(null,
					E('p', _('警告：输入的 IMEI 未通过 Luhn 校验位算法计算，运营商核心网可能拒绝入网，请务必核对！')),
					'warning');

			return api.imeiWrite(value, '1').then(function(res) {
				notify(res, _('IMEI 写入指令已下发'));
				if (!res || !res.ok)
					return;

				var warn = res.value && res.value.warning;
				if (warn)
					ui.addNotification(null, E('p', _(warn)), 'warning');

				setTimeout(function() { window.location.reload(); }, warn ? 3200 : 1500);
			});
		};

		o = s.option(form.Button, '_btn_imei_backup', _('手动备份原厂 IMEI'));
		o.inputtitle = _('立即备份当前串号');
		o.inputstyle = 'apply';
		o.onclick = function() {
			return api.imeiBackup().then(function(res) {
				notify(res, _('原厂 IMEI 备份成功'));
				if (res && res.ok)
					setTimeout(function() { window.location.reload(); }, 800);
			});
		};

		/* ---------------- 六、模组硬件诊断信息 ---------------- */
		s = m.section(form.NamedSection, 'main', 'fm350', _('模组硬件诊断信息'));
		s.description = _('模组底层固件版本与生效参数，只读显示');

		o = s.option(form.DummyValue, '_imei', _('IMEI 标识'));
		o.cfgvalue = function() { return info.imei || '-'; };

		o = s.option(form.DummyValue, '_fw', _('模组基带固件'));
		o.cfgvalue = function() { return info.firmware || '-'; };

		o = s.option(form.DummyValue, '_usbnow', _('当前生效 USB 模式'));
		o.cfgvalue = function() { return info.usb_mode || '-'; };

		/* 渲染整体容器并前置插入 Hero 看板与动效增强 */
		return m.render().then(function(mapNode) {
			/* 去掉外部裸 map H2（Hero 已是主标题）；原生折叠提示框 .fm350-hint-wrap 保持原组件交互 */
			(function() {
				var kids = mapNode.children;
				for (var k = 0; k < kids.length; k++) {
					if (kids[k].tagName === 'H2') kids[k].classList.add('fm350-map-native-head');
				}
			})();
			var sections = mapNode.querySelectorAll('.cbi-section');

			// 按标题文本定位 section，不使用硬编码索引：新增或调整 section 会让
			// 后续索引整体后移，曾导致「IPv6 接口」误用 IMEI 的高危卡片样式
			// （红色顶边 + 盾牌图标），而真正的 IMEI 卡片反而丢了危险提示。
			var sectionStyles = [
				[ '守护进程设置', 'settings', null ],
				[ '蜂窝接口与网关', 'ethernet', null ],
				[ '强制 DNS', 'radioMode', null ],
				[ '时间同步（NTP）', 'clock', null ],
				[ 'IPv6 接口', 'network', null ],
				[ 'AT 串口管理', 'at', null ],
				[ '模组控制指令', 'usb', null ],
				[ 'IMEI / 设备识别码维护', 'shield', 'fm350-danger-card' ],
				[ '模组硬件诊断信息', 'diagnostic', null ]
			];

			sectionStyles.forEach(function(spec) {
				var title = spec[0], iconName = spec[1], extraClass = spec[2];
				for (var i = 0; i < sections.length; i++) {
					var leg = sections[i].querySelector('.cbi-section-legend, h3');
					if (!leg || leg.textContent.indexOf(title) < 0)
						continue;
					if (extraClass)
						sections[i].classList.add(extraClass);
					leg.insertBefore(E('span', { 'class': 'fm350-legend-icon' }, [ FmIcons.icon(iconName, { size: 16 }) ]), leg.firstChild);
					break;
				}
			});

			// 冷复位危险操作卡片：重组为「图标 + 标题/说明 + 右侧按钮」，保持按钮事件引用
			var rebootAnchor = mapNode.querySelector('[id$="-_reboot"]');
			if (rebootAnchor) {
				var rebootRow = rebootAnchor.closest('.cbi-value');
				if (rebootRow) {
					rebootRow.classList.add('fm350-danger-row');
					var rebootBtn = rebootRow.querySelector('button');
					var rebootTitleEl = rebootRow.querySelector('.cbi-value-title');
					var rebootDescEl = rebootRow.querySelector('.cbi-value-description');
					var rebootTitleText = rebootTitleEl ? rebootTitleEl.textContent.trim() : _('模组冷复位');
					var rebootDescText = rebootDescEl ? rebootDescEl.textContent.trim() : '';
					var keepInputs = rebootRow.querySelectorAll('input, select, textarea');
					var dangerMeta = E('div', { 'class': 'fm350-danger-meta' }, [
						E('div', { 'class': 'fm350-danger-title' }, rebootTitleText),
						rebootDescText ? E('div', { 'class': 'fm350-danger-desc' }, rebootDescText) : ''
					]);
					while (rebootRow.firstChild)
						rebootRow.removeChild(rebootRow.firstChild);
					rebootRow.appendChild(E('span', { 'class': 'fm350-danger-icon' }, [ FmIcons.icon('reboot', { size: 22 }) ]));
					rebootRow.appendChild(dangerMeta);
					if (rebootBtn) {
						rebootBtn.classList.add('fm350-danger-btn');
						rebootRow.appendChild(E('div', { 'class': 'fm350-danger-action' }, [ rebootBtn ]));
					}
					for (var ri = 0; ri < keepInputs.length; ri++)
						rebootRow.appendChild(keepInputs[ri]);
				}
			}

			// 为各个操作按钮注入动态 SVG 图标
			var btnProbe = mapNode.querySelector('[id$="-_port_probe"] button, [id$="-_port_probe"] input[type="button"]');
			if (btnProbe && btnProbe.tagName === 'BUTTON') {
				btnProbe.insertBefore(FmIcons.icon('probe', { size: 15 }), btnProbe.firstChild);
			}

			var btnSim = mapNode.querySelector('[id$="-_btn_sim"] button');
			if (btnSim) {
				btnSim.insertBefore(FmIcons.icon('sim', { size: 15 }), btnSim.firstChild);
			}

			var btnUsb = mapNode.querySelector('[id$="-_btn_usb"] button');
			if (btnUsb) {
				btnUsb.insertBefore(FmIcons.icon('usb', { size: 15 }), btnUsb.firstChild);
			}

			var btnReboot = mapNode.querySelector('[id$="-_reboot"] button');
			if (btnReboot) {
				btnReboot.insertBefore(FmIcons.icon('reboot', { size: 15 }), btnReboot.firstChild);
			}

			var btnImeiWrite = mapNode.querySelector('[id$="-_btn_imei"] button');
			if (btnImeiWrite) {
				btnImeiWrite.insertBefore(FmIcons.icon('key', { size: 15 }), btnImeiWrite.firstChild);
			}

			var btnImeiBackup = mapNode.querySelector('[id$="-_btn_imei_backup"] button');
			if (btnImeiBackup) {
				btnImeiBackup.insertBefore(FmIcons.icon('backup', { size: 15 }), btnImeiBackup.firstChild);
			}

			var btnNtpSync = mapNode.querySelector('[id$="-_btn_ntp_sync"] button');
			if (btnNtpSync) {
				btnNtpSync.insertBefore(FmIcons.icon('clock', { size: 15 }), btnNtpSync.firstChild);
			}

			/* 首屏渲染完成后后台识别 AT 端口（不阻塞 load） */
			window.setTimeout(autoProbePorts, 600);

			var isDaemonActive = uci.get('fm350', 'main', 'enabled') !== '0';

			var heroBanner = E('div', { 'class': 'fm350-serv-hero' }, [
				E('div', { 'class': 'fm350-hero-left' }, [
					E('div', { 'class': 'fm350-hero-avatar' }, [ FmIcons.icon('settings', { size: 26 }) ]),
					E('div', { 'class': 'fm350-hero-meta' }, [
						E('h3', {}, [
							_('FM350 服务设置'),
							isDaemonActive
								? E('span', { 'class': 'fm350-status-pill' }, [
									E('span', { 'class': 'fm350-dot-pulse' }),
									_('运行正常')
								  ])
								: E('span', { 'class': 'fm350-status-pill is-offline' }, [
									E('span', { 'class': 'fm350-dot-pulse' }),
									_('已停用')
								  ])
						]),
						E('p', {}, [
							E('span', {}, _('守护进程 fm350d · 巡检 ') + (uci.get('fm350', 'main', 'poll_interval') || '30') + _('s')),
							E('span', { 'style': 'opacity:0.5;' }, '•'),
							E('span', {}, _('V6 轮询：') + (uci.get('fm350', 'main', 'v6_poll_interval') || '300') + _(' 秒')),
							E('span', { 'style': 'opacity:0.5;' }, '•'),
							E('span', {}, _('V6 刷新：') + (uci.get('fm350', 'main', 'v6_refresh_interval') || '1800') + _(' 秒')),
							E('span', { 'style': 'opacity:0.5;' }, '•'),
							E('span', {}, _('API 端口：') + (uci.get('fm350', 'main', 'api_port') || '8766'))
						])
					])
				]),
				E('div', { 'class': 'fm350-hero-chips' }, [
					E('div', { 'class': 'fm350-chip-badge' }, [
						_('AT 串口'),
						E('code', {}, curPort)
					]),
					E('div', { 'class': 'fm350-chip-badge' }, [
						_('排他锁'),
						isExclOk
							? E('span', { 'style': 'color:#10b981;font-weight:700;' }, _('独占正常'))
							: E('span', { 'style': 'color:#f59e0b;font-weight:700;' }, _('状态注意'))
					]),
					E('div', { 'class': 'fm350-chip-badge' }, [
						_('基带固件'),
						E('code', {}, info.firmware || '-')
					])
				])
			]);

			return E('div', { 'class': 'fm350-service-page' }, [
				heroBanner,
				mapNode
			]);
		});
	}
});
