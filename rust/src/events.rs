//! 进程内事件总线：URC / 后台状态变化 → 前端 `events(since)` 增量拉取。
//!
//! 参照 luci-app-mt5700 的 EventBus 工作原理（环形缓冲 + 单调递增序号 +
//! `since` 增量查询），但保持 FM350 的传输形态：LuCI 侧走 ubus → rpcd
//! ucode → 本地 RPC，不引入 WebSocket。前端 `rpc.js` 已按
//! `{seq, events}` 契约轮询，这里只需把真实事件接上。
//!
//! ## 序号为什么要带启动时刻基线
//!
//! 前端只在 `seq > eventSeq` 时推进本地游标，且 `eventSeq` 是页面内变量，
//! 后端重启后不会归零。如果序号从 0 重新开始，重启后新事件的 seq 小于
//! 前端旧游标，就会被永久忽略。因此全局总线用当前 unix 毫秒作为起始基线，
//! 重启后序号仍然单调递增；同一进程内每次 publish 严格 +1。

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

/// 环形缓冲容量：前端每 20 s 拉取一次，128 条足够覆盖突发 URC；
/// 溢出丢最旧，读取方据返回的 `seq` 自然会跳过已丢弃区间。
pub const MAX_EVENTS: usize = 128;

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(1)
}

/// 可独立构造的事件总线（生产用全局单例，单测用独立实例避免互相干扰）。
pub struct EventBus {
    next_seq: AtomicU64,
    events: Mutex<VecDeque<(u64, Value)>>,
}

impl EventBus {
    /// `start_seq` 是下一条事件分配前的最后序号基线。
    pub fn new(start_seq: u64) -> Self {
        EventBus {
            next_seq: AtomicU64::new(start_seq),
            events: Mutex::new(VecDeque::with_capacity(MAX_EVENTS)),
        }
    }

    /// 发布一条事件，返回分配到的序号。
    ///
    /// 事件体自动补 `seq` 与后端时间戳 `atMs`，调用方只传业务字段。
    pub fn publish(&self, type_: &str, data: Value) -> u64 {
        let seq = self.next_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let ev = json!({
            "seq": seq,
            "type": type_,
            "data": data,
            "atMs": unix_ms(),
        });
        let mut q = self.events.lock().unwrap_or_else(|e| e.into_inner());
        if q.len() >= MAX_EVENTS {
            q.pop_front();
        }
        q.push_back((seq, ev));
        seq
    }

    /// 增量读取：返回 `(最新序号, seq > since 的事件列表)`。
    ///
    /// 没有事件时最新序号返回基线（即上次分配的序号），前端不会误判为 0。
    pub fn since(&self, since: u64) -> (u64, Vec<Value>) {
        let q = self.events.lock().unwrap_or_else(|e| e.into_inner());
        let latest = self.next_seq.load(Ordering::SeqCst);
        let events = q
            .iter()
            .filter(|(s, _)| *s > since)
            .map(|(_, v)| v.clone())
            .collect();
        (latest, events)
    }
}

fn global() -> &'static EventBus {
    static BUS: OnceLock<EventBus> = OnceLock::new();
    BUS.get_or_init(|| EventBus::new(unix_ms()))
}

/// 发布到全局事件总线。
pub fn publish(type_: &str, data: Value) -> u64 {
    global().publish(type_, data)
}

/// 读取全局总线增量。
pub fn since(since: u64) -> (u64, Vec<Value>) {
    global().since(since)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publish_assigns_monotonic_seq_and_since_filters() {
        let bus = EventBus::new(100);
        let s1 = bus.publish("new_sms", json!({ "mem": "SM", "index": 1 }));
        let s2 = bus.publish("new_sms", json!({ "mem": "SM", "index": 2 }));
        assert_eq!((s1, s2), (101, 102));
        let (latest, none) = bus.since(102);
        assert_eq!(latest, 102);
        assert!(none.is_empty());
        let (latest, evs) = bus.since(101);
        assert_eq!(latest, 102);
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0]["seq"], 102);
        assert_eq!(evs[0]["type"], "new_sms");
        assert_eq!(evs[0]["data"]["index"], 2);
        assert!(evs[0]["atMs"].as_u64().is_some());
    }

    #[test]
    fn ring_buffer_drops_oldest_but_keeps_latest_seq() {
        let bus = EventBus::new(0);
        for i in 0..(MAX_EVENTS as u64 + 5) {
            bus.publish("tick", json!({ "i": i }));
        }
        let (latest, evs) = bus.since(0);
        assert_eq!(latest, MAX_EVENTS as u64 + 5);
        assert_eq!(evs.len(), MAX_EVENTS);
        assert_eq!(evs.first().unwrap()["seq"], 6);
        assert_eq!(evs.last().unwrap()["seq"], latest);
    }

    #[test]
    fn empty_bus_reports_baseline_seq() {
        let bus = EventBus::new(1_700_000_000_000);
        let (latest, evs) = bus.since(0);
        assert_eq!(latest, 1_700_000_000_000);
        assert!(evs.is_empty());
    }
}
