'use strict';
'require baseclass';
'require fm350/compat';
'require rpc';
'require ui';
'require fm350.tabmenu as fmTabmenu';
'require fm350.icons as FmIcons';

/*
 * luci-app-fm350 —— 前端统一后端调用层
 *
 * 一、为什么必须用 baseclass.extend 导出
 *   LuCI 的模块加载器（luci.js compileClass）对每个 class 文件会执行：
 *       _class = _factory.apply(...);  if (!Class.isSubclass(_class)) 报错
 *   即模块**必须 return 一个 L.Class 的子类（构造器）**。
 *   直接 `return { ... }` 会触发
 *       TypeError: "fm350.api" factory yields invalid constructor
 *   导致该模块（及所有依赖它的 view）整体加载失败。
 *   本固件把 baseclass 预置在 luci.js 内：
 *       const classes = { baseclass: Class, dom: DOM, poll: Poll, ... }
 *   因此 'require baseclass' 得到的就是 L.Class，用它 extend 即可。
 *
 * 二、为什么不用 ubus.js
 *   本固件的 LuCI 未提供 /luci-static/resources/ubus.js（ubus 能力在 rpc.js 中），
 *   因此统一使用官方公开 API rpc.declare() 声明后端方法。
 *
 * 三、调用链
 *   rpc.declare → JSON-RPC /admin/ubus → rpcd
 *   → luci.fm350.*（ucode 薄代理，固件 ucode 无 json 模块，故原样回传 raw）
 *   → fm350d（Rust，独占 AT 口）
 *
 * 四、为什么这里要做"归一"
 *   fm350d 的 CLI 有两条输出路径，键名不完全一致：
 *     - 转发给守护进程：GET /api/<x>      → { ok, <x>: ... }
 *     - 本地直连 AT 口：ok_value(...)     → { ok, result: ... }
 *   为避免页面同时关心两种形态，这里按方法声明期望的键名统一取出，
 *   result 作为通用兜底。页面只需判断 res.ok 并读取 res.value。
 */

var OBJ = 'luci.fm350';
var OBJ_SMS = 'luci.fm350.sms';

/* 静态样式缓存版本戳：uhttpd 对静态资源长期缓存，改样式必须同步递增。 */
var FM350_CSS_VERSION = '1.0.0';
var DIALOG_CSS_VERSION = '1.2.0-r52';
var CONTROLS_CSS_VERSION = '1.0.1';
var MOBILE_CSS_VERSION = '1.2.0-r52';

function cssLinkReady(link) {
	if (!link) return Promise.resolve();
	if (link._fm350Ready) return link._fm350Ready;
	if (link.sheet) {
		link._fm350Ready = Promise.resolve();
		return link._fm350Ready;
	}
	link._fm350Ready = new Promise(function(resolve) {
		var done = function() { resolve(); };
		link.addEventListener('load', done, { once: true });
		link.addEventListener('error', done, { once: true });
	});
	return link._fm350Ready;
}

function ensureCssLink(id, href) {
	if (!document.getElementById(id)) {
		var link = document.createElement('link');
		link.id = id;
		link.rel = 'stylesheet';
		link.type = 'text/css';
		link.href = href;
		document.head.appendChild(link);
		return cssLinkReady(link);
	}
	var existing = document.getElementById(id);
	if (existing.getAttribute('href') !== href) {
		existing.setAttribute('href', href);
		existing._fm350Ready = null;
	}
	return cssLinkReady(existing);
}

/* 全站控件统一层：页面内联 <style> 由各视图在 render 时注入，因此
 * controls.css 必须在 render 之后追加到 <head> 末尾，再由 mobile.css 收尾。 */
function injectControlsCss() {
	var href = L.resource('fm350/css/controls.css') + '?v=' + CONTROLS_CSS_VERSION;
	var link = document.getElementById('fm350-controls-css');
	if (!link) {
		var ready = ensureCssLink('fm350-controls-css', href);
		link = document.getElementById('fm350-controls-css');
		if (link && document.head.lastElementChild !== link) document.head.appendChild(link);
		return ready;
	}
	if (link.getAttribute('href') !== href) {
		link.setAttribute('href', href);
		link._fm350Ready = null;
	}
	var r = cssLinkReady(link);
	if (document.head.lastElementChild !== link) document.head.appendChild(link);
	return r;
}

