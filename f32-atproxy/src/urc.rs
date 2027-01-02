//! `+GTEMBIND:` URC → `/dev/ttyGS1`（USB 串口），与 2.3.0 相同：O_WRONLY|O_NONBLOCK|O_NOCTTY，
//! 写失败即关闭句柄，下次发送时重开。

use crate::ffi::{O_NOCTTY, O_NONBLOCK, O_WRONLY};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;

pub const DEFAULT_URC_PATH: &str = "/dev/ttyGS1";

pub struct Urc {
    path: String,
    fd: Option<File>,
}

fn open_nonblock(path: &str) -> Option<File> {
    OpenOptions::new()
        .write(true)
        .custom_flags(O_WRONLY | O_NONBLOCK | O_NOCTTY)
        .open(path)
        .ok()
}

impl Urc {
    pub fn open(path: &str) -> Self {
        Urc {
            path: path.to_string(),
            fd: open_nonblock(path),
        }
    }

    /// 写一行 URC。失败时关闭句柄并返回错误，下次调用自动重开。
    pub fn emit(&mut self, line: &str) -> std::io::Result<()> {
        if self.fd.is_none() {
            self.fd = open_nonblock(&self.path);
        }
        let Some(f) = self.fd.as_mut() else {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("open {}", self.path),
            ));
        };
        match f.write_all(line.as_bytes()) {
            Ok(()) => Ok(()),
            Err(e) => {
                self.fd = None;
                Err(e)
            }
        }
    }
}

/// 与 2.3.0 相同的 URC 行：`+GTEMBIND: rc=<lib_rc>,cid=<cid>,bound=<0|1>,why=<reason>\r\n`
pub fn format(rc: i32, cid: u32, bound: bool, why: &str) -> String {
    format!(
        "+GTEMBIND: rc={},cid={},bound={},why={}\r\n",
        rc, cid, bound as i32, why
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_format() {
        assert_eq!(
            format(0, 1, true, "startup"),
            "+GTEMBIND: rc=0,cid=1,bound=1,why=startup\r\n"
        );
        assert_eq!(
            format(-5, 1, false, "retry"),
            "+GTEMBIND: rc=-5,cid=1,bound=0,why=retry\r\n"
        );
    }

    #[test]
    fn emit_to_dev_null_and_recover_from_missing() {
        let mut u = Urc::open("/dev/null");
        assert!(u.emit("+GTEMBIND: test\r\n").is_ok());
        let mut none = Urc::open("/nonexistent/ttyGS1");
        assert!(none.emit("x\r\n").is_err());
        assert!(none.fd.is_none());
    }
}
