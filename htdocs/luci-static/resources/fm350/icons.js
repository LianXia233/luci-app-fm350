'use strict';
'require baseclass';

/**
 * fm350/icons.js —— 插件统一自绘动态 SVG 图标与头像库
 *
 * 设计约定：
 *   1) 所有图标空闲默认态持续微动（轨道环旋转、数据流光点、波纹扩散、光标闪烁、
 *      气流流动虚线等），不依赖 hover（手机端无 hover）。
 *   2) 动画一律由 CSS（css/unified.css 内 .fm-a-* keyframes）驱动 SVG 内部元素，
 *      不使用 SMIL <animateMotion>，从而可被 prefers-reduced-motion 一次性干净降级。
 *   3) 每个图标的「无动画静态帧」都是完整可读的图形：位移/缩放围绕基准位置微幅波动，
 *      透明度最低不低于 0.3（扩散环 0.45），reduced-motion 下绝不残缺或消失。
 *   4) 数据真实值（信号格高度、温度液柱等）不做误导性形变，只给装饰性波纹/流光加动效。
 */

var UNIFIED_CSS_VERSION = '1.2.0-r56';
var uidSeq = 0;

function ensureCss() {
	try {
		if (typeof document === 'undefined') return null;
		var id = 'fm350-unified-css';
		var href = L.resource('fm350/css/unified.css') + '?v=' + UNIFIED_CSS_VERSION;
		var link = document.getElementById(id);
		if (!link) {
			link = document.createElement('link');
			link.id = id;
			link.rel = 'stylesheet';
			link.type = 'text/css';
		}
		if (link.getAttribute('href') !== href) link.setAttribute('href', href);
		if (document.head && document.head.lastElementChild !== link) {
			document.head.appendChild(link);
		}
		return link;
	} catch (e) {
		return null;
	}
}

function fromMarkup(markup, cls, size) {
	var host = document.createElement('div');
	host.innerHTML = markup;
	var node = host.firstChild;
	if (node && cls) node.classList.add(cls);
	if (node && size) {
		node.setAttribute('width', size);
		node.setAttribute('height', size);
	}
	return node;
}