/* 移动端修订层注入：重复调用会把已有 link 移到 <head> 末尾，
 * 保证晚于各页面内联 <style> 与 controls.css 生效（改完页面主题样式后调用一次）。 */
function injectMobileCss() {
	/* 兜底挂上移动端根类：即使 compat.js 初始化时机异常，窄屏层仍能生效。 */
	if (typeof document !== 'undefined' && document.documentElement &&
	    document.documentElement.classList)
		document.documentElement.classList.add('fm350-ui');
	if (document.body && document.body.classList)
		document.body.classList.add('fm350-legacy');
	injectControlsCss();
	var href = '/luci-static/resources/fm350/css/mobile.css?v=' + MOBILE_CSS_VERSION;
	var link = document.getElementById('fm350-mobile-css');
	if (!link) {
		return ensureCssLink('fm350-mobile-css', href);
	}
	if (link.getAttribute('href') !== href) {
		link.setAttribute('href', href);
		link._fm350Ready = null;
	}
	var ready = cssLinkReady(link);
	if (document.head.lastElementChild !== link) document.head.appendChild(link);
	return ready;
}

var UNIFIED_CSS_VERSION = '1.2.0-r66';

function injectAllCss() {
	var unified = ensureCssLink('fm350-unified-css', L.resource('fm350/css/unified.css') + '?v=' + UNIFIED_CSS_VERSION);
	return Promise.all([
		ensureCssLink('fm350-css', L.resource('fm350/css/fm350.css') + '?v=' + FM350_CSS_VERSION),
		ensureCssLink('fm350-dialog-css', L.resource('fm350/css/dialog.css') + '?v=' + DIALOG_CSS_VERSION),
		injectMobileCss(),
		unified
	]).then(function(r) {
		/* 移动端样式异步就绪后把收口层重新移到 head 末尾，保证最高级 */
		var u = document.getElementById('fm350-unified-css');
		if (u && document.head && document.head.lastElementChild !== u) document.head.appendChild(u);
		return r;
	});
}

/* ---------------- 可展开小提示（点击 ⓘ 展开 / 收起） ----------------
 * Vantage 主题自带的帮助折叠异步执行且点击在部分手机浏览器不稳定；
 * 这里对所有 cbi 说明文本做同步增强：默认单行折叠，右侧 ⓘ 按钮点击后
 * 原地展开完整说明，再次点击收起。隐藏的 depends 项在显示时由
 * ResizeObserver 自动重新测量。 */
var _hintObserver = null;
var _hintScanQueued = false;

function enhanceHint(desc) {
	if (!desc || desc._fm350Hint) return;
	if (desc.closest && desc.closest('.vt-app')) return;
	if (desc.parentElement && desc.parentElement.classList.contains('fm350-hint-wrap')) return;
	/* 描述内若含按钮/输入框等交互控件（如运营商快捷胶囊），绝不能按单行折叠裁切 */
	if (desc.querySelector('button:not(.vt-help), input, select, textarea, a, .fm350-apn-quick-bar')) return;
	if (!desc.parentNode) return;

	var wrap = document.createElement('div');
	wrap.className = 'fm350-hint-wrap is-collapsed';
	desc.parentNode.insertBefore(wrap, desc);
	wrap.appendChild(desc);
	desc.classList.add('fm350-hint-text');

	var btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'fm350-hint-toggle';
	btn.setAttribute('aria-expanded', 'false');
	btn.setAttribute('aria-label', _('展开提示'));
	btn.title = _('展开提示');
	btn.innerHTML = '<span class="fm-hint-toggle-label">' + _('详情') + '</span><svg class="fm-hint-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
	wrap.appendChild(btn);

	var userExpanded = false;
	var rafId = null;

	function applyState() {
		rafId = null;
		if (!desc.isConnected) return;
		var cs = window.getComputedStyle(desc);
		var lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 14) * 1.55;
		wrap.style.setProperty('--fm-hint-lh', lh + 'px');
		var visible = desc.clientWidth > 0;
		var overflow = visible && desc.scrollHeight > lh * 1.45 + 2;
		if (!overflow) {
			wrap.classList.remove('is-collapsed');
			btn.hidden = true;
			return;
		}
		btn.hidden = false;
		if (!userExpanded) wrap.classList.add('is-collapsed');
		else wrap.classList.remove('is-collapsed');
		btn.setAttribute('aria-expanded', userExpanded ? 'true' : 'false');
		var lbl = btn.querySelector('.fm-hint-toggle-label');
		if (lbl) lbl.textContent = userExpanded ? _('收起') : _('详情');
		btn.setAttribute('aria-label', userExpanded ? _('收起提示') : _('展开提示'));
		btn.title = userExpanded ? _('收起提示') : _('展开提示');
	}

	function schedule() {
		if (rafId) return;
		rafId = window.requestAnimationFrame(applyState);
	}

	btn.addEventListener('click', function(ev) {
		ev.preventDefault();
		ev.stopPropagation();
		userExpanded = !userExpanded;
		applyState();
	});

	desc._fm350Hint = { wrap: wrap, btn: btn, schedule: schedule };
	if (window.ResizeObserver) {
		var ro = new ResizeObserver(schedule);
		ro.observe(desc);
		ro.observe(wrap);
	}
	applyState();
}

