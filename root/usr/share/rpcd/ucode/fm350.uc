#!/usr/bin/env ucode
/*
 * rpcd ucode 插件：把 LuCI 前端的 ubus 调用转发给 Rust 后端 fm350d。
 *
 * ## 传输层（v1.2 起）：本地 TCP newline-JSON，一请求一连接
 *
 * LuCI JS → ubus → 本文件 → 原生 TCP socket（ucode-mod-socket）→ Rust rpc 层
 *   → Rust rpc 层（见 rust/src/rpc/mod.rs）→ 业务 dispatch → 一行 JSON 回来。
 *
 * 与旧「每次 popen 一个 fm350d CLI 进程再连 HTTP」相比：少一层 fork 与
 * JSON 重编码，协议从自实现 HTTP/1.1 换成一行 JSON（半包/粘包由 \n 定界
 * 天然解决）。CLI（/usr/sbin/fm350d）保留，供 SSH 手工调试。
 *
 * ## 设计要点
 *
 *   1. 所有 AT 口操作由 fm350d 独占持有（工作线程 + 邮箱），这里只是薄代理；
 *   2. **不依赖 json 模块**：部分固件的 ucode（libucode20230711）不含 json
 *      模块，因此响应行原样放进 raw 字段返回，由 LuCI JS 端做 JSON.parse。
 *      请求侧用 sprintf('%J') 序列化（ucode 内建，输出合法 JSON）。
 *   3. **必须为带参方法声明 args**：rpcd 依据方法里的 args 字段生成 ubus
 *      方法签名。声明中默认值的类型即签名类型；一律字符串（items/all 例外，
 *      与移植的 MT5700 短信中心前端绑定顺序严格一致）。
 *   4. **LuCI 卡死防御（rpcd 侧的多道闸）**：rpcd 的 ucode 插件在 rpcd
 *      主循环内**同步**执行——本文件堵多久，整个 ubus 通道就堵多久。
 *        a) **存活门**：AT 依赖类调用先做零 fork 的守护存活检查；
 *        b) **端口预检**：读 /proc/net/tcp 判断回环端口是否在监听，
 *           未监听直接快速失败（零子进程、零临时文件）；
 *        c) **窄范围熔断**：仅连续 3 次真实 AT 读超时后冷却 6s，不拦截非 AT 接口；
 *        d) **原生 socket 硬超时**：ucode socket.poll + /proc/uptime 单调时钟总预算；
 *        e) **读缓存**：轮询类读端点缓存 6 s（/tmp 下 ts+raw 文本文件）。
 *   5. **无子进程与临时请求文件**：传输全程在 ucode 进程内用原生 socket 完成，
 *      请求参数不拼 shell、不落盘，杜绝命令注入与临时文件残留。
 *
 * 暴露的 ubus 对象：
 *   luci.fm350      状态、信息、信号、PDP、网络、锁频、拨号、透传 AT、IMEI、端口枚举
 *   luci.fm350.sms  短信列表 / 发送 / 删除 / 存储（旧细粒度）+ 聚合动作（移植页用）
 */

'use strict';

import * as fs from 'fs';
import * as uci from 'uci';
import * as socket from 'socket';

/* ---- RPC 目标 ---- */

const PID_FILE = '/var/run/fm350d.pid';

/* 读缓存目录与 TTL（秒）。轮询类读端点在 TTL 内直接回缓存，
 * 不 fork、不碰串口。TTL 取 6 s：小于 LuCI 常见轮询间隔的 2 倍。 */
const CACHE_TTL = 6;
const CACHE_DIR = '/tmp';

/* 临时文件/缓存文件收紧到 0600：请求里有短信正文、PPP 密码、AT 指令，
 * 缓存里有 IMEI/ICCID 等；/tmp 全局可读，默认 umask 下会是 0644。
 *
 * 注意：必须定义在 rpcCall / cache_put 等调用点之前。ucode 在 rpcd 的
 * 严格模块模式下不提升函数声明，若定义在后面，调用时会抛
 * "access to undeclared variable chmod_private"，status 等所有走临时
 * 文件的接口全部失败，前端报「后端请求失败」且 /tmp 残留 rpc 请求文件。 */
function chmod_private(path) {
	try { if (fs.chmod) fs.chmod(path, 0x180); } catch (e) { /* 旧固件无 chmod 则忽略 */ }
}

/* 兜底超时（秒）：读类必须大于后端 daemon 的读类预算（api::budget READ=10s）、
 * 小于前端护栏（api.js 30s）；写类（拨号全流程、短信发送等）给足余量
 * （后端写类上限 85s）。 */
const TMO_READ = 12;
const TMO_WRITE = 90;
/* 短信 AT 读查询（list/capacity/get_smsc/storage）代理兜底超时：必须大于
 * daemon SMS_READ(25s)，且小于前端 rpc.js 短信读护栏(45s)。 */
const TMO_SMS_READ = 28;

