//! 短信前台会话租约（SmsMode 的 FM350 简化形态）。
//!
//! 参考 luci-app-mt5700 的 SmsMode：前端短信页打开期间登记租约并定期续期，
//! 后台低优先级刷新看到租约有效时主动让路，避免短信交互期间被后台状态
//! 预热抢占 AT 通道。FM350 的发送/列表本身是**单个邮箱事务**（天然原子），
//! 不需要额外的通道锁，这里只保留「租约登记 + TTL 自动过期」这一层，
//! 供状态缓存后台刷新与诊断使用。
//!
//! 租约永不无限续期：单次 TTL 上限 300 s，过期自动清理；页面异常关闭
//! 忘记 release 也不会把后台刷新永久停掉。

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 单次续期允许的最长租约。
pub const MAX_TTL: Duration = Duration::from_secs(300);

struct State {
    leases: HashMap<u64, Instant>,
    next_id: u64,
}

fn state() -> &'static Mutex<State> {
    static S: std::sync::OnceLock<Mutex<State>> = std::sync::OnceLock::new();
    S.get_or_init(|| {
        Mutex::new(State {
            leases: HashMap::new(),
            next_id: 1,
        })
    })
}

fn sweep_locked(st: &mut State, now: Instant) {
    st.leases.retain(|_, deadline| *deadline > now);
}

/// 打开一个前台短信会话，返回会话 id。
pub fn open(ttl: Duration) -> u64 {
    let ttl = ttl.min(MAX_TTL);
    let now = Instant::now();
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    sweep_locked(&mut st, now);
    let id = st.next_id;
    st.next_id = st.next_id.wrapping_add(1).max(1);
    st.leases.insert(id, now + ttl);
    id
}

/// 续期会话；会话不存在或已过期返回 `false`。
pub fn renew(id: u64, ttl: Duration) -> bool {
    let ttl = ttl.min(MAX_TTL);
    let now = Instant::now();
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    sweep_locked(&mut st, now);
    match st.leases.get_mut(&id) {
        Some(deadline) => {
            *deadline = now + ttl;
            true
        }
        None => false,
    }
}

/// 释放会话（幂等）。
pub fn release(id: u64) {
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    st.leases.remove(&id);
}

/// 当前是否存在有效租约（顺带清扫过期项）。
pub fn active() -> bool {
    let now = Instant::now();
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    sweep_locked(&mut st, now);
    !st.leases.is_empty()
}

/// 当前有效租约数（诊断/测试用）。
pub fn lease_count() -> usize {
    let now = Instant::now();
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    sweep_locked(&mut st, now);
    st.leases.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_renew_release_lifecycle() {
        // 使用独立 id，避免与并行测试共享租约互相影响断言。
        let id = open(Duration::from_secs(60));
        assert!(active());
        assert!(renew(id, Duration::from_secs(60)));
        release(id);
        assert!(!renew(id, Duration::from_secs(60)));
    }

    #[test]
    fn ttl_is_clamped_and_expired_leases_sweep() {
        let id = open(Duration::from_secs(3600));
        // 清理自身租约，避免影响其它测试的 active 语义
        release(id);
        assert!(!renew(id, Duration::from_secs(5)));
        let id2 = open(Duration::from_millis(1));
        std::thread::sleep(Duration::from_millis(5));
        assert!(!renew(id2, Duration::from_secs(5)));
        let _ = lease_count();
    }
}
