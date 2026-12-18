//! 独立权威时间源（NTP v4 客户端）：NTP 优先，失败回退本机设备时钟。
//!
//! ## 为什么需要它
//!
//! 路由器通常没有 RTC 或断电后时钟漂移很大，而短信发件归档、事件时间戳、
//! 任务状态等业务展示都需要可信的墙上时间。本模块与 HTTP / AT / 巡检完全
//! 解耦：由 daemon 启动一个后台 task，周期性向配置的 NTP 服务器发起一次
//! 48 字节 UDP 报文（RFC 5905 客户端模式），用 T1/T2/T3/T4 计算时钟偏差
//! 并维护全局偏移量。业务侧只调用 [`now_ms`] / [`now_ts`] / [`now_local_string`]。
//!
//! ## 口径约定
//!
//! * **墙上时间**（事件时间、任务时间、发件时间、SSH 转发更新时间、NTP 状态）
//!   一律走本模块；禁止再直接裸调 `SystemTime::now()`。未同步时如实回退设备
//!   时钟并标 `synced=false` / `source="device"`，不伪装成已校准。
//! * **间隔 / 超时 / 看门狗 / 缓存 TTL** 使用 `Instant` 或 `tokio::time::Instant`
//!   （单调时钟），不得走本模块 —— NTP 校时会跳变，拿墙上时间算耗时会误判。
//! * NTP 失败**不清空**上一次成功的偏移量：设备时钟仍然错，保留上次校准值
//!   通常远好于直接退回原始错误时间；状态里用 `stale` 提示超过两个周期。
//!
//! ## 报文安全与健壮性
//!
//! * 校验响应 minimum 48 字节、mode=4、版本 3/4、LI≠3、stratum 1..=15；
//! * originate timestamp 必须逐字节回显请求的 transmit timestamp，防伪造/串包；
//! * stratum=0（KoD）直接报错并带 kiss code；零时间戳、负往返时延、超大偏差
//!   一律拒收；
//! * 多服务器按配置顺序尝试，第一个合法响应生效；dns 解析与收发都有超时，
//!   全部失败只记录 `lastError`，不影响现有偏移量与主业务。

use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tokio::net::UdpSocket;
use tokio::sync::watch;

use crate::config::Config;

/// 从 1970-01-01 到 1900-01-01 的秒数（NTP 纪元起点）。
const NTP_UNIX_OFFSET: f64 = 2_208_988_800.0;
/// NTP 服务器默认端口。
const NTP_PORT: u16 = 123;
/// 单次 NTP 查询（DNS + 收发）的单地址超时。
const QUERY_TIMEOUT: Duration = Duration::from_secs(4);
/// 默认 NTP 服务器列表（逗号分隔，按顺序尝试）。
pub const DEFAULT_SERVERS: &str = "ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com";
/// 同步周期允许范围（秒）。
pub const MIN_SYNC_INTERVAL: u64 = 60;
pub const MAX_SYNC_INTERVAL: u64 = 86_400;
/// 配置校验允许的最大服务器数。
const MAX_SERVERS: usize = 8;
/// 合理偏差上限：设备时钟从 1970 起算到当前约 56 年，放宽到 100 年。
const MAX_OFFSET_SECS: f64 = 100.0 * 365.0 * 86_400.0;

/// 一次成功 NTP 交换得到的样本。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    /// 服务器时间 − 设备时间（毫秒，可正可负）。
    pub offset_ms: f64,
    /// 往返时延（毫秒，已钳到 >= 0）。
    pub rtt_ms: f64,
    /// 服务器层级（1..=15）。
    pub stratum: u8,
}

#[derive(Debug, Clone)]
struct TimeState {
    /// 最近一次成功同步的偏移（毫秒）。
    offset_ms: f64,
    /// 是否曾经成功同步过。
    synced: bool,
    server: String,
    stratum: u8,
    rtt_ms: f64,
    /// 最近一次成功同步的权威时间（毫秒，校准后）。
    last_sync_at_ms: u64,
    /// 最近一次尝试的权威时间（毫秒）。
    last_attempt_at_ms: u64,
    /// 最近一次失败原因；成功后清空。
    last_error: String,
    /// 是否正在执行一轮同步（供前端/API 区分「进行中」与「已有结论」）。
    in_progress: bool,
}