/* 熔断策略（v1.2.0-r39 起）：改为 rpcd 进程内存计数，且**只统计真实读写总预算
 * 耗尽（或连接建立后零字节提前断开）的 AT 调用**，连续 3 次才进入 6s 短冷却；
 * 非 AT 通道（ping/events/net/ports/config/time/task/session/store 本地接口）永不拦截，
 * 单次瞬时连接失败不再触发全站 15s 熔断。旧实现把 nc 在 rpcd 内秒回 rc=1 的空
 * 输出一律当作 12s 超时并写 /tmp/fm350-backend-down，一次抖动拖死所有页面。 */
let _atFailStreak = 0;
let _cooldownUntilMs = 0;

/* 无模组待机标记：由 fm350d 在「配置 AT 口不存在且无 FM350（0e8d:7127 / 2cb7）串口」时
 * 写入 /tmp。命中后 AT 依赖类请求直接毫秒级失败，不写临时文件、不 fork
 * timeout/nc，避免无模组时几十个并发 LuCI 调用把 rpcd 同步通道拖死。
 * 热插拔或重新配置 AT 口后由守护/配置写路径移除该标记。 */
const NO_MODEM_FLAG = '/tmp/fm350-modem-absent';

/* 读 RPC 配置：端口来自 UCI（fm350.main.api_port），缺省 8766。 */
let _rpcPort = null;
function rpcPort() {
	if (_rpcPort == null) {
		_rpcPort = 8766;
		try {
			const cursor = uci.cursor();
			const v = cursor.get('fm350', 'main', 'api_port');
			if (v != null && match('' + v, /^[0-9]+$/) != null && int(v) > 0)
				_rpcPort = int(v);
		} catch (e) { /* 无游标/无节 → 缺省 */ }
	}
	return _rpcPort;
}

/* ---- 熔断标记 ---- */

/* 毫秒级单调时钟：time()/time(true) 在本固件只给整数秒，用 /proc/uptime 取毫秒。 */
function monoMs() {
	try {
		const u = fs.readfile('/proc/uptime');
		if (u != null) {
			const txt = '' + u;
			const sp = index(txt, ' ');
			const tok = sp > 0 ? substr(txt, 0, sp) : txt;
			const dot = index(tok, '.');
			if (dot > 0)
				return int(substr(tok, 0, dot)) * 1000 + int(substr(tok, dot + 1, 2));
		}
	} catch (e) { /* 回退秒级时钟 */ }
	return time() * 1000;
}

function circuitExempt(method, params) {
	if (method != 'sms')
		return index(['ping', 'events', 'net', 'ports', 'config', 'time',
			'task', 'task_submit', 'task_cancel', 'sshfwd'], method) >= 0;
	const act = (params != null && params.action != null) ? '' + params.action : '';
	return index(['session_open', 'session_renew', 'session_release',
		'store_stats', 'store_read', 'store_drop'], act) >= 0;
}

function noteAtTimeout() {
	_atFailStreak++;
	if (_atFailStreak >= 3)
		_cooldownUntilMs = monoMs() + 6000;
}

function clearBackendDown() {
	_atFailStreak = 0;
	_cooldownUntilMs = 0;
	try {
		if (fs.stat('/tmp/fm350-backend-down') != null)
			fs.unlink('/tmp/fm350-backend-down');
	} catch (e) { /* 旧版残留标记清理失败不影响内存态 */ }
}

/* /proc/net/tcp 是否有 127.0.0.1:<port> 的 LISTEN(0A) 行。
 * 端口转十六进制大写（8766 → 223D），本地地址列形如 "0100007F:223D"；
 * 状态列必须带空格的 ' 0A '，避免匹配到 inode/计时列里的 0A 子串。 */
function toHexUpper(n) {
	const digits = '0123456789ABCDEF';
	let v = int(n);
	if (v < 0)
		v = 0;
	if (v == 0)
		return '0';
	let out = '';
	while (v > 0) {
		out = substr(digits, v % 16, 1) + out;
		v = int(v / 16);
	}
	if (length(out) % 2 == 1)
		out = '0' + out;
	return out;
}

function tcpHasListen(tcpContent, port) {
	const key = '0100007F:' + toHexUpper(port);
	let lines = split(tcpContent, '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = lines[i];
		if (index(line, key) < 0)
			continue;
		if (index(line, ' 0A ') >= 0)
			return true;
	}
	return false;
}
/* ---- 单次 RPC 调用：一行 JSON 进、一行 JSON 出 ---- */

/* 带 EINTR 重试的 socket.poll：rpcd 派生的 ucode 工作进程会收到并发子进程退出等
 * 信号，poll() 被信号打断返回 -1/EINTR（官方 socket 模块内部不重试，直接返回 null）。
 * 这里把 errno==4(EINTR) 吸收掉，用剩余预算继续等待；其余 errno 如实返回错误。 */
