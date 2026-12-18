//! Tokio 异步状态缓存（参照 luci-app-mt5700 的 StateCache 原理，按 FM350 适配）。
//!
//! 解决三个问题（与 MT5700 状态缓存同源，但业务与命令全是 FM350 自己的）：
//!
//! 1. **读缓存与读模组分离**：`status`/`info`/`signal`/`pdp`/`cell`/`lock`
//!    等页面轮询接口在 TTL 内直接返回内存快照，毫秒级响应，不再每次串起
//!    二十多条 AT；
//! 2. **并发去重（single-flight）**：同一缓存键的并发请求只有第一个真正
//!    进阻塞池下发 AT，其余等待首请求完成后直接读缓存，避免多标签页同时
//!    刷新把 AT 队列打满；
//! 3. **活跃键后台预热**：Tokio 后台任务每秒扫描一次「最近仍被读取」的键，
//!    超过各自 TTL 就以 P3（Low）优先级后台刷新 —— 前端下次轮询直接命中
//!    新值，不必等同步 AT 往返；页面离开超过活跃窗口后自动停止刷新，省
//!    AT 与 CPU。
//!
//! 失效语义：
//! - 任意写请求（`Method::Post`）在派发前后清空全部缓存，写后读不到旧值；
//! - USB/串口热插拔事件由 daemon 调用 [`StateCache::invalidate_all`] 清空；
//! - 失败响应不缓存，模组异常会如实透出，不会被旧值掩盖；
//! - 短信前台会话租约有效时后台预热主动让路（见 [`crate::sms_mode`]），
//!   用户读请求仍可正常穿透。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::watch;

use crate::api;
use crate::at::AtHandle;
use crate::config;
use crate::rpc::Method;
use crate::rt;

/// 一条缓存规则：TTL 与活跃窗口。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CacheRule {
    /// 新鲜有效期：TTL 内读缓存直接命中。
    pub ttl: Duration,
    /// 最近一次被读取后仍保持后台预热的窗口。
    pub active: Duration,
}

/// 可缓存的只读路径与刷新周期。
///
/// 只列「读一次要串多条 AT 或 shell」的轮询接口；`/api/ports`（需要实时
/// 独占观测）、`/api/events`（本身就是事件游标）、`/api/ping` 等不缓存。
pub fn rule_for(path: &str) -> Option<CacheRule> {
    let rule = |ttl_ms: u64, active_secs: u64| CacheRule {
        ttl: Duration::from_millis(ttl_ms),
        active: Duration::from_secs(active_secs),
    };
    match path {
        // status 串起 info + signal + pdp + temperature，最贵，优先缓存。
        "/api/status" => Some(rule(5_000, 60)),
        "/api/info" => Some(rule(10_000, 60)),
        "/api/signal" => Some(rule(5_000, 60)),
        "/api/pdp" => Some(rule(4_000, 60)),
        "/api/cell" => Some(rule(8_000, 60)),
        "/api/lock" => Some(rule(8_000, 60)),
        "/api/rat" => Some(rule(15_000, 60)),
        "/api/imei" => Some(rule(30_000, 60)),
        // net 只跑一次 shell，但多个页面都会拉，缓存减少 fork。
        "/api/net" => Some(rule(3_000, 30)),
        _ => None,
    }
}