/* 图标内部图形（viewBox 0 0 24 24， stroke-width 默认 1.85） */
var ART = {
	/* 状态：四格信号柱（高度固定表达档位）+ 顶部电波弧呼吸扩散 */
	status: '<path d="M4 15.5v4M9.3 12.5v7M14.6 9v10.5M19.9 5.5v14" stroke-width="2.6"/>'
		+ '<g class="fm-a-wave"><path class="fm-ac" d="M4.2 9.2a6.4 6.4 0 0 1 5.6 0"/></g>'
		+ '<circle class="fm-ac fm-a-ping" style="transform-origin:7px 8.5px" cx="7" cy="8.5" r="2.2" stroke-width="1"/>',

	/* 拨号：电话听筒 + 右侧声波纹扩散 */
	dial: '<path d="M21.5 16.9v2.8a1.9 1.9 0 0 1-2.1 1.9 19 19 0 0 1-8.2-2.9 18.6 18.6 0 0 1-5.8-5.8 19 19 0 0 1-2.9-8.2A1.9 1.9 0 0 1 4.4 2.6h2.8a1.9 1.9 0 0 1 1.9 1.6c.1.9.3 1.8.7 2.7a1.9 1.9 0 0 1-.4 2L8 10.3a15.2 15.2 0 0 0 5.7 5.7l1.4-1.4a1.9 1.9 0 0 1 2-.4c.9.3 1.8.6 2.7.7a1.9 1.9 0 0 1 1.7 2z"/>'
		+ '<path class="fm-ac fm-a-wave" d="M15 3a6 6 0 0 1 6 6" stroke-width="1.7"/>'
		+ '<path class="fm-ac fm-a-wave-b" d="M15.2.7a8.5 8.5 0 0 1 8 8" stroke-width="1.3" transform="translate(-1 1.6)" style="display:none"/>',

	/* 网络：地球经纬线 + 外层虚线轨道卫星持续旋转 */
	network: '<circle cx="12" cy="12" r="7.6"/>'
		+ '<path d="M4.4 12h15.2M12 4.4c2.1 2.2 3.1 4.8 3.1 7.6s-1 5.4-3.1 7.6c-2.1-2.2-3.1-4.8-3.1-7.6s1-5.4 3.1-7.6z" stroke-width="1.5"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="12" r="10.2" stroke-dasharray="3.5 5" stroke-width="1.2"/>'
		+ '<circle class="fm-ac" cx="12" cy="1.8" r="1.7" fill="currentColor" stroke="none"/></g>',

	/* 短信：气泡轮廓 + 三个错峰脉冲的输入圆点 + 右上飞来小信标 */
	sms: '<path d="M20.2 11.4a7.4 7.4 0 0 1-7.4 7.4c-1.2 0-2.4-.2-3.4-.7L4 19.4l1.6-4.5a7.4 7.4 0 1 1 14.6-3.5z"/>'
		+ '<circle class="fm-ac fm-a-blink-a" cx="9" cy="11.5" r="1.25" fill="currentColor" stroke="none"/>'
		+ '<circle class="fm-ac fm-a-blink-b" cx="12.8" cy="11.5" r="1.25" fill="currentColor" stroke="none"/>'
		+ '<circle class="fm-ac fm-a-blink-c" cx="16.6" cy="11.5" r="1.25" fill="currentColor" stroke="none"/>',

	/* AT 终端：终端窗口 + 提示符 + 持续闪烁光标 */
	at: '<rect x="2.6" y="4" width="18.8" height="16" rx="2.8"/>'
		+ '<path d="M2.6 8.4h18.8" stroke-width="1.4"/>'
		+ '<circle cx="5.4" cy="6.2" r=".7" fill="currentColor" stroke="none"/><circle cx="7.6" cy="6.2" r=".7" fill="currentColor" stroke="none"/>'
		+ '<path class="fm-ac" d="m6.4 12.2 2.8 2.3-2.8 2.3"/><path d="M11.4 16.8h3.6"/>'
		+ '<rect class="fm-a-cursor" x="16.2" y="15.1" width="2.3" height="3.3" rx=".5" fill="currentColor" stroke="none"/>',

	/* 服务设置：双齿轮啮合反向持续旋转 */
	settings: '<g class="fm-a-spin" style="transform-origin:9px 12.5px"><circle cx="9" cy="12.5" r="4.2"/><circle cx="9" cy="12.5" r="1.5"/>'
		+ '<path d="M9 6.3v2M9 16.7v2M2.8 12.5h2M13.2 12.5h2M4.6 8.1l1.4 1.4M12 15.5l1.4 1.4M4.6 16.9 6 15.5M12 9.5l1.4-1.4"/></g>'
		+ '<g class="fm-ac fm-a-spin-rev" style="transform-origin:16.6px 9px"><circle cx="16.6" cy="9" r="3.1" fill="#fff" fill-opacity=".88"/><circle cx="16.6" cy="9" r="1.1"/>'
		+ '<path d="M16.6 4.6v1.3M16.6 12.1v1.3M12.2 9h1.3M19.7 9h1.3M13.5 5.9l.9.9M18.8 11.2l.9.9"/></g>',

	signal: '<path d="M4 16v3.5M8.7 13v6.5M13.4 9.5v10M18.1 6v13.5" stroke-width="2.6"/>'
		+ '<path class="fm-ac fm-a-wave" d="M3 5.5a11 11 0 0 1 15.5 0" stroke-width="1.5"/>',

	chip: '<rect x="6" y="6" width="12" height="12" rx="2.4"/><rect x="9.4" y="9.4" width="5.2" height="5.2" rx="1" class="fm-ac"/>'
		+ '<path d="M9 2.8V6M12 2.8V6M15 2.8V6M9 18v3.2M12 18v3.2M15 18v3.2M2.8 9H6M2.8 12H6M2.8 15H6M18 9h3.2M18 12h3.2M18 15h3.2" stroke-width="1.5"/>'
		+ '<circle class="fm-ac fm-a-pkt-x" style="--x0:-4px;--x1:4px" cx="9" cy="4.4" r="1.2" fill="currentColor" stroke="none"/>',

	ethernet: '<rect x="2.8" y="13" width="18.4" height="7" rx="2"/><path d="M6.5 13V9.5A2 2 0 0 1 8.5 7.5h7a2 2 0 0 1 2 2V13M6.5 16.5h2M11 16.5h2"/>'
		+ '<circle class="fm-ac fm-a-blink-a" cx="18" cy="16.5" r="1.15" fill="currentColor" stroke="none"/>'
		+ '<circle class="fm-ac fm-a-pkt-x" style="--x0:-3px;--x1:3px" cx="8.5" cy="10.2" r="1" fill="currentColor" stroke="none"/>',

	thermometer: '<path d="M9.5 14.4V4.8a2.5 2.5 0 0 1 5 0v9.6a4.2 4.2 0 1 1-5 0z"/><path class="fm-ac" d="M12 10.5v6.2" stroke-width="2.4"/>'
		+ '<circle class="fm-ac fm-a-glow" cx="12" cy="18.2" r="2" fill="currentColor" stroke="none"/>'
		+ '<g class="fm-a-wave"><path class="fm-ac" d="M17.5 7.5c1.2 1.3 1.2 2.7 0 4M20.3 6c1.4 1.8 1.4 4 0 5.8" stroke-width="1.4"/></g>',

	lock: '<rect x="4.6" y="10.4" width="14.8" height="10.2" rx="2.4"/><path d="M8 10.4V7.2a4 4 0 0 1 8 0v3.2"/>'
		+ '<circle class="fm-ac fm-a-ping" style="transform-origin:12px 15.3px" cx="12" cy="15.3" r="3.4" stroke-width="1"/>'
		+ '<circle class="fm-ac" cx="12" cy="15.3" r="1.4" fill="currentColor" stroke="none"/>',

	unlock: '<rect x="4.6" y="10.4" width="14.8" height="10.2" rx="2.4"/><path d="M8 10.4V7.2a4 4 0 0 1 7.6-1.7"/>'
		+ '<circle class="fm-ac fm-a-blink-a" cx="12" cy="15.3" r="1.4" fill="currentColor" stroke="none"/>',

	band: '<g class="fm-a-wave-x"><path class="fm-ac" d="M2.5 12c2.2-5.2 4.2-5.2 6.4 0s4.2 5.2 6.4 0 4.2-5.2 6.2 0"/></g>'
		+ '<path d="M3 5.2h18M3 18.8h18" opacity=".32" stroke-width="1.3"/>'
		+ '<circle class="fm-ac fm-a-pkt-x" style="--x0:-5px;--x1:5px" cx="12" cy="5.2" r="1.2" fill="currentColor" stroke="none"/>',

	target: '<circle cx="12" cy="12" r="7.6"/><circle cx="12" cy="12" r="3.2" class="fm-ac"/><path d="M12 2.2v3.2M12 18.6v3.2M2.2 12h3.2M18.6 12h3.2" stroke-width="1.6"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><path class="fm-ac" d="M12 12V4.8" stroke-width="1.4"/><circle class="fm-ac" cx="12" cy="4.8" r="1.2" fill="currentColor" stroke="none"/></g>',

	radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.8" opacity=".35" stroke-width="1.2"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><path d="M12 3a9 9 0 0 1 8.2 5.2L12 12z" fill="currentColor" opacity=".12" stroke="none"/><path class="fm-ac" d="M12 12V3" stroke-width="1.6"/></g>'
		+ '<circle class="fm-a-blink-a" cx="15.6" cy="9.2" r="1.2" fill="currentColor" stroke="none"/><circle class="fm-a-blink-c" cx="8.4" cy="15.2" r="1" fill="currentColor" stroke="none"/>',

	refresh: '<g class="fm-a-spin-slow" style="transform-origin:12px 12px"><path d="M20 11a8 8 0 0 0-14.2-4.4L4 8"/><path d="M4 3.2V8h4.8"/>'
		+ '<path d="M4 13a8 8 0 0 0 14.2 4.4L20 16"/><path d="M20 20.8V16h-4.8" class="fm-ac"/></g>',

	reboot: '<path class="fm-a-spin-slow" style="transform-origin:12px 12px" d="M18.4 7.6A8 8 0 1 0 20 12" fill="none"/>'
		+ '<path class="fm-ac" d="M12 3.2V10" stroke-width="2.2"/><circle class="fm-a-pkt-y" style="--y0:3px;--y1:-3px" cx="20" cy="12" r="1.3" fill="currentColor" stroke="none"/>',

	shield: '<path d="M12 2.8 19.4 6v5.4c0 4.6-3.1 7.9-7.4 9.4-4.3-1.5-7.4-4.8-7.4-9.4V6L12 2.8z"/>'
		+ '<path class="fm-ac fm-a-glow" d="m8.6 12 2.3 2.3 4.5-4.6" stroke-width="2"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="2.8" r="1.2" fill="currentColor" stroke="none"/></g>',

	usb: '<path d="M12 4v15M12 16.5a3.2 3.2 0 0 1-3.2-3.2V10M12 14.5a3.2 3.2 0 0 0 3.2-3.2V8.6"/>'
		+ '<path d="m12 2.8-1.8 2.6h3.6L12 2.8z" fill="currentColor"/><circle cx="8.8" cy="8.8" r="1.5"/><circle cx="15.2" cy="7" r="1.6"/><circle cx="12" cy="20" r="1.7" fill="currentColor"/>'
		+ '<circle class="fm-ac fm-a-pkt-y" style="--y0:3px;--y1:-4px" cx="12" cy="11" r="1.25" fill="currentColor" stroke="none"/>',

	radioMode: '<path class="fm-a-wave" d="M4.2 9.6a11.4 11.4 0 0 1 15.6 0"/><path class="fm-a-wave-b" d="M7.4 13a6.4 6.4 0 0 1 9.2 0"/>'
		+ '<circle class="fm-ac" cx="12" cy="16.8" r="1.7" fill="currentColor" stroke="none"/>'
		+ '<circle class="fm-ac fm-a-ping" style="transform-origin:12px 16.8px" cx="12" cy="16.8" r="3" stroke-width="1"/>',

	clock: '<circle cx="12" cy="12" r="9"/><g class="fm-a-spin-hour" style="transform-origin:12px 12px"><path d="M12 12V7.4" stroke-width="2"/></g>'
		+ '<g class="fm-a-spin-min" style="transform-origin:12px 12px"><path class="fm-ac" d="M12 12l4.4 2.1" stroke-width="1.8"/></g>'
		+ '<circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',

	diagnostic: '<rect x="2.6" y="4" width="18.8" height="16" rx="2.6"/><path d="M5.2 12h2.8l1.8-4.2 3.6 8.4 1.8-4.2h3.6" class="fm-ac fm-a-flow" stroke-width="1.9"/>',

	probe: '<circle cx="10.4" cy="10.4" r="6.6"/><path d="m15.3 15.3 5 5" stroke-width="2.1"/>'
		+ '<g class="fm-a-spin" style="transform-origin:10.4px 10.4px"><path class="fm-ac" d="M6.8 10.4a3.6 3.6 0 0 1 3.6-3.6" stroke-width="2.2"/></g>',

	sim: '<path d="M7 3.4h6.6l4.9 4.9V20a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1z"/>'
		+ '<rect x="8.6" y="11" width="6.8" height="5.6" rx="1.1" class="fm-ac"/><path d="M12 11v5.6" class="fm-ac" stroke-width="1.3"/>'
		+ '<circle class="fm-ac fm-a-pkt-y" style="--y0:4px;--y1:-3px" cx="18" cy="14.5" r="1" fill="currentColor" stroke="none"/>',

	key: '<circle cx="7.8" cy="15.6" r="4.4"/><path d="m11 12.4 8.6-8.6M16.4 7l2.4 2.4M14.2 9.2l2 2"/>'
		+ '<g class="fm-a-spin" style="transform-origin:7.8px 15.6px"><circle class="fm-ac" cx="7.8" cy="11.2" r="1" fill="currentColor" stroke="none"/></g>',

	archive: '<rect x="3" y="3.8" width="18" height="4.4" rx="1.2"/><path d="M5 8.2h14v10.4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8.2z"/>'
		+ '<g class="fm-a-float"><path class="fm-ac" d="M12 11v5M9.8 14.2l2.2 2.2 2.2-2.2" stroke-width="1.8"/></g>',

	backup: '<rect x="3" y="3.8" width="18" height="4.4" rx="1.2"/><path d="M5 8.2h14v10.4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8.2z"/>'
		+ '<g class="fm-a-float"><path class="fm-ac" d="M12 16v-5M9.8 12.8 12 10.6l2.2 2.2" stroke-width="1.8"/></g>',

	sort: '<g class="fm-sort-up fm-a-sort-up"><path d="M8 15.5v-10m0 0L4.6 8.9M8 5.5l3.4 3.4"/></g>'
		+ '<g class="fm-sort-down fm-a-sort-down"><path d="M16 8.5v10m0 0 3.4-3.4M16 18.5l-3.4-3.4"/></g>',

	plus: '<circle cx="12" cy="12" r="9.2" stroke-dasharray="3 4" opacity=".4" stroke-width="1.3"/>'
		+ '<path d="M12 7.2v9.6M7.2 12h9.6" stroke-width="2.3"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="2.8" r="1.6" fill="currentColor" stroke="none"/></g>',

	send: '<g class="fm-a-fly"><path d="m21.5 2.5-7.1 19-3.8-8.3-8.1-3.5 19-7.2z"/><path class="fm-ac" d="m10.6 13.2 10.9-10.7"/></g>'
		+ '<path class="fm-ac fm-a-flow" d="M3.2 15.8h4.2M2.4 19.2h5.2" stroke-width="1.5"/>',

	trash: '<g class="fm-a-lid" style="transform-origin:4.5px 6px"><path d="M3.4 6h17.2M9.2 6V3.8h5.6V6"/></g>'
		+ '<path d="M5.4 6l.9 13.8a1.5 1.5 0 0 0 1.5 1.4h8.4a1.5 1.5 0 0 0 1.5-1.4L18.6 6"/>'
		+ '<path class="fm-ac" d="M10 10.5v6.4M14 10.5v6.4" stroke-width="1.6"/>',

	archiveBox: '<rect x="3" y="4" width="18" height="4.5" rx="1.2"/><path d="M5 8.5h14v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-10z"/>',

	back: '<g class="fm-a-nudge"><path d="m13.8 5.5-6.4 6.5 6.4 6.5"/></g><path class="fm-ac fm-a-flow" d="M21 12H8.5"/>',

	zap: '<path d="M13.2 2.4 4.6 13.4h6.1l-.9 8.2 9.6-11.4h-6.4l.2-7.8z"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="12" r="10.4" stroke-dasharray="2 6" stroke-width="1.1" opacity=".6"/></g>',

	warn: '<path d="M10.3 4 2.4 17.8A2 2 0 0 0 4.1 20.8h15.8a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z"/>'
		+ '<path class="fm-ac" d="M12 9.2v4.4" stroke-width="2.2"/><circle class="fm-ac fm-a-blink-a" cx="12" cy="17.1" r="1.2" fill="currentColor" stroke="none"/>',

	check: '<circle cx="12" cy="12" r="9"/><path class="fm-ac fm-a-glow" d="m8 12.2 2.8 2.8 5.4-5.8" stroke-width="2.1"/>',

	info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.2v5.4" stroke-width="2"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="3" r="1.3" fill="currentColor" stroke="none"/></g>',

	close: '<path d="m6.8 6.8 10.4 10.4M17.2 6.8 6.8 17.2" stroke-width="2"/>',

	copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5.5 15H4.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2H14a2 2 0 0 1 2 2v1" transform="translate(1 1)"/>'
		+ '<path class="fm-ac fm-a-glow" d="M12 13h6M12 17h4" stroke-width="1.5"/>',

	modem: '<rect x="2.6" y="12" width="18.8" height="8.4" rx="2.4"/><path d="M6.4 16.2h.01M9.8 16.2h.01M13.2 16.2h.01" stroke-width="2.6" stroke-linecap="round"/>'
		+ '<g class="fm-a-wave"><path class="fm-ac" d="M7.4 7.8a6.6 6.6 0 0 1 9.2 0"/><path class="fm-ac" d="M9.8 10.3a3.2 3.2 0 0 1 4.4 0"/></g>',

	power: '<path d="M12 3v8" stroke-width="2.2"/><path d="M6.4 6.4a8 8 0 1 0 11.2 0"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="2.8" r="1.3" fill="currentColor" stroke="none"/></g>',

	user: '<circle cx="12" cy="8.2" r="3.6"/><path d="M5.2 20a6.8 6.8 0 0 1 13.6 0"/>'
		+ '<g class="fm-a-spin" style="transform-origin:12px 12px"><circle class="fm-ac" cx="12" cy="12" r="10.4" stroke-dasharray="2.5 5" stroke-width="1.1"/></g>',

	phone: '<path d="M21.5 16.9v2.8a1.9 1.9 0 0 1-2.1 1.9 19 19 0 0 1-8.2-2.9 18.6 18.6 0 0 1-5.8-5.8 19 19 0 0 1-2.9-8.2A1.9 1.9 0 0 1 4.4 2.6h2.8a1.9 1.9 0 0 1 1.9 1.6c.1.9.3 1.8.7 2.7a1.9 1.9 0 0 1-.4 2L8 10.3a15.2 15.2 0 0 0 5.7 5.7l1.4-1.4a1.9 1.9 0 0 1 2-.4c.9.3 1.8.6 2.7.7a1.9 1.9 0 0 1 1.7 2z"/>'
		+ '<path class="fm-ac fm-a-wave" d="M15 4a5 5 0 0 1 5 5"/>'
};