function scanHints(root) {
	if (!root || !root.querySelectorAll) return;
	root.querySelectorAll('.cbi-value-description, .cbi-map-descr, .cbi-section-descr').forEach(enhanceHint);
}

function startHints() {
	if (typeof document === 'undefined' || !document.body) return;
	scanHints(document);
	try { startToasts(); } catch (e) {}
	if (_hintObserver || !window.MutationObserver) return;
	_hintObserver = new MutationObserver(function() {
		if (_hintScanQueued) return;
		_hintScanQueued = true;
		window.requestAnimationFrame(function() {
			_hintScanQueued = false;
			scanHints(document);
		});
	});
	_hintObserver.observe(document.body, { childList: true, subtree: true });
}


/* ---------------- 右上角悬浮 Toast（不进入文档流、绝不挤压页面布局） ---------------- */
var _fmToastStack = null;
var _fmToastObserver = null;
var _fmToastScheduled = false;

function fmToastTopOffset() {
	var bottom = 56;
	var headers = document.querySelectorAll('header, .vt-topbar, .header, #header');
	for (var i = 0; i < headers.length; i++) {
		var h = headers[i];
		if (!h || h.closest('#fm350-toast-stack')) continue;
		var cs = window.getComputedStyle(h);
		if (cs.position === 'fixed' || cs.position === 'sticky') {
			var r = h.getBoundingClientRect();
			if (r.height > 24 && r.height < 140 && r.top <= 5 && r.bottom > bottom) bottom = r.bottom;
		}
	}
	return Math.round(bottom + 10);
}

function fmToastDismiss(msg) {
	if (!msg || msg._fmDismissing || !msg.isConnected) return;
	msg._fmDismissing = true;
	msg.classList.remove('fade-in');
	msg.classList.add('fade-out');
	setTimeout(function() {
		if (msg.parentNode) msg.parentNode.removeChild(msg);
	}, 320);
}

function fmToastIconSvg(level, spinning) {
	if (spinning) return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" class="fm-toast-spin"><path d="M21 12a9 9 0 1 1-6.2-8.56"/></svg>';
	if (level === 'success') return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/></svg>';
	if (level === 'warning') return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5 2.8 20h18.4z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/></svg>';
	if (level === 'danger' || level === 'error') return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg>';
	return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.2"/><circle cx="12" cy="7.6" r=".7" fill="currentColor"/></svg>';
}

function fmEnsureToastStack() {
	if (_fmToastStack && _fmToastStack.isConnected) return _fmToastStack;
	_fmToastStack = document.createElement('div');
	_fmToastStack.id = 'fm350-toast-stack';
	_fmToastStack.className = 'fm350-toast-stack';
	_fmToastStack.setAttribute('aria-live', 'polite');
	_fmToastStack.style.top = fmToastTopOffset() + 'px';
	document.body.appendChild(_fmToastStack);
	return _fmToastStack;
}