function pollSocket(conn, events, maxMs) {
	const deadline = monoMs() + (maxMs > 0 ? maxMs : 1);
	while (true) {
		const left = deadline - monoMs();
		if (left <= 0)
			return { ok: true, ready: [] };
		let r = null;
		let thrown = '';
		try { r = socket.poll(left, [conn, events]); } catch (e) { thrown = '' + e; }
		if (r != null)
			return { ok: true, ready: r };
		let errCode = 0;
		try { errCode = socket.error(true); } catch (e) {}
		if (errCode == 4) // EINTR: Interrupted system call，立即重试
			continue;
		return {
			ok: false,
			error: thrown != '' ? thrown : ('errno=' + errCode)
		};
	}
}

function rpcCall(method, params, timeoutSec) {
	const port = rpcPort();
	const budgetSec = (timeoutSec != null && timeoutSec > 0) ? timeoutSec : TMO_READ;
	const budgetMs = budgetSec * 1000;
	const tStart = monoMs();
	const exempt = circuitExempt(method, params);

	if (!exempt && monoMs() < _cooldownUntilMs) {
		const leftSec = Math.ceil((_cooldownUntilMs - monoMs()) / 1000);
		return {
			ok: false,
			error: '模组连续超时，AT 通道短暂冷却中（约 ' + leftSec + 's 后自动恢复）',
			cause: 'circuit-open'
		};
	}

	/* 端口预检：读内核 TCP 表，零子进程、零临时文件。 */
	let portChecked = false;
	let portUp = false;
	try {
		const tcp = fs.readfile('/proc/net/tcp');
		if (tcp != null && length(tcp) > 0) {
			portChecked = true;
			portUp = tcpHasListen('' + tcp, port);
		}
	} catch (e) {
		portChecked = false;
	}
	if (portChecked && !portUp) {
		return {
			ok: false,
			error: 'Rust 后端未运行（127.0.0.1:' + port + ' 未监听）：请确认 fm350d 服务已启动',
			cause: 'not-listening'
		};
	}

	/* 原生 TCP socket 直连：不再 fork sh + timeout + nc，也不写 /tmp 请求文件。
	 * 旧 nc 在 rpcd 上下文被信号 EINTR 打断后秒回 rc=1 零字节，原实现又把它误报
	 * 为 12s 超时并写全局熔断标记，造成短信页失败连带状态/网络页集体离线。 */
	const cleanParams = {};
	if (params != null) {
		for (let k in params) {
			if (k != '_rid' && params[k] != null)
				cleanParams[k] = params[k];
		}
	}
	const payload = sprintf('%J', { id: 1, method: method, params: cleanParams }) + '\n';
	const deadline = tStart + budgetMs;
	let conn = null;
	const connTimeout = (budgetMs > 0 && budgetMs < 2000) ? budgetMs : 2000;
	try {
		conn = socket.connect('127.0.0.1', port,
			{ family: socket.AF_INET, socktype: socket.SOCK_STREAM }, connTimeout);
	} catch (e) {
		return {
			ok: false,
			error: '无法连接 Rust 后端（127.0.0.1:' + port + '）：' + e.message,
			cause: 'connect-failed'
		};
	}
	if (!conn) {
		return { ok: false, error: '无法连接 Rust 后端', cause: 'connect-failed' };
	}
	const closeConn = function() {
		try { conn.close(); } catch (e) { /* 已关闭 */ }
	};

	let sent = 0;
	const plen = length(payload);
	while (sent < plen) {
		const left = deadline - monoMs();
		if (left <= 0) {
			closeConn();
			return { ok: false, error: '发送 RPC 请求超时', cause: 'send-timeout' };
		}
		const pr = pollSocket(conn, socket.POLLOUT, left < 2000 ? left : 2000);
		if (!pr.ok) {
			closeConn();
			return { ok: false, error: '发送通道 poll 异常: ' + pr.error, cause: 'poll-error' };
		}
		if (length(pr.ready) == 0)
			continue;
		let n = null;
		let sendErr = '';
		try { n = conn.send(substr(payload, sent), socket.MSG_NOSIGNAL); } catch (e) { sendErr = '' + e; }
		if (n == null || n <= 0) {
			let ecode = 0;
			try { ecode = socket.error(true); } catch (e) {}
			if (ecode == 4)
				continue; // send 被 EINTR 打断且未发出字节，安全重试
			closeConn();
			return { ok: false, error: '发送 RPC 请求失败' + (sendErr != '' ? ': ' + sendErr : ''), cause: 'send-failed' };
		}
		sent += n;
	}

	let out = '';
	while (true) {
		const left = deadline - monoMs();
		if (left <= 0) {
			closeConn();
			noteAtTimeout();
			return {
				ok: false,
				error: 'Rust 后端应答超时（超过 ' + budgetSec + 's 未返回）：模组可能正在执行长命令，请稍后重试',
				cause: 'timeout'
			};
		}
		const pr = pollSocket(conn, socket.POLLIN | socket.POLLHUP | socket.POLLERR, left);
		if (!pr.ok) {
			closeConn();
			return { ok: false, error: '接收通道 poll 异常: ' + pr.error, cause: 'poll-error' };
		}
		if (length(pr.ready) == 0)
			continue; // 单次 poll 空转，回到循环顶部按总 deadline 判定是否真超时
		let chunk = null;
		try { chunk = conn.recv(65536); } catch (e) { chunk = null; }
		if (chunk == null) {
			let ecode = 0;
			try { ecode = socket.error(true); } catch (e) {}
			if (ecode == 4)
				continue;
			closeConn();
			noteAtTimeout();
			return { ok: false, error: '读取 Rust 后端响应失败', cause: 'recv-failed' };
		}
		if (length(chunk) == 0)
			break;
		out += chunk;
		if (length(out) > 4194304) {
			closeConn();
			return { ok: false, error: 'Rust 后端响应超过 4 MiB 上限', cause: 'too-large' };
		}
		if (index(out, '\n') >= 0)
			break;
	}
	closeConn();

	if (length(out) == 0) {
		/* 服务端可能因 MAX_CONNS 满载未读请求直接关闭；只有非满载类持续空回复
		 * 才计入熔断计数（连续 3 次才触发 6s 冷却），普通错误如实透传。 */
		noteAtTimeout();
		return { ok: false, error: 'Rust 后端提前关闭连接（未返回数据）', cause: 'empty-reply' };
	}
	const nl = index(out, '\n');
	const s = nl >= 0 ? substr(out, 0, nl) : out;
	/* 拿到任意一行完整 JSON 应答即证明后端未卡死，立即清零失败计数 */
	clearBackendDown();
	if (substr(s, 0, 1) != '{') {
		return { ok: false, error: 'Rust 后端应答异常: ' + substr(s, 0, 160), cause: 'bad-reply' };
	}
	return { ok: true, raw: s };
}