/* 别名：兼容 status/settings/network 等视图原有图标命名 */
var ALIAS = {
	tower: 'status', gear: 'settings', cogs: 'settings', sliders: 'settings',
	serial: 'usb', usbMode: 'usb', radioMode: 'radioMode', wifi: 'radioMode',
	clock: 'clock', time: 'clock', diagnostic: 'diagnostic', activity: 'diagnostic',
	shieldDanger: 'shield', shield: 'shield', target: 'target', lockcell: 'lock',
	scan: 'radar', lockband: 'band', ethernet: 'ethernet', thermometer: 'thermometer',
	chip: 'chip', signal: 'signal', lock: 'lock', plus: 'plus', send: 'send',
	trash: 'trash', delete: 'trash', archive: 'archive', backup: 'backup',
	back: 'back', search: 'probe', probe: 'probe', sort: 'sort', zap: 'zap',
	warn: 'warn', check: 'check', ok: 'check', info: 'info', close: 'close',
	copy: 'copy', modem: 'modem', power: 'power', user: 'user', sim: 'sim',
	simSwitch: 'sim', writeKey: 'key', key: 'key', reboot: 'reboot', refresh: 'refresh',
	dial: 'dial', network: 'network', sms: 'sms', at: 'at', status: 'status', settings: 'settings'
};

