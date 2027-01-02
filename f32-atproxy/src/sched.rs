//! 调度参数与退避——纯逻辑，可单测。
//!
//! 2.3.0 用 `time()` 墙钟做周期判断，NTP 校时 / sysfixtime 一跳，`now - last` 要么巨大
//! 要么为负，周期就乱了；守护层改用 CLOCK_MONOTONIC，这里只负责“下一轮等多久”。

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Schedule {
    /// 开机后首次检查的等待（2.3.0：20s，等 gadget + PDN 就绪）
    pub first: u64,
    /// 已绑定时的保活回读周期（2.3.0：120s）
    pub keepalive: u64,
    /// 未绑定时首次重试间隔（2.3.0：15s）
    pub retry: u64,
    /// 未绑定时的退避上限（2.3.0：120s）
    pub retry_max: u64,
}

impl Default for Schedule {
    fn default() -> Self {
        Schedule {
            first: 20,
            keepalive: 120,
            retry: 15,
            retry_max: 120,
        }
    }
}

impl Schedule {
    fn clamp(v: u64, lo: u64, hi: u64) -> u64 {
        v.max(lo).min(hi)
    }

    /// 从环境变量读取：`ATPROXY_FIRST` / `ATPROXY_KEEPALIVE` / `ATPROXY_RETRY`（秒）。
    /// 非法值回落到默认值；retry_max 固定为 max(120, retry)，保证退避有意义。
    pub fn from_env(get: &dyn Fn(&str) -> Option<String>) -> Schedule {
        let d = Schedule::default();
        let num = |k: &str, dv: u64| {
            get(k)
                .and_then(|v| v.trim().parse::<u64>().ok())
                .unwrap_or(dv)
        };
        let retry = Self::clamp(num("ATPROXY_RETRY", d.retry), 1, 3600);
        Schedule {
            first: Self::clamp(num("ATPROXY_FIRST", d.first), 0, 3600),
            keepalive: Self::clamp(num("ATPROXY_KEEPALIVE", d.keepalive), 5, 86400),
            retry,
            retry_max: d.retry_max.max(retry),
        }
    }
}

/// 未绑定时的指数退避：15 → 30 → 60 → 120（封顶），绑定成功后复位。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backoff {
    init: u64,
    max: u64,
    cur: u64,
}

impl Backoff {
    pub fn new(init: u64, max: u64) -> Self {
        let init = init.min(max);
        Backoff {
            init,
            max,
            cur: init,
        }
    }

    pub fn current(&self) -> u64 {
        self.cur
    }

    /// 一次未确认 / 查询失败之后：翻倍并封顶。
    pub fn on_unconfirmed(&mut self) {
        self.cur = self.cur.saturating_mul(2).min(self.max);
    }

    pub fn reset(&mut self) {
        self.cur = self.init;
    }
}

/// 距下一次周期的秒数：已绑定走保活周期，未绑定走退避。
pub fn next_delay(bound: bool, bo: &Backoff, sch: &Schedule) -> u64 {
    if bound {
        sch.keepalive
    } else {
        bo.current()
    }
}

/// 周期结束后的状态更新：绑定成功复位退避，否则推一级。
pub fn after_cycle(bound: bool, bo: &mut Backoff) {
    if bound {
        bo.reset();
    } else {
        bo.on_unconfirmed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: std::collections::HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| m.get(k).cloned()
    }

    #[test]
    fn backoff_doubles_then_caps_and_resets() {
        let sch = Schedule::default();
        let mut bo = Backoff::new(sch.retry, sch.retry_max);
        let mut seen = vec![bo.current()];
        for _ in 0..5 {
            after_cycle(false, &mut bo);
            seen.push(bo.current());
        }
        assert_eq!(seen, vec![15, 30, 60, 120, 120, 120]);
        after_cycle(true, &mut bo);
        assert_eq!(bo.current(), 15);
    }

    #[test]
    fn next_delay_depends_on_bound() {
        let sch = Schedule::default();
        let mut bo = Backoff::new(15, 120);
        assert_eq!(next_delay(true, &bo, &sch), 120);
        assert_eq!(next_delay(false, &bo, &sch), 15);
        after_cycle(false, &mut bo);
        assert_eq!(next_delay(false, &bo, &sch), 30);
    }

    #[test]
    fn env_overrides_and_clamps() {
        let s = Schedule::from_env(&env(&[
            ("ATPROXY_FIRST", "3"),
            ("ATPROXY_KEEPALIVE", "45"),
            ("ATPROXY_RETRY", "200"),
        ]));
        assert_eq!(
            s,
            Schedule {
                first: 3,
                keepalive: 45,
                retry: 200,
                retry_max: 200
            }
        );
        // 非法值 → 默认
        let s = Schedule::from_env(&env(&[("ATPROXY_FIRST", "abc"), ("ATPROXY_RETRY", "-1")]));
        assert_eq!(s, Schedule::default());
        // 下限：retry≥1、keepalive≥5；first 允许 0（便于真机测试）
        let s = Schedule::from_env(&env(&[
            ("ATPROXY_FIRST", "0"),
            ("ATPROXY_KEEPALIVE", "1"),
            ("ATPROXY_RETRY", "0"),
        ]));
        assert_eq!(
            s,
            Schedule {
                first: 0,
                keepalive: 5,
                retry: 1,
                retry_max: 120
            }
        );
    }

    #[test]
    fn backoff_init_never_exceeds_max() {
        let mut bo = Backoff::new(300, 120);
        assert_eq!(bo.current(), 120);
        bo.on_unconfirmed();
        assert_eq!(bo.current(), 120);
    }
}