impl Default for TimeState {
    fn default() -> Self {
        Self {
            offset_ms: 0.0,
            synced: false,
            server: String::new(),
            stratum: 0,
            rtt_ms: 0.0,
            last_sync_at_ms: 0,
            last_attempt_at_ms: 0,
            last_error: String::new(),
            in_progress: false,
        }
    }
}

static STATE: Mutex<Option<TimeState>> = Mutex::new(None);
static FORCE_SYNC: AtomicBool = AtomicBool::new(false);

fn with_state<R>(f: impl FnOnce(&mut TimeState) -> R) -> R {
    let mut guard = STATE.lock().unwrap_or_else(|p| p.into_inner());
    let st = guard.get_or_insert_with(TimeState::default);
    f(st)
}

fn snapshot_state() -> TimeState {
    with_state(|s| s.clone())
}

/// 原始设备时钟（毫秒）；本模块之外不应再直接调用。
fn device_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 把设备时间按状态里的偏移量换算为权威时间。
fn calibrate_ms(device_ms: u64, st: &TimeState) -> u64 {
    if !st.synced {
        return device_ms;
    }
    let v = device_ms as f64 + st.offset_ms;
    if v.is_finite() && v > 0.0 {
        v.round() as u64
    } else {
        device_ms
    }
}

/// 当前权威墙上时间（Unix 毫秒）。未同步时回退设备时钟。
pub fn now_ms() -> u64 {
    let device = device_now_ms();
    let st = snapshot_state();
    calibrate_ms(device, &st)
}

/// 当前权威墙上时间（Unix 秒）。
pub fn now_ts() -> u64 {
    now_ms() / 1000
}

/// 是否已成功同步过 NTP。
pub fn is_synced() -> bool {
    snapshot_state().synced
}

/// 当前权威本地时间，格式 `YYYY-MM-DD HH:MM:SS`（失败返回空串）。
#[cfg(unix)]
#[allow(deprecated)] // libc::time_t 在 musl 目标上的弃用提示只涉及未来别名迁移，
                     // 这里显式按平台真实 time_t 宽度传参，兼容 32/64 位用户态
pub fn now_local_string() -> String {
    let t = now_ts() as libc::time_t;
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        if libc::localtime_r(&t, &mut tm).is_null() {
            return String::new();
        }
        format!(
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
            tm.tm_year + 1900,
            tm.tm_mon + 1,
            tm.tm_mday,
            tm.tm_hour,
            tm.tm_min,
            tm.tm_sec
        )
    }
}

#[cfg(not(unix))]
pub fn now_local_string() -> String {
    String::new()
}

/// 触发一次尽快同步（供 API 手动同步使用；后台任务在 1 秒内响应）。
pub fn request_sync() {
    FORCE_SYNC.store(true, Ordering::SeqCst);
}

/// 当前时间源状态（供 `/api/time` 与前端展示）。
pub fn status(cfg: &Config) -> Value {
    let st = snapshot_state();
    let now = calibrate_ms(device_now_ms(), &st);
    let interval_ms = cfg
        .ntp_sync_interval
        .clamp(MIN_SYNC_INTERVAL, MAX_SYNC_INTERVAL)
        * 1000;
    let stale = st.synced && now.saturating_sub(st.last_sync_at_ms) > interval_ms.saturating_mul(2);
    json!({
        "nowMs": now,
        "nowTs": now / 1000,
        "synced": st.synced,
        "source": if st.synced { "ntp" } else { "device" },
        "server": st.server,
        "offsetMs": st.offset_ms,
        "stratum": st.stratum,
        "rttMs": st.rtt_ms,
        "lastSyncAtMs": st.last_sync_at_ms,
        "lastAttemptAtMs": st.last_attempt_at_ms,
        "lastError": st.last_error,
        "syncing": st.in_progress,
        "stale": stale,
        "enabled": cfg.ntp_enable,
        "servers": parse_servers(&cfg.ntp_servers),
    })
}

// ---------------------------------------------------------------- 服务器配置

/// 解析逗号分隔的服务器列表（去空白、去空项）。
pub fn parse_servers(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn is_valid_host(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    if host.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            && !label.starts_with('-')
            && !label.ends_with('-')
    })
}

