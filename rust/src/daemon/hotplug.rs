//! USB / 串口热插拔监听（Linux netlink uevent，Tokio 主循环友好）。
//!
//! 参照 luci-app-mt5700 的 serialwatch 工作流程：不等 30 s 周期轮询才发
//! 现模组重插，内核一有 USB/tty uevent 就唤醒 daemon 提前执行下一轮巡检。
//! 这里采用阻塞线程监听 netlink + 500 ms 去抖合并，再通过 std mpsc 给
//! Tokio 主循环的 500 ms 休眠片提供 `try_recv` 唤醒点 —— 不把任何同步
//! socket 操作放进 reactor 线程。
//!
//! 兜底策略与 mt5700 一致：
//! - 监听失败（权限/内核不支持）不致命，daemon 仍按 `poll_interval` 轮询；
//! - uevent 可能丢失/合并，周期巡检照常保留；
//! - 非 Linux（本地开发构建）空实现，不阻塞测试与交叉构建。

use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::Arc;

/// 热插拔监听句柄：主循环每次休眠片调用 [`HotplugWatch::poll_wake`]。
pub struct HotplugWatch {
    rx: Option<Receiver<()>>,
}

impl HotplugWatch {
    /// 是否有新的一次（已去抖的）热插拔唤醒。
    ///
    /// 监听通道断开（启动失败或线程退出）后自动置空，之后恒返回 false，
    /// 不反复占用主循环。
    pub fn poll_wake(&mut self) -> bool {
        let Some(rx) = self.rx.as_ref() else {
            return false;
        };
        match rx.try_recv() {
            Ok(()) => true,
            Err(TryRecvError::Empty) => false,
            Err(TryRecvError::Disconnected) => {
                self.rx = None;
                false
            }
        }
    }
}

/// 一次 uevent 是否与 USB/串口设备相关。
///
/// 输入是内核 `NETLINK_KOBJECT_UEVENT` 原始包：首字段 `action@devpath`，
/// 其后是 NUL 分隔的 `KEY=VALUE`。只做字节级解析，不要求 UTF-8。
pub fn is_relevant_uevent(packet: &[u8]) -> bool {
    let mut subsystem = String::new();
    let mut devname = String::new();
    let mut devpath = String::new();
    let mut first = true;
    for raw in packet.split(|&b| b == 0) {
        if raw.is_empty() {
            continue;
        }
        let s = String::from_utf8_lossy(raw);
        if first {
            first = false;
            // "add@/devices/..."：@ 后是设备路径
            if let Some((_, p)) = s.split_once('@') {
                devpath.push_str(p);
            }
            continue;
        }
        if let Some(v) = s.strip_prefix("SUBSYSTEM=") {
            subsystem = v.to_string();
        } else if let Some(v) = s.strip_prefix("DEVNAME=") {
            devname = v.to_string();
        } else if let Some(v) = s.strip_prefix("DEVPATH=") {
            devpath = v.to_string();
        }
    }
    if matches!(
        subsystem.as_str(),
        "usb" | "tty" | "ttyUSB" | "usbmisc" | "usb-serial"
    ) {
        return true;
    }
    devname.starts_with("ttyUSB") || devpath.contains("ttyUSB")
}

#[cfg(target_os = "linux")]
mod linux {
    use super::{is_relevant_uevent, HotplugWatch};
    use std::os::raw::{c_int, c_void};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    struct Fd(c_int);
    impl Drop for Fd {
        fn drop(&mut self) {
            unsafe {
                libc::close(self.0);
            }
        }
    }

    pub fn spawn(stop: Arc<AtomicBool>) -> HotplugWatch {
        let (tx, rx) = mpsc::channel::<()>();
        let started = std::thread::Builder::new()
            .name("fm350-uevent".into())
            .spawn(move || run_loop(stop, tx));
        if let Err(e) = started {
            crate::warnf!(format_args!(
                "启动 USB/串口热插拔监听线程失败（{}），继续使用周期轮询",
                e
            ));
            return HotplugWatch { rx: None };
        }
        HotplugWatch { rx: Some(rx) }
    }