function svgMarkup(name, opts) {
	opts = opts || {};
	var raw = String(name || 'info');
	var key = ART[raw] ? raw : (ALIAS[raw] || 'info');
	var size = opts.size || 20;
	var extra = opts.cls ? ' ' + opts.cls : '';
	var sortAttr = opts.dir ? ' data-sort="' + opts.dir + '"' : '';
	return '<svg xmlns="http://www.w3.org/2000/svg" class="fm-ico fm-ico-' + key + extra + '"'
		+ ' width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none"'
		+ ' stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"'
		+ ' aria-hidden="true" focusable="false"' + sortAttr + '>' + ART[key] + '</svg>';
}

function icon(name, opts) {
	ensureCss();
	return fromMarkup(svgMarkup(name, opts));
}

/* 把带文字的按钮/容器升级为「动态图标 + 文本标签」结构（不破坏原按钮事件引用） */
function withIcon(btn, name, text, opts) {
	if (!btn) return btn;
	var label = text != null ? String(text) : String(btn.textContent || '').trim();
	while (btn.firstChild) btn.removeChild(btn.firstChild);
	btn.appendChild(icon(name, { size: (opts && opts.size) || 17 }));
	var span = document.createElement('span');
	span.className = 'fm-btn-label';
	span.textContent = label;
	btn.appendChild(span);
	if (!btn.classList.contains('fm-with-icon')) btn.classList.add('fm-with-icon');
	return btn;
}