/// 拆分 `host[:port]`；IPv6 必须写 `[addr]:port` 或直接裸地址（用默认端口）。
fn split_server(raw: &str) -> Result<(String, u16), String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("服务器地址为空".into());
    }
    let (host, port) = if let Some(rest) = s.strip_prefix('[') {
        let Some((h, tail)) = rest.split_once(']') else {
            return Err(format!("IPv6 地址缺少 ']': {}", s));
        };
        let port = if tail.is_empty() {
            NTP_PORT
        } else if let Some(p) = tail.strip_prefix(':') {
            p.parse::<u16>()
                .ok()
                .filter(|n| *n > 0)
                .ok_or_else(|| format!("端口非法: {}", s))?
        } else {
            return Err(format!("服务器地址格式非法: {}", s));
        };
        (h.to_string(), port)
    } else if s.parse::<std::net::Ipv6Addr>().is_ok() {
        (s.to_string(), NTP_PORT)
    } else if let Some((h, p)) = s.rsplit_once(':') {
        let port = p
            .parse::<u16>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| format!("端口非法: {}", s))?;
        (h.to_string(), port)
    } else {
        (s.to_string(), NTP_PORT)
    };
    if !is_valid_host(&host) {
        return Err(format!("服务器地址非法: {}", raw.trim()));
    }
    Ok((host, port))
}

/// 校验配置里的服务器列表（写入配置前调用）。
pub fn validate_servers(raw: &str) -> Result<(), String> {
    let list = parse_servers(raw);
    if list.is_empty() {
        return Err("NTP 服务器列表不能为空".into());
    }
    if list.len() > MAX_SERVERS {
        return Err(format!("NTP 服务器最多 {} 个", MAX_SERVERS));
    }
    for s in &list {
        split_server(s)?;
    }
    Ok(())
}

// ---------------------------------------------------------------- NTP 报文

fn unix_to_ntp(unix_secs: f64) -> f64 {
    unix_secs + NTP_UNIX_OFFSET
}

fn device_now_ntp() -> f64 {
    unix_to_ntp(device_now_ms() as f64 / 1000.0)
}

fn write_ntp_ts(dst: &mut [u8], t: f64) {
    let secs = t.floor();
    let frac = ((t - secs).clamp(0.0, 0.999_999_999) * 4_294_967_296.0) as u32;
    dst[..4].copy_from_slice(&(secs as u32).to_be_bytes());
    dst[4..8].copy_from_slice(&frac.to_be_bytes());
}

fn read_ntp_ts(src: &[u8]) -> Option<f64> {
    if src.len() < 8 {
        return None;
    }
    let secs = u32::from_be_bytes([src[0], src[1], src[2], src[3]]);
    let frac = u32::from_be_bytes([src[4], src[5], src[6], src[7]]);
    if secs == 0 && frac == 0 {
        return None;
    }
    // 返回值保持 NTP 纪元（1900 起算），与 encode_request / device_now_ntp 一致；
    // 偏差计算只做差值，纪元偏移会自然抵消。
    Some(secs as f64 + frac as f64 / 4_294_967_296.0)
}

/// 构造 NTP v4 客户端请求（48 字节，LI=0 VN=4 Mode=3，transmit=T1）。
fn encode_request(t1_ntp: f64) -> [u8; 48] {
    let mut pkt = [0u8; 48];
    pkt[0] = 0x23;
    write_ntp_ts(&mut pkt[40..48], t1_ntp);
    pkt
}