function fmEnhanceToast(msg) {
	if (!msg || msg._fmToastEnhanced) return;
	if (msg.classList.contains('modal') || msg.closest('#modal_overlay')) return;
	msg._fmToastEnhanced = true;
	var level = 'info';
	var lv = ['success', 'warning', 'danger', 'error', 'notice'];
	for (var i = 0; i < lv.length; i++) {
		if (msg.classList.contains(lv[i])) { level = lv[i]; break; }
	}
	var txt = msg.textContent || '';
	var spinning = /正在|进行中|请稍候/.test(txt);
	msg.classList.add('fm350-toast-item', 'fm-toast-lv-' + level);
	if (level === 'notice') msg.classList.add('fm-toast-notice');

	var stack = fmEnsureToastStack();
	stack.appendChild(msg);
	stack.style.top = fmToastTopOffset() + 'px';
	while (stack.children.length > 4) {
		fmToastDismiss(stack.firstElementChild);
		break;
	}

	var ico = document.createElement('span');
	ico.className = 'fm-toast-icon';
	ico.setAttribute('aria-hidden', 'true');
	ico.innerHTML = fmToastIconSvg(level, spinning);
	msg.insertBefore(ico, msg.firstChild);

	/* 普通信息与成功提示自动消退，错误/警告保留手动关闭；悬停暂停倒计时 */
	if (level === 'info' || level === 'success' || level === 'notice') {
		var delay = spinning ? 9000 : 6500;
		var timer = null;
		var arm = function(ms) {
			if (timer) clearTimeout(timer);
			timer = setTimeout(function() { fmToastDismiss(msg); }, ms);
		};
		arm(delay);
		msg.addEventListener('mouseenter', function() { if (timer) { clearTimeout(timer); timer = null; } });
		msg.addEventListener('mouseleave', function() { if (!msg._fmDismissing) arm(3000); });
	}
}

function scanMainToasts() {
	if (!document.body) return;
	var alerts = document.querySelectorAll('#maincontent > .alert-message');
	for (var i = 0; i < alerts.length; i++) {
		if (!alerts[i]._fmToastEnhanced) fmEnhanceToast(alerts[i]);
	}
}

function startToasts() {
	if (typeof document === 'undefined' || !document.body) return;
	scanMainToasts();
	if (_fmToastObserver || !window.MutationObserver) return;
	_fmToastObserver = new MutationObserver(function(muts) {
		for (var i = 0; i < muts.length; i++) {
			if (muts[i].target && muts[i].target.id === 'maincontent') {
				scanMainToasts();
				return;
			}
		}
		if (_fmToastScheduled) return;
		_fmToastScheduled = true;
		window.requestAnimationFrame(function() {
			_fmToastScheduled = false;
			scanMainToasts();
		});
	});
	_fmToastObserver.observe(document.body, { childList: true, subtree: true });
	window.addEventListener('resize', function() {
		if (_fmToastStack && _fmToastStack.isConnected) _fmToastStack.style.top = fmToastTopOffset() + 'px';
	});
}

function decl(object, method, params) {
	return rpc.declare({
		object: object,
		method: method,
		params: params || [],
		expect: { '': {} }
	});
}

/* 把 rpcd 代理返回的 raw 字符串解析为后端 JSON。
 *
 * 容错背景（2026-12）：无卡 / 模组未就绪时，后端采集可能超时，rpcd ucode
 * 代理返回 {ok:false,error,cause}；个别 ucode 版本在内部异常时返回空对象
 * {} 或 ubus 错误数组 [code,message]。旧实现一律报「响应格式异常」，既误导
 * 用户（其实服务正常、只是无卡），又触发状态页的醒目红框反复出现。这里按
 * 响应形态分别给出准确、低噪音的诊断。 */
