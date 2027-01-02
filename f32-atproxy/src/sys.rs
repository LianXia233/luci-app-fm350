//! syslog、信号、时钟、可中断睡眠——unix 专用。
//!
//! 2.3.0 的三个信号处置保持不变：SIGTERM/SIGINT 置停止标志，SIGPIPE 忽略（URC 口写入可能 EPIPE）。
//! 周期判断改用 CLOCK_MONOTONIC；墙钟只用于状态文件里的 `last_ts`。

use crate::ffi::{self, Timespec, LOG_DAEMON, LOG_ERR, LOG_INFO, LOG_NDELAY, LOG_PID, LOG_WARNING};
use std::ffi::CString;
use std::os::raw::c_int;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

static STOP: AtomicBool = AtomicBool::new(false);

extern "C" fn on_signal(_sig: c_int) {
    STOP.store(true, Ordering::SeqCst);
}

pub fn log_open() {
    unsafe {
        ffi::openlog(c"atproxy".as_ptr(), LOG_NDELAY | LOG_PID, LOG_DAEMON);
    }
}

pub fn log_close() {
    unsafe {
        ffi::closelog();
    }
}

fn log(pri: c_int, msg: &str) {
    // 消息经 %s 透传，格式串固定，不受日志内容里的 % 影响。
    if let Ok(msg_c) = CString::new(msg) {
        unsafe {
            ffi::syslog(pri, c"%s".as_ptr(), msg_c.as_ptr());
        }
    }
}

pub fn log_info(msg: &str) {
    log(LOG_INFO, msg);
}

pub fn log_warn(msg: &str) {
    log(LOG_WARNING, msg);
}

pub fn log_err(msg: &str) {
    log(LOG_ERR, msg);
}

pub fn install_signal_handlers() {
    // 先转成函数指针类型再转整数，避免“函数项直接转整数”的 lint
    type Handler = extern "C" fn(c_int);
    let h: Handler = on_signal;
    unsafe {
        ffi::signal(ffi::SIGTERM, h as usize);
        ffi::signal(ffi::SIGINT, h as usize);
        ffi::signal(ffi::SIGPIPE, ffi::SIG_IGN);
    }
}

pub fn stop_requested() -> bool {
    STOP.load(Ordering::SeqCst)
}

static FALLBACK_T0: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

/// 单调时钟秒数（1s 分辨率，与 2.3.0 的周期粒度相当）。
pub fn monotonic_secs() -> u64 {
    let mut ts = Timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    let rc = unsafe { ffi::clock_gettime(ffi::CLOCK_MONOTONIC, &mut ts) };
    if rc == 0 && ts.tv_sec >= 0 {
        ts.tv_sec as u64
    } else {
        let t0 = FALLBACK_T0.get_or_init(Instant::now);
        t0.elapsed().as_secs()
    }
}

/// 墙钟秒数，只用于展示（`last_ts`）。
pub fn wall_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 睡到单调时钟到达 `until`，每 500ms 检查一次停止标志；返回 false 表示收到停止请求。
pub fn sleep_interruptible(until: u64) -> bool {
    loop {
        if stop_requested() {
            return false;
        }
        if monotonic_secs() >= until {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn monotonic_is_monotonic() {
        let a = super::monotonic_secs();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let b = super::monotonic_secs();
        assert!(b > a, "a={} b={}", a, b);
    }

    #[test]
    fn sleep_interruptible_returns_at_deadline() {
        let t = super::monotonic_secs() + 2;
        assert!(super::sleep_interruptible(t));
        assert!(super::monotonic_secs() >= t);
    }
}