/// 解析服务器响应并按 T1/T2/T3/T4 计算偏差与时延。
fn parse_response(req: &[u8; 48], resp: &[u8], t4_ntp: f64) -> Result<Sample, String> {
    if resp.len() < 48 {
        return Err(format!("NTP 响应过短（{} 字节）", resp.len()));
    }
    let li = resp[0] >> 6;
    let vn = (resp[0] >> 3) & 0x07;
    let mode = resp[0] & 0x07;
    if !(3..=4).contains(&vn) {
        return Err(format!("不支持的 NTP 版本: {}", vn));
    }
    if mode != 4 {
        return Err(format!("非 NTP 服务器响应（mode={}）", mode));
    }
    if li == 3 {
        return Err("NTP 服务器未同步（LI=3）".into());
    }
    let stratum = resp[1];
    if stratum == 0 {
        let kiss = String::from_utf8_lossy(&resp[12..16]).trim().to_string();
        return Err(if kiss.is_empty() {
            "NTP 服务器拒绝服务（stratum=0）".into()
        } else {
            format!("NTP 服务器拒绝服务（KoD: {}）", kiss)
        });
    }
    if stratum > 15 {
        return Err(format!("NTP 服务器层级非法: {}", stratum));
    }
    // originate timestamp 必须回显请求的 transmit timestamp。
    if resp[24..32] != req[40..48] {
        return Err("NTP 响应 originate 字段与请求不匹配".into());
    }
    let t1 = read_ntp_ts(&req[40..48]).ok_or_else(|| "请求时间戳无效".to_string())?;
    let t2 = read_ntp_ts(&resp[32..40]).ok_or_else(|| "服务器接收时间戳无效".to_string())?;
    let t3 = read_ntp_ts(&resp[40..48]).ok_or_else(|| "服务器发送时间戳无效".to_string())?;
    if !t4_ntp.is_finite() {
        return Err("本机接收时间戳无效".into());
    }
    let delay = (t4_ntp - t1) - (t3 - t2);
    if delay < -1.0 || !delay.is_finite() {
        return Err(format!("NTP 往返时延异常: {:.3}s", delay));
    }
    let offset = ((t2 - t1) + (t3 - t4_ntp)) / 2.0;
    if !offset.is_finite() || offset.abs() > MAX_OFFSET_SECS {
        return Err(format!("NTP 时间偏差异常: {:.3}s", offset));
    }
    Ok(Sample {
        offset_ms: offset * 1000.0,
        rtt_ms: delay.max(0.0) * 1000.0,
        stratum,
    })
}

async fn query_addr(addr: SocketAddr, timeout: Duration) -> Result<Sample, String> {
    let bind = if addr.is_ipv4() {
        "0.0.0.0:0"
    } else {
        "[::]:0"
    };
    let sock = UdpSocket::bind(bind)
        .await
        .map_err(|e| format!("创建 UDP 套接字失败: {}", e))?;
    sock.connect(addr)
        .await
        .map_err(|e| format!("连接 NTP 服务器失败: {}", e))?;
    let req = encode_request(device_now_ntp());
    sock.send(&req)
        .await
        .map_err(|e| format!("发送 NTP 请求失败: {}", e))?;
    let mut buf = [0u8; 68];
    let n = tokio::time::timeout(timeout, sock.recv(&mut buf))
        .await
        .map_err(|_| format!("NTP 响应超时（{} ms）", timeout.as_millis()))?
        .map_err(|e| format!("接收 NTP 响应失败: {}", e))?;
    let t4 = device_now_ntp();
    parse_response(&req, &buf[..n], t4)
}

/// 向单个服务器发起一次 NTP 查询（测试可直接调用；不修改全局状态）。
pub async fn query_server(server: &str, timeout: Duration) -> Result<Sample, String> {
    let (host, port) = split_server(server)?;
    let addrs: Vec<SocketAddr> =
        tokio::time::timeout(timeout, tokio::net::lookup_host((host.as_str(), port)))
            .await
            .map_err(|_| format!("解析 {} 超时", host))?
            .map_err(|e| format!("解析 {} 失败: {}", host, e))?
            .collect();
    if addrs.is_empty() {
        return Err(format!("解析 {} 无可用地址", host));
    }
    let mut last_err = String::new();
    for addr in addrs {
        match tokio::time::timeout(timeout, query_addr(addr, timeout)).await {
            Ok(Ok(sample)) => return Ok(sample),
            Ok(Err(e)) => last_err = e,
            Err(_) => last_err = format!("NTP 查询超时（{} ms）", timeout.as_millis()),
        }
    }
    Err(last_err)
}

fn apply_sample(server: &str, sample: Sample) {
    let device = device_now_ms();
    with_state(|st| {
        st.offset_ms = sample.offset_ms;
        st.synced = true;
        st.server = server.to_string();
        st.stratum = sample.stratum;
        st.rtt_ms = sample.rtt_ms;
        st.last_error.clear();
        st.in_progress = false;
        st.last_sync_at_ms = calibrate_ms(device, st);
    });
}

fn mark_attempt() {
    let now = now_ms();
    with_state(|st| {
        st.last_attempt_at_ms = now;
        st.in_progress = true;
    });
}