/* 会话头像渐变配色（克制的现代色板，非卡通图片） */
var AVATAR_PALETTES = [
	[ '#2563eb', '#0ea5e9' ],
	[ '#4f46e5', '#8b5cf6' ],
	[ '#0d9488', '#14b8a6' ],
	[ '#0284c7', '#38bdf8' ],
	[ '#7c3aed', '#c084fc' ],
	[ '#059669', '#34d399' ],
	[ '#d97706', '#fbbf24' ],
	[ '#e11d48', '#fb7185' ]
];

function hashStr(s) {
	var h = 2166136261;
	var str = String(s || 'fm350');
	for (var i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = (h * 16777619) >>> 0;
	}
	return h;
}

function avatarInnerMarkup(isSent, seed) {
	uidSeq++;
	var id = 'fmav' + uidSeq;
	var pair = isSent ? [ '#2563eb', '#06b6d4' ] : AVATAR_PALETTES[hashStr(seed) % AVATAR_PALETTES.length];
	var glyph = isSent
		/* 本机发出：小基站/信号塔剪影 */
		? '<path d="M12 20v-8M9.2 20h5.6M10.4 15.2h3.2" stroke="#fff" stroke-width="1.9" stroke-linecap="round" fill="none"/>'
			+ '<path d="M8.4 10.6a5 5 0 0 1 7.2 0M6.4 8.3a7.9 7.9 0 0 1 11.2 0" stroke="#fff" stroke-width="1.7" stroke-linecap="round" fill="none" class="fm-a-wave"/>'
		/* 对方：简洁人物剪影 */
		: '<circle cx="12" cy="9.2" r="2.7" fill="none" stroke="#fff" stroke-width="1.8"/>'
			+ '<path d="M6.6 18.6a5.4 5.4 0 0 1 10.8 0" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>';
	return '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1">'
		+ '<stop offset="0%" stop-color="' + pair[0] + '"/><stop offset="100%" stop-color="' + pair[1] + '"/>'
		+ '</linearGradient></defs>'
		+ '<circle cx="12" cy="12" r="11.6" fill="none" stroke="' + pair[0] + '" stroke-opacity=".16" stroke-width="1.2"/>'
		+ '<g class="fm-av-spin" style="transform-origin:12px 12px"><circle cx="12" cy="12" r="11.1" fill="none" stroke="' + pair[1] + '" stroke-width="1.25" stroke-dasharray="4 9" stroke-linecap="round"/></g>'
		+ '<circle cx="12" cy="12" r="9.4" fill="url(#' + id + ')"/>'
		+ glyph;
}