    fn run_loop(stop: Arc<AtomicBool>, tx: mpsc::Sender<()>) {
        let fd = unsafe {
            libc::socket(
                libc::AF_NETLINK,
                libc::SOCK_RAW | libc::SOCK_CLOEXEC,
                libc::NETLINK_KOBJECT_UEVENT,
            )
        };
        if fd < 0 {
            crate::warnf!(format_args!(
                "创建 uevent netlink socket 失败（{}），继续使用周期轮询",
                std::io::Error::last_os_error()
            ));
            return;
        }
        let fd = Fd(fd);
        let mut addr: libc::sockaddr_nl = unsafe { std::mem::zeroed() };
        addr.nl_family = libc::AF_NETLINK as u16;
        addr.nl_pid = 0;
        addr.nl_groups = 1; // kernel uevent 组
        let rc = unsafe {
            libc::bind(
                fd.0,
                &addr as *const _ as *const libc::sockaddr,
                std::mem::size_of::<libc::sockaddr_nl>() as u32,
            )
        };
        if rc != 0 {
            crate::warnf!(format_args!(
                "绑定 uevent netlink 失败（{}），继续使用周期轮询",
                std::io::Error::last_os_error()
            ));
            return;
        }
        // 500 ms 接收超时：既能及时检查 stop 标志，也能处理去抖窗口。
        let tv = libc::timeval {
            tv_sec: 0,
            tv_usec: 500_000,
        };
        unsafe {
            libc::setsockopt(
                fd.0,
                libc::SOL_SOCKET,
                libc::SO_RCVTIMEO,
                &tv as *const _ as *const c_void,
                std::mem::size_of::<libc::timeval>() as u32,
            );
        }

        const DEBOUNCE: Duration = Duration::from_millis(500);
        let mut buf = [0u8; 4096];
        let mut pending = false;
        let mut last_event = Instant::now();
        loop {
            if stop.load(Ordering::Relaxed) {
                return;
            }
            let n = unsafe { libc::recv(fd.0, buf.as_mut_ptr() as *mut c_void, buf.len(), 0) };
            if n > 0 && is_relevant_uevent(&buf[..n as usize]) {
                pending = true;
                last_event = Instant::now();
            }
            if pending && last_event.elapsed() >= DEBOUNCE {
                pending = false;
                if tx.send(()).is_err() {
                    return; // 主循环已退出
                }
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod other {
    use super::HotplugWatch;
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    pub fn spawn(_stop: Arc<AtomicBool>) -> HotplugWatch {
        HotplugWatch { rx: None }
    }
}

#[cfg(target_os = "linux")]
pub fn spawn(stop: Arc<AtomicBool>) -> HotplugWatch {
    linux::spawn(stop)
}

#[cfg(not(target_os = "linux"))]
pub fn spawn(stop: Arc<AtomicBool>) -> HotplugWatch {
    other::spawn(stop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn packet(action: &str, devpath: &str, subsystem: &str, devname: &str) -> Vec<u8> {
        let mut v = format!("{}@{}", action, devpath).into_bytes();
        for kv in [
            format!("ACTION={}", action),
            format!("DEVPATH={}", devpath),
            format!("SUBSYSTEM={}", subsystem),
            format!("DEVNAME={}", devname),
        ] {
            v.push(0);
            v.extend_from_slice(kv.as_bytes());
        }
        v.push(0);
        v
    }

    #[test]
    fn relevant_usb_and_tty_events_detected() {
        assert!(is_relevant_uevent(&packet(
            "add",
            "/devices/pci0000:00/usb1/1-1",
            "usb",
            "bus/usb/001/002"
        )));
        assert!(is_relevant_uevent(&packet(
            "add",
            "/devices/pci0000:00/usb1/1-1/1-1:1.0/tty/ttyUSB2",
            "tty",
            "ttyUSB2"
        )));
        // 设备只带 ttyUSB 名称也能命中
        assert!(is_relevant_uevent(&packet(
            "remove",
            "/devices/virtual/tty/ttyUSB3",
            "",
            "ttyUSB3"
        )));
    }

    #[test]
    fn unrelated_network_events_are_ignored() {
        assert!(!is_relevant_uevent(&packet(
            "add",
            "/devices/virtual/net/br-lan",
            "net",
            "br-lan"
        )));
        assert!(!is_relevant_uevent(&packet(
            "add",
            "/devices/virtual/block/sda",
            "block",
            "sda"
        )));
        assert!(!is_relevant_uevent(&[0u8; 0]));
    }

    #[test]
    fn watch_without_monitor_never_wakes() {
        let mut w = HotplugWatch { rx: None };
        assert!(!w.poll_wake());
    }

    #[test]
    fn watch_delivers_and_survives_channel_close() {
        let (tx, rx) = mpsc::channel();
        let mut w = HotplugWatch { rx: Some(rx) };
        assert!(!w.poll_wake());
        tx.send(()).unwrap();
        assert!(w.poll_wake());
        drop(tx);
        assert!(!w.poll_wake()); // 断开后置空，不反复报错
        assert!(!w.poll_wake());
    }
}