fn mark_error(err: String) {
    with_state(|st| {
        st.last_error = err;
        st.in_progress = false;
    });
}

/// 按顺序尝试服务器，第一个合法响应生效并更新全局状态。
pub async fn sync_from_servers(servers: &[String], timeout: Duration) -> Result<Sample, String> {
    mark_attempt();
    let mut errs = Vec::new();
    for server in servers {
        match query_server(server, timeout).await {
            Ok(sample) => {
                apply_sample(server, sample);
                return Ok(sample);
            }
            Err(e) => errs.push(format!("{}: {}", server, e)),
        }
    }
    let msg = if errs.is_empty() {
        "未配置 NTP 服务器".to_string()
    } else {
        errs.join("；")
    };
    mark_error(msg.clone());
    Err(msg)
}

/// 可被关闭信号或手动同步打断的睡眠（1 秒粒度，无 `select!` 宏依赖）。
async fn wait_or_force(secs: u64, shutdown: &watch::Receiver<bool>) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    loop {
        if *shutdown.borrow() {
            return false;
        }
        if FORCE_SYNC.swap(false, Ordering::SeqCst) {
            return true;
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return false;
        }
        let remain = deadline.saturating_duration_since(now);
        tokio::time::sleep(remain.min(Duration::from_secs(1))).await;
    }
}