/* ---- LuCI 卡死防御：存活门与读缓存 ---- */

/* 存活门：读 pidfile → /proc/<pid>/cmdline 验证进程身份，全程零 fork。 */
function daemon_alive() {
	let txt = fs.readfile(PID_FILE);
	if (txt == null)
		return false;
	let m = match('' + txt, /[0-9]+/);
	if (m == null)
		return false;
	let cmd = fs.readfile('/proc/' + m[0] + '/cmdline');
	if (cmd == null)
		return false;
	return index('' + cmd, 'fm350d') >= 0;
}

/* 缓存键白名单（杜绝路径穿越）；超长键直接不缓存。 */
function cache_key_ok(key) {
	return length(key) <= 40 && match(key, /^[a-zA-Z0-9_.-]+$/) != null;
}

/* 读缓存：命中返回 { ok, raw }，未命中/过期/损坏返回 null。 */
function cache_get(key) {
	if (!cache_key_ok(key))
		return null;
	let txt = fs.readfile(CACHE_DIR + '/fm350.cache.' + key);
	if (txt == null)
		return null;
	let s = '' + txt;
	let nl = index(s, '\n');
	if (nl < 0)
		return null;
	let m = match(substr(s, 0, nl), /^[0-9]+/);
	if (m == null)
		return null;
	let ts = 0 + m[0];
	if (time() - ts > CACHE_TTL)
		return null;
	return { ok: true, raw: substr(s, nl + 1) };
}

/* 写缓存：仅缓存成功响应；失败绝不缓存，故障状态最多一个 TTL 后就能反映。 */
function cache_put(key, raw) {
	if (!cache_key_ok(key))
		return;
	let path = CACHE_DIR + '/fm350.cache.' + key;
	fs.writefile(path, '' + time() + '\n' + raw);
	chmod_private(path);
}

/* 无模组待机时，/status 与 /net 直接由 ucode 合成只读快照（零子进程）：
 * 状态页先展示「未检测到模组」而不是等待 nc/timeout 往返，整条 LuCI 的
 * ubus 通道也不会被无模组页面拖慢。 */
function no_modem_raw(method) {
	if (method != 'status' && method != 'net')
		return null;
	let port = '/dev/ttyUSB1', iface = 'fm350', iface_v6 = 'fm350v6';
	try {
		const cursor = uci.cursor();
		const p = cursor.get('fm350', 'main', 'at_port');
		const i4 = cursor.get('fm350', 'main', 'iface');
		const i6 = cursor.get('fm350', 'main', 'iface_v6');
		if (p != null && p != '') port = '' + p;
		if (i4 != null && i4 != '') iface = '' + i4;
		if (i6 != null && i6 != '') iface_v6 = '' + i6;
	} catch (e) { /* 无游标则用默认值 */ }
	if (method == 'status')
		return sprintf('%J', {
			ok: true,
			status: {
				modem_present: false,
				modem_state: 'absent',
				at_port: port,
				at_ready: false,
				info: {},
				signal: {},
				pdp: {},
				temperature: null,
				reason: '模组未识别：配置的 AT 口 ' + port + ' 不存在，且未发现 FM350（0e8d:7127 / 2cb7）串口。插件已进入无模组待机。'
			}
		});
	return sprintf('%J', {
		ok: true,
		net: {
			iface: iface, iface_v6: iface_v6, dev: null,
			ipv4: [], ipv6: [], routes: [], up: false,
			default4: false, default6: false, dns: [], dns6: []
		}
	});
}

