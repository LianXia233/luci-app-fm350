//! MIPC 会话：与 2.3.0 相同的链接期依赖——`libmipc_api.so`（`mipc_sys_at_sync`）与
//! `libmipc_msg.so`（`mipc_init` / `mipc_deinit`）。
//!
//! 为什么不走 dlopen：静态 musl 的 `dlopen` 只是 stub（musl `src/ldso/dlopen.c`，
//! "Dynamic loading not supported"），所以目标二进制必须动态链接固件自带的 musl `libc.so`
//! （加载器 `/lib/ld-musl-aarch64.so.1`）。`mipc_sys_at_sync` 在 libmipc_api.so 里是
//! C++ 符号（Itanium ABI 修饰名），按修饰名链接。
//!
//! 边界上只传 int 与我们自己的缓冲区；`mipc_init` 的返回值 0 表示成功（与 2.3.0 判断一致）。

use crate::at::AtOutcome;
use crate::ffi::MipcSysAtStruct;
use std::ffi::CString;
use std::marker::PhantomData;
use std::os::raw::c_int;

/// 守护用客户端名 → ttyCMIPC12；CLI 用 `CLIENT_CLI` → ttyCMIPC13，二者可同时在线不互相 EBUSY
/// （embind11 实机结论，见 /etc/init.d/atproxy）。
pub const CLIENT_DAEMON: &str = "pciot";
pub const CLIENT_CLI: &str = "fibo_framework_v2";
pub const PS_ID: c_int = 0x10;

/// 目标固件（aarch64）：直接链接固件库。`#[link]` 让 rustc 传 `-lmipc_api -lmipc_msg`，
/// 库本体来自固件 rootfs（构建时 `-L` 指向放有这两个 .so 的目录）。
#[cfg(target_arch = "aarch64")]
mod imp {
    use crate::ffi::MipcSysAtStruct;
    use std::os::raw::{c_char, c_int};

    #[link(name = "mipc_api")]
    #[link(name = "mipc_msg")]
    extern "C" {
        #[link_name = "_Z16mipc_sys_at_sync19mipc_sim_ps_id_enumP18mipc_sys_at_structPKc"]
        pub fn at_sync(ps_id: c_int, st: *mut MipcSysAtStruct, cmd: *const c_char) -> c_int;
        #[link_name = "mipc_init"]
        pub fn init(client: *const c_char) -> c_int;
        #[link_name = "mipc_deinit"]
        pub fn deinit();
    }
}

/// 主机 / CI 没有 MIPC 库：桩实现永远失败；dry-run 与状态机逻辑照常可测。
#[cfg(not(target_arch = "aarch64"))]
mod imp {
    use crate::ffi::MipcSysAtStruct;
    use std::os::raw::{c_char, c_int};

    pub unsafe extern "C" fn at_sync(
        _ps_id: c_int,
        st: *mut MipcSysAtStruct,
        _cmd: *const c_char,
    ) -> c_int {
        if !st.is_null() {
            (*st).at_ret = -1;
        }
        -1
    }

    pub unsafe extern "C" fn init(_client: *const c_char) -> c_int {
        -1
    }

    pub unsafe extern "C" fn deinit() {}
}

/// 一次 `mipc_init` 会话；`Drop` 时 `mipc_deinit`。单线程使用，不跨线程传递。
pub struct Mipc {
    _not_send: PhantomData<*const ()>,
}

impl Mipc {
    /// `mipc_init(client)`；rc≠0 返回原因（与 2.3.0 一样视为致命：守护退出、CLI 回落状态文件）。
    pub fn open(client: &str) -> Result<Mipc, String> {
        let cclient = CString::new(client).map_err(|_| "client name contains NUL".to_string())?;
        // SAFETY: 传入有效的 NUL 结尾 C 字符串。
        let rc = unsafe { imp::init(cclient.as_ptr()) };
        if rc != 0 {
            return Err(format!("rc={}", rc));
        }
        Ok(Mipc {
            _not_send: PhantomData,
        })
    }

    /// 同步下发一条 AT，返回 lib_rc / at_ret / 文本（文本截到首个 NUL）。
    pub fn at(&self, cmd: &str) -> AtOutcome {
        let c = match CString::new(cmd) {
            Ok(c) => c,
            Err(_) => {
                return AtOutcome {
                    lib_rc: -1,
                    at_ret: -1,
                    raw: Vec::new(),
                };
            }
        };
        let mut st = MipcSysAtStruct::zeroed();
        // SAFETY: 结构体按 0x1000 分配（大于库的 0x800 用法）并已清零；命令串有效。
        let lib_rc = unsafe { imp::at_sync(PS_ID, &mut st, c.as_ptr()) };
        let n = st
            .at_res
            .iter()
            .position(|&b| b == 0)
            .unwrap_or(st.at_res.len());
        AtOutcome {
            lib_rc,
            at_ret: st.at_ret,
            raw: st.at_res[..n].to_vec(),
        }
    }
}

impl Drop for Mipc {
    fn drop(&mut self) {
        // SAFETY: 无参数；仅在成对的 init 之后由 open() 成功路径构造出来。
        unsafe {
            imp::deinit();
        }
    }
}