/// 构造缓存键：路径 + 去掉内部控制参数（`_rid` 等）后的有序 query。
///
/// 过长的键直接放弃缓存（返回 `None`），避免恶意/异常参数把内存撑大。
pub fn sanitized_query(q: &HashMap<String, String>) -> HashMap<String, String> {
    q.iter()
        .filter(|(k, _)| !k.starts_with('_'))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

pub fn cache_key(path: &str, q: &HashMap<String, String>) -> Option<String> {
    let clean = sanitized_query(q);
    let mut items: Vec<(&String, &String)> = clean.iter().collect();
    items.sort_by(|a, b| a.0.cmp(b.0));
    let mut key = String::from(path);
    for (k, v) in items {
        key.push('\x1f');
        key.push_str(k);
        key.push('=');
        key.push_str(v);
    }
    (key.len() <= 192).then_some(key)
}

/// 后台刷新所需的只读快照（克隆自缓存条目）。
#[derive(Clone)]
struct DueEntry {
    key: String,
    path: String,
    q: HashMap<String, String>,
    payload: Value,
    rule: CacheRule,
}

#[derive(Clone)]
struct CacheMeta {
    path: String,
    q: HashMap<String, String>,
    payload: Value,
    rule: CacheRule,
}

#[derive(Clone)]
struct Entry {
    value: Value,
    fetched_at: Instant,
    last_read: Instant,
    /// 写入时的缓存代次：写请求/热插拔失效后旧代次结果不得回填。
    epoch: u64,
    path: String,
    q: HashMap<String, String>,
    payload: Value,
    rule: CacheRule,
}

/// 进程内异步状态缓存（daemon 单例，API/后台任务共享）。
pub struct StateCache {
    entries: RwLock<HashMap<String, Entry>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// 失效代次：invalidate_all +1；抓取前记录，回填前复核，避免在途的
    /// 后台刷新把写操作之前拿到的旧状态重新塞回缓存。
    epoch: AtomicU64,
}

impl StateCache {
    pub fn new() -> Self {
        StateCache {
            entries: RwLock::new(HashMap::new()),
            locks: Mutex::new(HashMap::new()),
            epoch: AtomicU64::new(0),
        }
    }

    /// 清空全部缓存条目（写请求 / 热插拔 / 端口变更时调用）。
    ///
    /// 锁内只有几次内存操作，不跨 await；正在等待 per-key 锁的请求会
    /// 在拿到锁后重新检查缓存并正常拉取，不会被清除动作卡住或损坏。
    pub fn invalidate_all(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        self.entries
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }

    fn fresh_hit(&self, key: &str, rule: CacheRule) -> Option<Value> {
        let epoch = self.epoch.load(Ordering::SeqCst);
        let mut m = self.entries.write().unwrap_or_else(|e| e.into_inner());
        let e = m.get_mut(key)?;
        if e.epoch == epoch && e.fetched_at.elapsed() < rule.ttl {
            e.last_read = Instant::now();
            Some(e.value.clone())
        } else {
            None
        }
    }

    /// 写入缓存条目。`touch_last_read=false` 用于后台刷新：刷新成功只推进
    /// `fetched_at`，不续命 `last_read` —— 否则页面离开后后台会永远活跃。
    fn store(&self, key: String, meta: CacheMeta, value: Value, touch_last_read: bool, epoch: u64) {
        let now = Instant::now();
        let mut m = self.entries.write().unwrap_or_else(|e| e.into_inner());
        let last_read = if touch_last_read {
            now
        } else {
            m.get(&key).map(|e| e.last_read).unwrap_or(now)
        };
        let entry = Entry {
            value,
            fetched_at: now,
            last_read,
            epoch,
            path: meta.path,
            q: meta.q,
            payload: meta.payload,
            rule: meta.rule,
        };
        m.insert(key, entry);
    }

    fn key_lock(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut m = self.locks.lock().unwrap_or_else(|e| e.into_inner());
        if m.len() > 256 {
            // 清理没有被任何请求持有的旧键锁，避免动态参数把 map 撑大。
            m.retain(|_, v| Arc::strong_count(v) > 1);
        }
        Arc::clone(
            m.entry(key.to_string())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
        )
    }

    /// 读穿接口：新鲜命中直接返回；否则同键并发请求合并，只执行一次 fetch。
    ///
    /// `fetch` 在阻塞池里执行；失败（`ok:false`）响应不写入缓存。
    /// `q` 传入前应已被 [`cache_key`] 校验/过滤（后台重建用同一份）。
    pub async fn get_or_fetch<F>(
        &self,
        key: String,
        rule: CacheRule,
        path: &str,
        q: HashMap<String, String>,
        payload: Value,
        fetch: F,
    ) -> Value
    where
        F: FnOnce() -> Value + Send + 'static,
    {
        if let Some(v) = self.fresh_hit(&key, rule) {
            return v;
        }
        let lock = self.key_lock(&key);
        let _guard = lock.lock().await;
        // 双检：等锁期间可能已被同键首个请求或后台刷新写好。
        if let Some(v) = self.fresh_hit(&key, rule) {
            return v;
        }
        let epoch = self.epoch.load(Ordering::SeqCst);
        let value = match rt::blocking_scope(fetch).await {
            Ok(v) => v,
            Err(e) => api::http::err(&e),
        };
        // 仅当请求期间没有发生失效（写请求/热插拔）才回填；否则本次结果
        // 可能是写前旧值，丢弃即可，后续请求会重新拉取。
        if value.get("ok") == Some(&Value::Bool(true)) && self.epoch.load(Ordering::SeqCst) == epoch
        {
            self.store(
                key,
                CacheMeta {
                    path: path.to_string(),
                    q,
                    payload,
                    rule,
                },
                value.clone(),
                true,
                epoch,
            );
        }
        value
    }

    fn due_entries(&self) -> Vec<DueEntry> {
        let now = Instant::now();
        let m = self.entries.read().unwrap_or_else(|e| e.into_inner());
        m.iter()
            .filter(|(_, e)| {
                now.saturating_duration_since(e.last_read) <= e.rule.active
                    && now.saturating_duration_since(e.fetched_at) >= e.rule.ttl
            })
            .map(|(k, e)| DueEntry {
                key: k.clone(),
                path: e.path.clone(),
                q: e.q.clone(),
                payload: e.payload.clone(),
                rule: e.rule,
            })
            .collect()
    }

    /// 后台预热单个键：仍以同键锁合并，避免与前台请求同时重复下发。
    async fn refresh_one(&self, at: &Arc<AtHandle>, d: DueEntry) {
        if self.fresh_hit(&d.key, d.rule).is_some() {
            return;
        }
        let lock = self.key_lock(&d.key);
        let _guard = lock.lock().await;
        if self.fresh_hit(&d.key, d.rule).is_some() {
            return;
        }
        let at = Arc::clone(at);
        let d2 = d.clone();
        let epoch = self.epoch.load(Ordering::SeqCst);
        let fetch = move || {
            crate::at::queue::with_background_bias(|| {
                let cfg = config::load_cached();
                api::route::dispatch(&at, &cfg, &Method::Get, &d2.path, &d2.q, &d2.payload)
            })
        };
        match rt::blocking_scope(fetch).await {
            Ok(v)
                if v.get("ok") == Some(&Value::Bool(true))
                    && self.epoch.load(Ordering::SeqCst) == epoch =>
            {
                self.store(
                    d.key,
                    CacheMeta {
                        path: d.path,
                        q: d.q,
                        payload: d.payload,
                        rule: d.rule,
                    },
                    v,
                    false,
                    epoch,
                );
            }
            // 失败/失效期间完成的旧结果不写缓存，保留旧值；不逐秒刷日志。
            Ok(_) => {}
            Err(_) => {}
        }
    }

    /// 后台预热循环：每 500 ms 检查关闭信号，约每秒扫描一次活跃键。
    ///
    /// 不用 `tokio::select!`（运行时未启用 macros feature），关闭延迟
    /// ≤ 500 ms；刷新顺序串行，避免后台自己把 AT 队列塞满。
    pub async fn run(self: Arc<Self>, at: Arc<AtHandle>, shutdown: watch::Receiver<bool>) {
        loop {
            for _ in 0..2 {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if *shutdown.borrow() {
                    return;
                }
            }
            // 短信前台会话期间让路：后台预热不抢通道，用户读请求仍走穿透。
            if crate::sms_mode::active() {
                continue;
            }
            for d in self.due_entries() {
                if *shutdown.borrow() {
                    return;
                }
                if crate::sms_mode::active() {
                    break;
                }
                self.refresh_one(&at, d).await;
            }
        }
    }
}

impl Default for StateCache {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    #[test]
    fn rules_cover_hot_reads_and_skip_live_endpoints() {
        assert!(rule_for("/api/status").is_some());
        assert!(rule_for("/api/pdp").is_some());
        assert!(rule_for("/api/ports").is_none());
        assert!(rule_for("/api/events").is_none());
        assert!(rule_for("/api/ping").is_none());
    }

    #[test]
    fn cache_key_ignores_internal_rid_and_sorts_params() {
        let mut a = HashMap::new();
        a.insert("_rid".into(), "abc".into());
        a.insert("b".into(), "2".into());
        a.insert("a".into(), "1".into());
        let mut b = HashMap::new();
        b.insert("a".into(), "1".into());
        b.insert("b".into(), "2".into());
        assert_eq!(cache_key("/api/status", &a), cache_key("/api/status", &b));
        assert_eq!(
            cache_key("/api/status", &a).as_deref(),
            Some("/api/status\u{1f}a=1\u{1f}b=2")
        );
        let mut huge = HashMap::new();
        huge.insert("x".into(), "y".repeat(300));
        assert!(cache_key("/api/status", &huge).is_none());
    }

    #[test]
    fn hit_expire_and_invalidate() {
        let cache = StateCache::new();
        let rule = CacheRule {
            ttl: Duration::from_secs(60),
            active: Duration::from_secs(60),
        };
        let calls = Arc::new(AtomicUsize::new(0));
        let rt = rt();
        rt.block_on(async {
            let c1 = Arc::clone(&calls);
            let v = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    move || {
                        c1.fetch_add(1, Ordering::SeqCst);
                        json!({ "ok": true, "n": 1 })
                    },
                )
                .await;
            assert_eq!(v["n"], 1);
            let c2 = Arc::clone(&calls);
            let v = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    move || {
                        c2.fetch_add(1, Ordering::SeqCst);
                        json!({ "ok": true, "n": 2 })
                    },
                )
                .await;
            assert_eq!(v["n"], 1, "TTL 内必须命中缓存");
            assert_eq!(calls.load(Ordering::SeqCst), 1);

            cache.invalidate_all();
            let c3 = Arc::clone(&calls);
            let v = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    move || {
                        c3.fetch_add(1, Ordering::SeqCst);
                        json!({ "ok": true, "n": 3 })
                    },
                )
                .await;
            assert_eq!(v["n"], 3, "失效后必须重新拉取");
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        });
    }

    #[test]
    fn error_response_is_not_cached() {
        let cache = StateCache::new();
        let rule = CacheRule {
            ttl: Duration::from_secs(60),
            active: Duration::from_secs(60),
        };
        let calls = Arc::new(AtomicUsize::new(0));
        rt().block_on(async {
            let c1 = Arc::clone(&calls);
            let _ = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    move || {
                        c1.fetch_add(1, Ordering::SeqCst);
                        json!({ "ok": false, "error": "modem busy" })
                    },
                )
                .await;
            let c2 = Arc::clone(&calls);
            let v = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    move || {
                        c2.fetch_add(1, Ordering::SeqCst);
                        json!({ "ok": true, "n": 7 })
                    },
                )
                .await;
            assert_eq!(v["ok"], true);
            assert_eq!(calls.load(Ordering::SeqCst), 2, "失败响应不得缓存");
        });
    }

    #[test]
    fn concurrent_same_key_fetches_once() {
        let cache = Arc::new(StateCache::new());
        let rule = CacheRule {
            ttl: Duration::from_secs(60),
            active: Duration::from_secs(60),
        };
        let calls = Arc::new(AtomicUsize::new(0));
        let rt = rt();
        rt.block_on(async {
            let mut handles = Vec::new();
            for _ in 0..2 {
                let cache = Arc::clone(&cache);
                let calls = Arc::clone(&calls);
                handles.push(tokio::spawn(async move {
                    cache
                        .get_or_fetch(
                            "same".into(),
                            rule,
                            "/api/status",
                            HashMap::new(),
                            json!({}),
                            move || {
                                calls.fetch_add(1, Ordering::SeqCst);
                                std::thread::sleep(Duration::from_millis(80));
                                json!({ "ok": true, "n": 42 })
                            },
                        )
                        .await
                }));
            }
            let a = handles.pop().unwrap().await.unwrap();
            let b = handles.pop().unwrap().await.unwrap();
            assert_eq!(a["n"], 42);
            assert_eq!(b["n"], 42);
            assert_eq!(
                calls.load(Ordering::SeqCst),
                1,
                "并发同键必须合并为一次拉取"
            );
        });
    }

    #[test]
    fn due_entries_only_include_recently_read_and_expired() {
        let cache = StateCache::new();
        let rule = CacheRule {
            ttl: Duration::from_millis(0),
            active: Duration::from_secs(60),
        };
        cache.store(
            "fresh_read".into(),
            CacheMeta {
                path: "/api/status".into(),
                q: HashMap::new(),
                payload: json!({}),
                rule,
            },
            json!({ "ok": true }),
            true,
            0,
        );
        assert_eq!(cache.due_entries().len(), 1);
        cache.invalidate_all();
        assert!(cache.due_entries().is_empty());
    }
    #[test]
    fn background_refresh_does_not_extend_last_read() {
        let cache = StateCache::new();
        let rule = CacheRule {
            ttl: Duration::from_secs(0),
            active: Duration::from_secs(60),
        };
        cache.store(
            "k".into(),
            CacheMeta {
                path: "/api/status".into(),
                q: HashMap::new(),
                payload: json!({}),
                rule,
            },
            json!({ "ok": true, "v": 1 }),
            true,
            0,
        );
        let first_read = {
            let m = cache.entries.read().unwrap();
            m.get("k").unwrap().last_read
        };
        std::thread::sleep(Duration::from_millis(5));
        cache.store(
            "k".into(),
            CacheMeta {
                path: "/api/status".into(),
                q: HashMap::new(),
                payload: json!({}),
                rule,
            },
            json!({ "ok": true, "v": 2 }),
            false,
            0,
        );
        let m = cache.entries.read().unwrap();
        let e = m.get("k").unwrap();
        assert_eq!(e.last_read, first_read, "后台刷新不得续命 last_read");
        assert_eq!(e.value["v"], 2);
    }

    #[test]
    fn invalidation_during_fetch_discards_stale_writeback() {
        let cache = Arc::new(StateCache::new());
        let rule = CacheRule {
            ttl: Duration::from_secs(60),
            active: Duration::from_secs(60),
        };
        let cache2 = Arc::clone(&cache);
        rt().block_on(async move {
            let fetch = move || {
                cache2.invalidate_all();
                json!({ "ok": true, "old": true })
            };
            let _ = cache
                .get_or_fetch(
                    "k".into(),
                    rule,
                    "/api/status",
                    HashMap::new(),
                    json!({}),
                    fetch,
                )
                .await;
            let m = cache.entries.read().unwrap();
            assert!(m.is_empty(), "失效期间完成的旧结果不得回填缓存");
        });
    }
}