function parseRaw(res) {
	if (res == null)
		return { ok: false, error: _('后端无响应') };

	/* ubus 层错误数组 [code, message]：rpcd 校验入参失败或方法异常 */
	if (Array.isArray(res)) {
		var code = res[0], msg = res[1];
		return { ok: false, error: _('后端调用失败') + ' (' + code + ')' + (msg ? '：' + msg : ''),
			cause: 'ubus-error' };
	}

	if (typeof res.raw === 'string') {
		if (!res.raw.trim())
			return { ok: false, error: _('后端暂未就绪（无数据返回）'), cause: 'empty' };
		try {
			var parsed = JSON.parse(res.raw);
			/* 后端业务 JSON 一定带 ok；若解析出对象却没有 ok，也没有任何
			   已知业务字段，视为异常响应，而不是当成成功空值展示。 */
			if (parsed && typeof parsed === 'object' && parsed.ok === undefined
			    && parsed.status === undefined && parsed.result === undefined) {
				return { ok: false, error: _('后端返回数据格式异常，请刷新重试'), cause: 'bad-shape' };
			}
			return parsed;
		} catch (e) {
			return { ok: false, error: _('后端输出解析失败'), raw: res.raw, cause: 'bad-json' };
		}
	}

	/* 后端代理明确的失败响应：保留其 error / cause */
	if (res.ok === false)
		return res;

	/* 空对象或任何无 ok 字段的响应：ucode 内部异常 / 后端未就绪。
	   不再笼统报「响应格式异常」，改用可操作的低噪音提示。 */
	if (res.ok === undefined) {
		if (res.error)
			return { ok: false, error: '' + res.error, cause: res.cause || 'backend' };
		return { ok: false, error: _('后端暂未就绪，请稍后重试'), cause: 'no-envelope' };
	}
	return res;
}

/* 按期望键名取出数据，统一收敛为 { ok, value } / { ok:false, error } */
function extract(key) {
	return function(res) {
		var r = parseRaw(res);
		if (r == null)
			return { ok: false, error: _('后端无响应') };
		if (r.ok === false)
			return { ok: false, error: r.error || _('调用失败'), cause: r.cause };
		if (key && r[key] != null)
			return { ok: true, value: r[key] };
		if (r.result != null)
			return { ok: true, value: r.result };
		return { ok: true, value: r };
	};
}

function wrap(object, method, params, key, ms) {
	var fn = decl(object, method, params);
	var ex = extract(key);
	return function() {
		var args = arguments;
		return timeout(fn.apply(null, args).then(ex, function(e) {
			return { ok: false, error: '' + ((e && e.message) || e || _('调用失败')) };
		}), ms);
	};
}

/* 前端超时护栏（前后端解耦的最后一块）：
 *
 * rpcd ucode 代理是同步转发，后端理论上不会超过其 timeout（读 20s / 写 90s）
 * 才返回。但 rpcd 自身异常（代理挂死、ubus 通道停滞）时前端 Promise 可能
 * 永不 settle —— 页面转圈、LuCI 假死。这里用 Promise.race 兜底：到时先
 * 返回「后端调用超时」，页面照常渲染与操作，不再被后端状态绑死。
 *
 * 读类缺省 30s（略大于 ucode 的 20s，让后端的真实错误先到）；
 * 写类（拨号、短信发送、模组控制等）显式传 95s。 */
function timeout(p, ms) {
	var t = (ms != null) ? ms : 30000;
	var timer = null;
	var guard = new Promise(function(res) {
		timer = setTimeout(function() {
			res({ ok: false, error: _('后端调用超时，请稍后重试') + ' (' + Math.round(t / 1000) + 's)' });
		}, t);
	});
	return Promise.race([ p, guard ]).then(function(r) {
		if (timer) { clearTimeout(timer); timer = null; }
		return r;
	}, function(e) {
		if (timer) { clearTimeout(timer); timer = null; }
		throw e;
	});
}

/* 全局弹窗样式（MT5700 骨架）：模块加载即注入，早于任何 render ——
 * 保证整个 LuCI（旧页 + 短信页）的弹窗（含 LuCI 原生 .modal）一个长相，
 * PC 与手机端同一套响应式规则。短信页由 fm350/mt5700.js 注入同一文件。 */
(function () {
	if (document.getElementById('fm350-dialog-css'))
		return;
	var dl = document.createElement('link');
	dl.id = 'fm350-dialog-css';
	dl.rel = 'stylesheet';
	dl.type = 'text/css';
	dl.href = L.resource('fm350/css/dialog.css') + '?v=' + DIALOG_CSS_VERSION;
	document.head.appendChild(dl);
})();