/// 后台时间同步循环：启动立即尝试一次，之后按 `ntp_sync_interval` 周期执行。
///
/// 生命周期：由 daemon 在主循环启动时 `tokio::spawn`，通过 `shutdown`
/// watch 在 1 秒内感知退出信号并结束；失败只写状态不清空旧偏移量。
pub async fn run_sync_loop(shutdown: watch::Receiver<bool>) {
    loop {
        if *shutdown.borrow() {
            break;
        }
        FORCE_SYNC.store(false, Ordering::SeqCst);
        let cfg = tokio::task::spawn_blocking(crate::config::load)
            .await
            .unwrap_or_default();
        let mut wait_secs = 30;
        if cfg.ntp_enable {
            let servers = parse_servers(&cfg.ntp_servers);
            if servers.is_empty() {
                mark_attempt();
                mark_error("NTP 服务器列表为空".into());
            } else {
                let _ = sync_from_servers(&servers, QUERY_TIMEOUT).await;
            }
            wait_secs = cfg
                .ntp_sync_interval
                .clamp(MIN_SYNC_INTERVAL, MAX_SYNC_INTERVAL);
        }
        // 等待期间若收到手动同步请求则立即开始下一轮。
        if wait_or_force(wait_secs, &shutdown).await {
            continue;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn block<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(f)
    }

    fn synthetic_response(req: &[u8; 48], t2: f64, t3: f64, stratum: u8) -> [u8; 48] {
        let mut r = [0u8; 48];
        r[0] = 0x24; // LI=0 VN=4 Mode=4
        r[1] = stratum;
        r[24..32].copy_from_slice(&req[40..48]);
        write_ntp_ts(&mut r[32..40], t2);
        write_ntp_ts(&mut r[40..48], t3);
        r
    }

    #[test]
    fn timestamp_round_trip() {
        let t = unix_to_ntp(1_700_000_000.125);
        let mut buf = [0u8; 8];
        write_ntp_ts(&mut buf, t);
        let back = read_ntp_ts(&buf).unwrap();
        assert!((back - t).abs() < 1e-5, "back={back} t={t}");
        assert!(read_ntp_ts(&[0u8; 8]).is_none());
    }

    #[test]
    fn response_computes_offset_and_rtt() {
        // 设备时间 100s（unix），服务器比设备快 5s；往返 20ms，服务端处理 2ms。
        let t1 = unix_to_ntp(100.0);
        let req = encode_request(t1);
        let t2 = t1 + 5.010;
        let t3 = t2 + 0.002;
        let t4 = t1 + 0.022;
        let resp = synthetic_response(&req, t2, t3, 2);
        let sample = parse_response(&req, &resp, t4).unwrap();
        assert!(
            (sample.offset_ms - 5000.0).abs() < 0.01,
            "offset={}",
            sample.offset_ms
        );
        assert!((sample.rtt_ms - 20.0).abs() < 0.01, "rtt={}", sample.rtt_ms);
        assert_eq!(sample.stratum, 2);
    }

    #[test]
    fn response_rejects_bad_packets() {
        let t1 = unix_to_ntp(100.0);
        let req = encode_request(t1);
        let good = synthetic_response(&req, t1 + 1.0, t1 + 1.001, 2);

        assert!(parse_response(&req, &good[..47], t1 + 0.002).is_err());

        let mut bad = good;
        bad[0] = 0x23; // mode=3（客户端），不是服务器响应
        assert!(parse_response(&req, &bad, t1 + 0.002).is_err());

        let mut bad = good;
        bad[0] = 0xE4; // LI=3
        assert!(parse_response(&req, &bad, t1 + 0.002).is_err());

        let mut bad = good;
        bad[1] = 0;
        bad[12..16].copy_from_slice(b"RATE");
        let err = parse_response(&req, &bad, t1 + 0.002).unwrap_err();
        assert!(err.contains("RATE"), "err={err}");

        let mut bad = good;
        bad[1] = 16;
        assert!(parse_response(&req, &bad, t1 + 0.002).is_err());

        let mut bad = good;
        bad[24] ^= 0xFF; // originate 不回显
        assert!(parse_response(&req, &bad, t1 + 0.002).is_err());

        let mut bad = good;
        bad[32..40].fill(0);
        assert!(parse_response(&req, &bad, t1 + 0.002).is_err());
    }

    #[test]
    fn calibrate_uses_offset_only_when_synced() {
        let unsynced = TimeState::default();
        assert_eq!(calibrate_ms(1_000, &unsynced), 1_000);

        let synced = TimeState {
            offset_ms: -250.4,
            synced: true,
            ..Default::default()
        };
        assert_eq!(calibrate_ms(1_000, &synced), 750);

        let mut recovered = synced.clone();
        recovered.offset_ms = -500_000.0; // 结果 <= 0 时回退设备时钟，不产生溢出
        assert_eq!(calibrate_ms(1_000, &recovered), 1_000);
    }

    #[test]
    fn server_list_validation() {
        assert_eq!(parse_servers(" a.com , b.com ,, "), vec!["a.com", "b.com"]);
        assert!(validate_servers(DEFAULT_SERVERS).is_ok());
        assert!(validate_servers("ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com").is_ok());
        assert!(validate_servers("192.0.2.1:123").is_ok());
        assert!(validate_servers("[2001:db8::1]:123").is_ok());
        assert!(validate_servers("").is_err());
        assert!(validate_servers("bad host").is_err());
        assert!(validate_servers("host:0").is_err());
        assert!(validate_servers("host:99999").is_err());
        assert!(validate_servers("-bad.example").is_err());
        let too_many = (0..9)
            .map(|i| format!("n{}.example", i))
            .collect::<Vec<_>>()
            .join(",");
        assert!(validate_servers(&too_many).is_err());
        assert_eq!(
            split_server("ntp.aliyun.com").unwrap(),
            ("ntp.aliyun.com".into(), 123)
        );
        assert_eq!(
            split_server("127.0.0.1:12345").unwrap(),
            ("127.0.0.1".into(), 12345)
        );
    }

    #[test]
    fn query_local_udp_server() {
        block(async {
            let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
            let addr = server.local_addr().unwrap();
            let fake = tokio::spawn(async move {
                let mut req = [0u8; 48];
                let (n, peer) = server.recv_from(&mut req).await.unwrap();
                assert_eq!(n, 48);
                let t1 = read_ntp_ts(&req[40..48]).unwrap();
                let t2 = t1 + 5.010;
                let t3 = t2 + 0.002;
                let resp = synthetic_response(&req, t2, t3, 2);
                server.send_to(&resp, peer).await.unwrap();
            });

            let started = Instant::now();
            let sample = query_server(
                &format!("127.0.0.1:{}", addr.port()),
                Duration::from_secs(2),
            )
            .await
            .unwrap();
            fake.await.unwrap();
            assert!(started.elapsed() < Duration::from_secs(2));
            assert!(
                (sample.offset_ms - 5000.0).abs() < 50.0,
                "offset={}",
                sample.offset_ms
            );
            assert!(sample.rtt_ms >= 0.0);
            assert_eq!(sample.stratum, 2);
        });
    }
}