/* 转发入口：可选存活门（gate）+ 可选读缓存（key）。
 *   gate=true  —— AT 依赖类：守护不在时立即报错，不发起 RPC；
 *   gate=false —— 守护无关类（ports / net / config / set）：照常执行；
 *   key 非 null —— 读缓存生效（只用于轮询类读端点，写类恒 null）。 */
function rpc_cached(method, params, to, key, gate) {
	if (gate && !daemon_alive())
		return { ok: false, error: '后端守护未运行：请执行 /etc/init.d/fm350d start，或检查插件是否完整安装' };
	if (fs.readfile(NO_MODEM_FLAG) != null) {
		const raw = no_modem_raw(method);
		if (raw != null)
			return { ok: true, raw: raw };
		if (gate)
			return {
				ok: false,
				cause: 'no-modem',
				error: '未检测到 FM350 模组（配置的 AT 口不存在，且未发现 FM350（0e8d:7127 / 2cb7）串口）：插件处于无模组待机，已跳过该操作'
			};
	}
	if (key != null) {
		let c = cache_get(key);
		if (c != null)
			return c;
	}
	let r = rpcCall(method, params, to);
	if (r.ok && key != null)
		cache_put(key, r.raw);
	return r;
}

function get_arg(req, name, dflt) {
	if (req && req.args && req.args[name] != null)
		return req.args[name];
	return dflt;
}

/* 参数统一转字符串（目标固件 ucode 无 String() 构造器，只能拼接）。 */
function s(v) {
	return '' + v;
}

/* ---------------------------------------------------------------- 对外方法 */

/* 读缓存键白名单：写操作成功后统一清空，避免写后最长 6 秒的脏读
 * （例如 hangup 后状态页仍显示已连接、锁频后信号页仍是旧值）。 */
function clear_read_caches() {
	const keys = ['status', 'info', 'signal', 'pdp', 'net', 'ports.np', 'ports.p',
		'cell', 'lock', 'rat', 'imei', 'sshfwd', 'sms.list', 'sms.capacity'];
	for (let i = 0; i < length(keys); i++) {
		try { fs.unlink(CACHE_DIR + '/fm350.cache.' + keys[i]); } catch (e) { /* 不存在即忽略 */ }
	}
}

/* 写操作成功后统一清读缓存。 */
function call_and_clear(method, params, to, gate) {
	let r = rpc_cached(method, params, to, null, gate);
	if (r.ok)
		clear_read_caches();
	return r;
}

/* 短信聚合动作分派。readOnly=true 的 sms_read 方法只放行只读动作，
 * 供 ACL 的 read 组授权（只读账号可看短信、不能发/删/改设置）。 */
function sms_dispatch(req, readOnly) {
	let a = req.args;
	let action = (a.action != null) ? s(a.action) : '';
	if (action == '')
		return { ok: false, error: '缺少 action' };
	let readKnown = ['list', 'capacity', 'get_smsc', 'storage',
		'store_stats', 'store_read'];
	let known = ['list', 'send', 'delete', 'capacity', 'get_smsc',
		'set_smsc', 'session_open', 'session_renew', 'session_release',
		'store_stats', 'store_read', 'store_drop', 'storage'];
	if (readOnly) {
		if (index(readKnown, action) < 0)
			return { ok: false, error: '只读方法不支持该短信动作: ' + action };
	} else if (index(known, action) < 0) {
		return { ok: false, error: '不支持的短信动作: ' + action };
	}
	let params = { action: action, _rid: (a._rid != null) ? s(a._rid) : null };
	if (a.destination != null)
		params.destination = s(a.destination);
	if (a.message != null)
		params.message = a.message;
	if (a.number != null)
		params.number = s(a.number);
	if (a.dedup_key != null)
		params.dedup_key = s(a.dedup_key);
	if (a.ttl_ms != null)
		params.ttl_ms = a.ttl_ms;
	if (a.session_id != null)
		params.session_id = a.session_id;
	if (a.all != null)
		params.all = a.all;
	if (a.mem != null)
		params.mem = s(a.mem);
	if (type(a.items) == 'array')
		params.items = a.items;
	if (type(a.indices) == 'array')
		params.indices = a.indices;
	let isWrite = (action == 'send' || action == 'delete' || action == 'set_smsc');
	let isAtRead = (action == 'list' || action == 'capacity'
		|| action == 'get_smsc' || action == 'storage');
	let to = isWrite ? TMO_WRITE : (isAtRead ? TMO_SMS_READ : TMO_READ);
	let cacheKey = (action == 'list') ? 'sms.list'
		: ((action == 'capacity' || action == 'storage') ? 'sms.capacity' : null);
	let r = rpc_cached('sms', params, to, cacheKey, true);
	if (r.ok && isWrite)
		clear_read_caches();
	return r;
}

