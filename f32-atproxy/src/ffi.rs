//! 最小 FFI 声明（musl libc），不依赖 `libc` crate。只在 unix 目标编译。
//!
//! 目标固件（OpenWrt 19.07 AP 域）自带 musl 1.1.24 的 `libc.so`，二进制动态链接它；
//! MIPC 三个符号在 `mipc.rs` 里声明。
#![allow(non_camel_case_types, dead_code)]

use std::os::raw::{c_char, c_int, c_long};

/// `mipc_sys_at_struct`：`[0..4)` 为 `at_ret`，其后为 `at_res` 文本。2.3.0 按 0x800 使用；
/// 这里多留余量——库只写自己的结构体大小，多出来的空间无害，少给会被写穿。
pub const MIPC_AT_SIZE: usize = 0x1000;

#[repr(C)]
pub struct MipcSysAtStruct {
    pub at_ret: c_int,
    pub at_res: [u8; MIPC_AT_SIZE - 4],
}

impl MipcSysAtStruct {
    pub fn zeroed() -> Self {
        MipcSysAtStruct {
            at_ret: 0,
            at_res: [0; MIPC_AT_SIZE - 4],
        }
    }
}

pub const LOG_ERR: c_int = 3;
pub const LOG_WARNING: c_int = 4;
pub const LOG_INFO: c_int = 6;
/// 2.3.0：`openlog("atproxy", 9, 0x18)` = LOG_NDELAY|LOG_PID, LOG_DAEMON
pub const LOG_NDELAY: c_int = 0x8;
pub const LOG_PID: c_int = 0x1;
pub const LOG_DAEMON: c_int = 0x18;

pub const SIGINT: c_int = 2;
pub const SIGPIPE: c_int = 13;
pub const SIGTERM: c_int = 15;
pub const SIG_IGN: usize = 1;

pub const CLOCK_MONOTONIC: c_int = 1;

/// Linux（aarch64 通用数值）open 标志，2.3.0 用 `open(path, 0x901)` 打开 URC 口。
pub const O_WRONLY: i32 = 0o1;
pub const O_NOCTTY: i32 = 0o400;
pub const O_NONBLOCK: i32 = 0o4000;

#[repr(C)]
pub struct Timespec {
    pub tv_sec: c_long,
    pub tv_nsec: c_long,
}

extern "C" {
    pub fn openlog(ident: *const c_char, option: c_int, facility: c_int);
    pub fn syslog(priority: c_int, format: *const c_char, ...);
    pub fn closelog();
    pub fn signal(signum: c_int, handler: usize) -> usize;
    pub fn clock_gettime(clk_id: c_int, tp: *mut Timespec) -> c_int;
}