function avatar(isSent, sizeCls, seed) {
	var span = document.createElement('span');
	span.className = 'fm-avatar-box ' + (sizeCls || '');
	span.setAttribute('aria-hidden', 'true');
	span.innerHTML = '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">' + avatarInnerMarkup(isSent, seed) + '</svg>';
	return span;
}

function avatarMarkup(isSent, seed) {
	return '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">' + avatarInnerMarkup(isSent, seed) + '</svg>';
}

function fillAvatar(el, isSent, seed) {
	if (el) el.innerHTML = avatarMarkup(isSent, seed);
	return el;
}

/* 页头/短信横幅的立体动态徽标（80×80，外轨道 + 脉冲光环 + 渐变底座 + 信号波） */
function emblemMarkup() {
	uidSeq++;
	var id = 'fmeb' + uidSeq;
	return '<svg class="fm-emblem" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="72" height="72" fill="none" aria-hidden="true">'
		+ '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2563eb"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs>'
		+ '<circle cx="40" cy="40" r="37" fill="none" stroke="#38bdf8" stroke-opacity=".22" stroke-width="1.5"/>'
		+ '<g class="fm-a-spin" style="transform-origin:40px 40px"><circle cx="40" cy="40" r="36" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="10 16" stroke-linecap="round" opacity=".55"/>'
		+ '<circle cx="40" cy="4" r="3.2" fill="#2563eb"/></g>'
		+ '<g class="fm-a-spin-rev" style="transform-origin:40px 40px"><circle cx="40" cy="40" r="31" fill="none" stroke="#0ea5e9" stroke-width="1.4" stroke-dasharray="3 7" opacity=".5"/></g>'
		+ '<circle class="fm-a-ping" style="transform-origin:40px 40px" cx="40" cy="40" r="25" fill="none" stroke="#0ea5e9" stroke-width="2" opacity=".45"/>'
		+ '<rect x="19" y="19" width="42" height="42" rx="14" fill="url(#' + id + ')"/>'
		+ '<path d="M29 52v-7M35.5 52v-11M42 52V35M48.5 52V30" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/>'
		+ '<path class="fm-emblem-wave fm-a-wave" d="M28 25.5a17 17 0 0 1 24 0" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/>'
		+ '</svg>';
}

function emblem() {
	ensureCss();
	return fromMarkup(emblemMarkup());
}

var api = {
	UNIFIED_CSS_VERSION: UNIFIED_CSS_VERSION,
	ensureCss: ensureCss,
	icon: icon,
	svgMarkup: svgMarkup,
	withIcon: withIcon,
	avatar: avatar,
	avatarMarkup: avatarMarkup,
	fillAvatar: fillAvatar,
	emblem: emblem,
	emblemMarkup: emblemMarkup
};

return L.Class.extend(api);