return {
	'luci.fm350': {
		/* 探活（移植前端的健康检查）：读类零门槛 */
		'ping': { 'call': function(req) { return rpc_cached('ping', {}, null, 'ping', false); } },

		/* ---- 异步任务管理（设计文档 §6）：提交即回 task_id ----
		 * submit 本身零耗时（任务体跑在 daemon 阻塞池），读类预算足够；
		 * 查询/取消同为秒回。同步 /api/dial 保留，前端默认交互不变。 */
		'task_submit': {
			'args': { 'kind': '', 'apn': '', 'pdp_type': '' },
			'call': function(req) {
				let kind = s(get_arg(req, 'kind', ''));
				if (kind == '')
					return { ok: false, error: '缺少 kind' };
				let params = { kind: kind };
				let apn = s(get_arg(req, 'apn', ''));
				let pdpType = s(get_arg(req, 'pdp_type', ''));
				if (apn != '')
					params.apn = apn;
				if (pdpType != '')
					params.pdp_type = pdpType;
				return rpc_cached('task/submit', params, TMO_READ, null, true);
			}
		},
		'task': {
			'args': { 'id': '' },
			'call': function(req) {
				let id = s(get_arg(req, 'id', ''));
				let params = (id == '') ? {} : { id: id };
				let r = rpc_cached('task', params, TMO_READ, null, true);
				if (r.ok && r.raw != null && (index(r.raw, '"state":"completed"') >= 0
					|| index(r.raw, '"state":"failed"') >= 0
					|| index(r.raw, '"state":"cancelled"') >= 0
					|| index(r.raw, '"state":"timeout"') >= 0))
					clear_read_caches();
				return r;
			}
		},
		'task_cancel': {
			'args': { 'id': '' },
			'call': function(req) {
				let id = s(get_arg(req, 'id', ''));
				if (id == '')
					return { ok: false, error: '缺少 id' };
				return rpc_cached('task/cancel', { id: id }, TMO_READ, null, true);
			}
		},

		/* 事件轮询（新短信等 URC 事件经后端事件总线按 since 增量返回） */
		'events': {
			'args': { 'since': '' },
			'call': function(req) { return rpc_cached('events', { since: s(get_arg(req, 'since', '0')) }, null, null, false); }
		},

		/* 权威 NTP 时间状态（内存快照，无 AT 依赖、不缓存）；手动同步只投递
		 * 一个立即同步标记，后台 task 1 秒内响应，接口本身立即返回。 */
		'time': { 'call': function(req) { return rpc_cached('time', {}, null, null, false); } },
		'time_sync': { 'call': function(req) { return rpc_cached('time/sync', {}, TMO_READ, null, false); } },

		/* 读类：存活门 + 6s 缓存（LuCI 状态页轮询的主路径） */
		'status': { 'call': function(req) { return rpc_cached('status', {}, null, 'status', true); } },
		'info': { 'call': function(req) { return rpc_cached('info', {}, null, 'info', true); } },
		'signal': { 'call': function(req) { return rpc_cached('signal', {}, null, 'signal', true); } },
		'pdp': { 'call': function(req) { return rpc_cached('pdp', {}, null, 'pdp', true); } },
		/* net 不碰 AT 口（仅查接口/路由），守护不在也可用：只缓存不加门 */
		'net': { 'call': function(req) { return rpc_cached('net', {}, null, 'net', false); } },

		/* 候选 AT 口枚举。probe=0 时只读 sysfs，不做独占探测（更快）。
		 * 守护拉不起来时它恰恰是排障入口，永不加存活门；两种 probe 分开缓存。 */
		'ports': {
			'args': { 'probe': '' },
			'call': function(req) {
				let probe = s(get_arg(req, 'probe', '1'));
				if (probe == '0')
					return rpc_cached('ports', { probe: '0' }, null, 'ports.np', false);
				return rpc_cached('ports', { probe: '1' }, null, 'ports.p', false);
			}
		},
		'cell': { 'call': function(req) { return rpc_cached('cell', {}, null, 'cell', true); } },
		'lock': { 'call': function(req) { return rpc_cached('lock', {}, null, 'lock', true); } },
		'config': { 'call': function(req) { return rpc_cached('config', {}, null, null, false); } },

		'dial': {
			'args': { 'apn': '' },
			'call': function(req) {
				let apn = s(get_arg(req, 'apn', ''));
				if (apn != '') {
					/* 先单独落盘 APN：set 与 dial 各自一段 JSON，直排会让
					 * 前端 JSON.parse 抛错（APN 保存页报错的根因）。拆开执行：
					 * set 失败立即返回、不带旧 APN 继续拨。 */
					let r1 = rpc_cached('set', { key: 'apn', value: apn }, TMO_WRITE, null, true);
					if (!r1.ok)
						return r1;
				}
				let r = rpc_cached('dial', {}, TMO_WRITE, null, true);
				if (r.ok)
					clear_read_caches();
				return r;
			}
		},
		'hangup': { 'call': function(req) { return call_and_clear('hangup', {}, TMO_WRITE, true); } },

		'at': {
			'args': { 'cmd': '' },
			'call': function(req) {
				let cmd = s(get_arg(req, 'cmd', ''));
				if (cmd == '')
					return { ok: false, error: '缺少 cmd 参数' };
				return call_and_clear('at', { cmd: cmd }, TMO_WRITE, true);
			}
		},

		'lock_band': {
			'args': { 'args': '' },
			'call': function(req) {
				let args = s(get_arg(req, 'args', ''));
				if (args == '')
					return { ok: false, error: '缺少 args，例如 14 / 2 / 20 / 20,6,3,5078（恢复全频段用 20,6,3,0）' };
				return call_and_clear('lock/band', { args: args }, TMO_WRITE, true);
			}
		},
		'lock_cell': {
			'args': { 'args': '' },
			'call': function(req) {
				let args = s(get_arg(req, 'args', ''));
				if (args == '')
					return { ok: false, error: '缺少 args，例如 1,7,0,1800,294（p2：7=LTE/2=UMTS/0=GSM）或 0 取消' };
				return call_and_clear('lock/cell', { args: args }, TMO_WRITE, true);
			}
		},

		'rat': {
			'args': { 'order': '' },
			'call': function(req) {
				/* 前端可能传数组 ['128','4'] 或逗号字符串 '128,4'；旧实现 s() 直接转数组
				 * 会变成非预期格式。统一拼成逗号分隔字符串交后端处理（后端同时兼容两者）。
				 * order 为空表示读取当前 +EPRATL 优先顺序。 */
				let raw = get_arg(req, 'order', '');
				let order = '';
				if (type(raw) == 'array') {
					for (let i = 0; i < length(raw); i++) {
						if (order != '') order = order + ',';
						order = order + s(raw[i]);
					}
				} else {
					order = s(raw);
				}
				if (order == '')
					return rpc_cached('rat', {}, null, 'rat', true);
				return call_and_clear('rat', { order: order }, TMO_WRITE, true);
			}
		},

		/* ---- IMEI / 串号 ----
		 * 读取始终允许。写入属高风险不可逆操作，由后端加多重保护：
		 * 需先开启 imei_write，请求必须携带 confirm=1，写入前自动备份。
		 */
		'imei_read': { 'call': function(req) { return rpc_cached('imei', {}, null, 'imei', true); } },
		'imei_write': {
			'args': { 'value': '', 'confirm': '' },
			'call': function(req) {
				let value = s(get_arg(req, 'value', ''));
				let confirm = s(get_arg(req, 'confirm', ''));
				if (value == '')
					return { ok: false, error: '缺少 IMEI 值' };
				if (!match(value, /^[0-9]{15}$/))
					return { ok: false, error: 'IMEI 必须为 15 位数字' };
				/* 显式比较 '1'：ubus 参数一律为字符串，'0' 在 ucode 中是真值 */
				if (confirm != '1')
					return { ok: false, error: '缺少二次确认参数 confirm=1' };
				return call_and_clear('imei', { value: value, confirm: confirm }, TMO_WRITE, true);
			}
		},
		'imei_backup': { 'call': function(req) { return call_and_clear('imei/backup', {}, TMO_WRITE, true); } },

		'sim': {
			'args': { 'slot': '' },
			'call': function(req) {
				let slot = s(get_arg(req, 'slot', '0'));
				if (slot != '0' && slot != '1')
					return { ok: false, error: '卡槽只能是 0 或 1' };
				return call_and_clear('sim', { slot: slot }, TMO_WRITE, true);
			}
		},
		'cfun': {
			'args': { 'mode': '' },
			'call': function(req) {
				let mode = s(get_arg(req, 'mode', '1'));
				if (mode != '0' && mode != '1')
					return { ok: false, error: '模式只能是 0 或 1' };
				return call_and_clear('cfun', { mode: mode }, TMO_WRITE, true);
			}
		},
		'usbmode': {
			'args': { 'mode': '' },
			'call': function(req) {
				let mode = s(get_arg(req, 'mode', '40'));
				if (!match(mode, /^[0-9]+$/))
					return { ok: false, error: 'USB 模式必须为数字' };
				return call_and_clear('usbmode', { mode: mode }, TMO_WRITE, true);
			}
		},
		'reboot': { 'call': function(req) { return call_and_clear('reboot', {}, TMO_WRITE, true); } },

		/* SSH 转发巡检快照：daemon 内存只读，秒回不阻塞 rpcd */
		'sshfwd': { 'call': function(req) { return rpc_cached('sshfwd', {}, null, 'sshfwd', true); } },

		/* 模组 shell 双通道执行（ADB / SSH）：后端 15s 超时包裹，rpcd 代理给
		 * 30s 上限；adb 设备离线时后端快速失败，不会堵 ubus 通道 */
		'modexec': {
			'args': { 'channel': '', 'cmd': '' },
			'call': function(req) {
				let ch = s(get_arg(req, 'channel', ''));
				let cmd = s(get_arg(req, 'cmd', ''));
				if (ch != 'adb' && ch != 'ssh')
					return { ok: false, error: '通道只能是 adb 或 ssh' };
				if (cmd == '')
					return { ok: false, error: '缺少 cmd 参数' };
				return rpc_cached('modexec', { channel: ch, cmd: cmd }, 30, null, false);
			}
		},

		/* SSH 公钥引导（幂等）：经 ADB 把 router 公钥写入模组 dropbear */
		'sshbootstrap': { 'call': function(req) { return call_and_clear('sshfwd/bootstrap', {}, TMO_WRITE, false); } },

		'set': {
			'args': { 'key': '', 'value': '' },
			'call': function(req) {
				let key = s(get_arg(req, 'key', ''));
				let val = s(get_arg(req, 'value', ''));
				if (key == '')
					return { ok: false, error: '缺少 key' };
				if (!match(key, /^[a-z_][a-z0-9_]*$/))
					return { ok: false, error: '键名不合法' };
				/* 配置写完立刻清读缓存：改完配置的下一拍页面就能看到新值 */
				let r = call_and_clear('set', { key: key, value: val }, TMO_WRITE, false);
				/* 用户刚改了 AT 口：清掉无模组标记，让下一次状态查询立即按新口
				 * 由 daemon 重新判定，而不是等下一轮巡检（最长 30 s）。 */
				if (r.ok && key == 'at_port') {
					try { fs.unlink(NO_MODEM_FLAG); } catch (e) { /* 不存在即目标态 */ }
				}
				return r;
			}
		}
	},

	'luci.fm350.sms': {
		/* 聚合动作入口（移植自 MT5700 的短信中心页）。
		 * args 顺序与前端 rpc.declare 的 params 列表**严格一致**——LuCI 按
		 * 位置绑定实参，错位会让参数落到相邻字段。
		 * args 的**字面量类型**决定 rpcd 怎么校验入参（MT5700 实测教训）：
		 * indices/items 必须是数组、session_id/ttl_ms 数字、all 布尔——
		 * 声明成 '' 的话，类型不符的调用直接被 rpcd 拒回 result:[2]，
		 * 插件函数根本不会执行，前端表现为「全部动作拿不到数据」。
		 * 读写拆成两个方法：'sms_read' 只放行只读动作（ACL read 组授权），
		 * 'sms' 才允许 send/delete/set_smsc/storage(写)/store_drop。 */
		'sms': {
			'args': { 'action': '', 'destination': '', 'message': '', 'smsc': '',
				'mem': '', 'indices': [], 'session_id': 0, 'ttl_ms': 0,
				'dedup_key': '', 'enable': false, 'number': '', 'items': [],
				'all': false, '_rid': '' },
			'call': function(req) {
				return sms_dispatch(req, false);
			}
		},
		'sms_read': {
			'args': { 'action': '', 'destination': '', 'message': '', 'smsc': '',
				'mem': '', 'indices': [], 'session_id': 0, 'ttl_ms': 0,
				'dedup_key': '', 'enable': false, 'number': '', 'items': [],
				'all': false, '_rid': '' },
			'call': function(req) {
				return sms_dispatch(req, true);
			}
		},

		/* 旧细粒度接口（CLI 与旧页兼容） */
		'list': { 'call': function(req) { return rpc_cached('sms/list', {}, null, null, true); } },
		'send': {
			'args': { 'number': '', 'text': '' },
			'call': function(req) {
				let number = s(get_arg(req, 'number', ''));
				let text = get_arg(req, 'text', '');
				if (number == '')
					return { ok: false, error: '缺少收件人号码' };
				if (text == null || s(text) == '')
					return { ok: false, error: '缺少短信内容' };
				return call_and_clear('sms/send', { number: number, text: text }, TMO_WRITE, true);
			}
		},
		'delete': {
			'args': { 'index': '' },
			'call': function(req) {
				let index = s(get_arg(req, 'index', ''));
				if (!match(index, /^[0-9]+$/))
					return { ok: false, error: '序号必须为数字' };
				return call_and_clear('sms/delete', { index: int(index) }, TMO_WRITE, true);
			}
		},
		'storage': {
			'args': { 'mem': '' },
			'call': function(req) {
				let mem = s(get_arg(req, 'mem', ''));
				if (mem == '')
					return rpc_cached('sms/storage', {}, null, null, true);
				if (!match(mem, /^[A-Za-z]{2}$/))
					return { ok: false, error: '存储名不合法（ME / SM）' };
				return call_and_clear('sms/storage', { mem: mem }, TMO_WRITE, true);
			}
		}
	}
};