/* 模块求值即预加载样式表（早于任何视图 load/render），降低首屏闪烁。 */
try { injectAllCss(); } catch (e) {}
try {
	if (typeof document !== 'undefined') {
		var markLegacy = function() {
			if (document.body && document.body.classList)
				document.body.classList.add('fm350-legacy');
		};
		if (document.body) { markLegacy(); startHints(); }
		else document.addEventListener('DOMContentLoaded', function() { markLegacy(); startHints(); }, { once: true });
	}
} catch (e) {}

return baseclass.extend({
	/* ---- 只读 ---- */
	status: wrap(OBJ, 'status', [], 'status'),
	info: wrap(OBJ, 'info', [], 'info'),
	signal: wrap(OBJ, 'signal', [], 'signal'),
	pdp: wrap(OBJ, 'pdp', [], 'pdp'),
	net: wrap(OBJ, 'net', [], 'net'),
	cell: wrap(OBJ, 'cell', [], 'cell'),
	lock: wrap(OBJ, 'lock', [], 'lock'),
	config: wrap(OBJ, 'config', [], 'config'),
	/* 权威时间源状态（NTP 优先，失败回退设备时钟）与手动触发同步 */
	time: wrap(OBJ, 'time', [], 'time'),
	timeSync: wrap(OBJ, 'time_sync', [], 'time'),
	/* 候选 AT 口：key 传 null，保留整包（ports/current/idle_ttl/stats） */
	ports: wrap(OBJ, 'ports', [ 'probe' ], null),

	/* ---- 拨号 ---- */
	/* 不能用 extract('pdp')：那会把 net/net_error 整个丢掉 —— 接口配置
	   失败时前端只看到「有 pdp 即成功」，错误被静默吞掉（审查问题 #12）。
	   这里保留完整响应：pdp 拨上但网络配置失败 → ok:false + error=net_error。 */
	dial: function(apn) {
		/* 走异步任务通道：/api/task/submit 立即返回 task_id，再短轮询
		 * /api/task?id=... 直到完成。这样 rpcd 的 ubus 同步代理不会被
		 * 85 秒的拨号全流程占住，页面与其它调用保持响应。 */
		var submit = decl(OBJ, 'task_submit', [ 'kind', 'apn', 'pdp_type' ]);
		var query = decl(OBJ, 'task', [ 'id' ]);
		var cancelTask = decl(OBJ, 'task_cancel', [ 'id' ]);
		var monoNow = function() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); };
		var deadline = monoNow() + 90000;
		function poll(id) {
			if (monoNow() > deadline) {
				/* 前端放弃等待时同步取消后端异步任务，避免守护进程继续盲拨 */
				try { var cp = cancelTask(id); if (cp && typeof cp.catch === 'function') cp.catch(function() {}); } catch (e) {}
				return Promise.resolve({ ok: false, error: _('拨号超时，请稍后刷新链路状态') });
			}
			return new Promise(function(resolve) {
				setTimeout(resolve, 500);
			}).then(function() {
				return query(id);
			}).then(function(res) {
				var r = parseRaw(res);
				if (r == null)
					return { ok: false, error: _('后端无响应') };
				if (r.ok === false)
					return { ok: false, error: r.error || _('调用失败') };
				var t = r.task || r.result;
				if (!t || typeof t !== 'object')
					return { ok: false, error: _('任务状态缺失') };
				var st = t.state;
				if (st === 'completed')
					return { ok: true, value: t.result != null ? t.result : _('拨号完成') };
				if (st === 'failed' || st === 'cancelled' || st === 'timeout')
					return { ok: false, error: t.error || _('拨号失败') };
				return poll(id);
			});
		}
		return timeout(submit('dial', apn || '', '').then(function(res) {
			var r = parseRaw(res);
			if (r == null)
				return { ok: false, error: _('后端无响应') };
			if (r.ok === false)
				return { ok: false, error: r.error || _('调用失败') };
			var id = r.task;
			if (!id)
				return { ok: false, error: _('后端未返回任务编号') };
			return poll(id);
		}, function(e) {
			return { ok: false, error: '' + ((e && e.message) || e || _('调用失败')) };
		}), 95000);
	},
	hangup: wrap(OBJ, 'hangup', [], 'result', 95000),

	/* ---- AT 透传 ---- */
	at: wrap(OBJ, 'at', [ 'cmd' ], 'result', 95000),

	/* ---- 锁频 / 锁小区 / 制式 ---- */
	lockBand: wrap(OBJ, 'lock_band', [ 'args' ], 'result', 95000),
	lockCell: wrap(OBJ, 'lock_cell', [ 'args' ], 'result', 95000),
	rat: wrap(OBJ, 'rat', [ 'order' ], 'result', 95000),

	/* ---- 模组控制 ---- */
	reboot: wrap(OBJ, 'reboot', [], 'result', 95000),
	sshfwd: wrap(OBJ, 'sshfwd', [], 'sshfwd'),
	modexec: wrap(OBJ, 'modexec', [ 'channel', 'cmd' ], 'result', 35000),
	sshBootstrap: wrap(OBJ, 'sshbootstrap', [], 'result', 95000),
	cfun: wrap(OBJ, 'cfun', [ 'mode' ], 'result', 95000),
	sim: wrap(OBJ, 'sim', [ 'slot' ], 'result', 95000),
	usbmode: wrap(OBJ, 'usbmode', [ 'mode' ], 'result', 95000),
	set: wrap(OBJ, 'set', [ 'key', 'value' ], 'result', 95000),

	/* 展示层有效 IPv6：部分固件（如 29.24）的 IPv6 由主机侧 odhcp6c/RA 在
	 * fm350v6 子接口协商下发，AT 的 CGPADDR/CGCONTRDP 地址槽只回 0.0.0.0
	 * 占位串或空值。因此界面展示优先取接口实际生效的全球 IPv6（net.ipv6
	 * 已由后端排除 fe80::/10 与过期地址），接口尚未拿到时再回退 AT 侧
	 * pdp.ipv6。后端 V6Watch 内部同步仍用 pdp.ipv6，不改动后端语义。 */
	effectiveIpv6: function(pdp, net) {
		var bad = function(a) {
			a = String(a == null ? '' : a).trim().toLowerCase();
			return !a || a.indexOf(':') < 0 || a === '::' || a === '::1' ||
				/^fe[89ab][0-9a-f]?:/.test(a);
		};
		if (net && net.ipv6 && net.ipv6.length) {
			for (var i = 0; i < net.ipv6.length; i++) {
				if (!bad(net.ipv6[i])) return String(net.ipv6[i]).trim();
			}
		}
		if (pdp && pdp.ipv6 && !bad(pdp.ipv6)) return String(pdp.ipv6).trim();
		return '';
	},

	/* ---- IMEI（写入需后端开关 + 二次确认） ---- */
	imeiRead: wrap(OBJ, 'imei_read', [], 'imei'),
	imeiBackup: wrap(OBJ, 'imei_backup', [], 'result', 95000),
	imeiWrite: wrap(OBJ, 'imei_write', [ 'value', 'confirm' ], 'result', 95000),

	/* ---- 短信 ---- */
	smsList: wrap(OBJ_SMS, 'list', [], 'messages'),
	smsStorage: wrap(OBJ_SMS, 'storage', [ 'mem' ], 'storage'),
	smsSend: wrap(OBJ_SMS, 'send', [ 'number', 'text' ], 'result', 95000),
	smsDelete: wrap(OBJ_SMS, 'delete', [ 'index' ], 'result'),

	/* 载入独立样式表（只注入一次），页面本身不写内联样式。
	 * 返回 Promise：视图在 load() 中 await 本函数，样式表就绪后才渲染,
	 * 避免先按主题默认样式绘制、随后窄屏层到达触发布局跳动的闪烁。 */
	injectCss: function() {
		try { startHints(); } catch (e) {}
		return injectAllCss();
	},

	/* 供视图 load() 使用：等全部样式表就绪（模块加载时已提前发起请求）。 */
	cssReady: function() {
		return injectAllCss();
	},

	injectMobileCss: injectMobileCss,

	/* 统一的成功/失败提示 */
	notify: function(res, okMsg) {
		if (res && res.ok)
			ui.addNotification(null, E('p', okMsg || _('操作完成')), 'success');
		else
			ui.addNotification(null, E('p', _('操作失败：') + ((res && res.error) || _('未知错误'))), 'danger');
	}
});
