//! `/tmp/atproxy.state` —— 与 2.3.0 完全相同的键与顺序，tmp + rename 原子写入。
//!
//! ```text
//! version=3.0.0
//! bound=1
//! cid=1
//! last_why=startup
//! last_action=bind
//! last_ts=1768000000
//! last_lib_rc=0
//! last_at_res=0
//! ```

use crate::VERSION;

pub const DEFAULT_STATE_PATH: &str = "/tmp/atproxy.state";
/// 2.3.0 用 `snprintf(…, 0x18, "%s", reason)` 截断理由，这里保持同样的 23 字节上限。
const WHY_MAX: usize = 23;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct StateRecord {
    pub bound: bool,
    pub cid: u32,
    pub last_why: String,
    pub last_action: String,
    pub last_ts: i64,
    pub last_lib_rc: i32,
    pub last_at_res: i32,
}

impl StateRecord {
    pub fn new() -> Self {
        StateRecord {
            cid: 1,
            ..Default::default()
        }
    }
}

fn truncate_bytes(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

/// 序列化为状态文件内容（键顺序与 2.3.0 一致）。
pub fn render(r: &StateRecord) -> String {
    format!(
        "version={}\nbound={}\ncid={}\nlast_why={}\nlast_action={}\nlast_ts={}\nlast_lib_rc={}\nlast_at_res={}\n",
        VERSION,
        r.bound as u8,
        r.cid,
        truncate_bytes(&r.last_why, WHY_MAX),
        r.last_action,
        r.last_ts,
        r.last_lib_rc,
        r.last_at_res
    )
}

/// 宽松解析：认识 `bound=` / `cid=` / `last_why=` / `last_action=` / `last_ts=` / `last_lib_rc=` / `last_at_res=`，
/// 其余行忽略（兼容读取 2.3.0 写出的文件）。
pub fn parse(text: &str) -> StateRecord {
    let mut r = StateRecord::new();
    for line in text.lines() {
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        match k {
            "bound" => r.bound = v.trim().parse::<i64>().map(|n| n != 0).unwrap_or(false),
            "cid" => r.cid = v.trim().parse::<u32>().unwrap_or(1),
            "last_why" => r.last_why = truncate_bytes(v, WHY_MAX),
            "last_action" => r.last_action = v.chars().take(63).collect(),
            "last_ts" => r.last_ts = v.trim().parse::<i64>().unwrap_or(0),
            "last_lib_rc" => r.last_lib_rc = v.trim().parse::<i32>().unwrap_or(0),
            "last_at_res" => r.last_at_res = v.trim().parse::<i32>().unwrap_or(0),
            _ => {}
        }
    }
    r
}

/// 原子写入：先写 `<path>.tmp`（0644）再 rename 到 `<path>`。
pub fn write_atomic(path: &str, r: &StateRecord) -> std::io::Result<()> {
    let tmp = format!("{}.tmp", path);
    let data = render(r);
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o644);
    }
    std::fs::write(&tmp, data.as_bytes())?;
    std::fs::rename(&tmp, path)
}

pub fn read(path: &str) -> Option<StateRecord> {
    let text = std::fs::read_to_string(path).ok()?;
    Some(parse(&text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_matches_2_3_0_layout() {
        let r = StateRecord {
            bound: true,
            cid: 1,
            last_why: "startup".into(),
            last_action: "rebind".into(),
            last_ts: 1768000000,
            last_lib_rc: 0,
            last_at_res: 0,
        };
        assert_eq!(
            render(&r),
            "version=3.0.0\nbound=1\ncid=1\nlast_why=startup\nlast_action=rebind\nlast_ts=1768000000\nlast_lib_rc=0\nlast_at_res=0\n"
        );
    }

    #[test]
    fn parse_reads_2_3_0_file() {
        let r = parse("version=2.3.0\nbound=1\ncid=1\nlast_why=keepalive\nlast_action=confirm\nlast_ts=1768000001\nlast_lib_rc=0\nlast_at_res=0\n");
        assert!(r.bound);
        assert_eq!(r.last_why, "keepalive");
        assert_eq!(r.last_ts, 1768000001);
        assert_eq!(r.cid, 1);
    }

    #[test]
    fn round_trip_and_truncation() {
        let r = StateRecord {
            bound: false,
            cid: 3,
            last_why: "x".repeat(80),
            last_action: "query-failed".into(),
            ..StateRecord::new()
        };
        let back = parse(&render(&r));
        assert!(!back.bound);
        assert_eq!(back.cid, 3);
        assert_eq!(back.last_why.len(), 23);
        assert_eq!(back.last_action, "query-failed");
        // 多字节字符不在中间截断
        let r2 = StateRecord {
            last_why: "绑".repeat(20),
            ..StateRecord::new()
        };
        assert!(parse(&render(&r2)).last_why.len() <= 23);
    }

    #[test]
    fn parse_tolerates_garbage() {
        let r = parse("garbage\nbound=yes\nlast_ts=\n\n");
        assert_eq!(r, StateRecord::new());
    }

    #[test]
    fn write_atomic_round_trip() {
        let dir = std::env::temp_dir().join(format!("atproxy-state-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("atproxy.state");
        let p = path.to_str().unwrap();
        let r = StateRecord {
            bound: true,
            last_why: "once".into(),
            ..StateRecord::new()
        };
        write_atomic(p, &r).unwrap();
        assert_eq!(read(p), Some(r));
        assert!(
            !dir.join("atproxy.state.tmp").exists(),
            "tmp 文件必须已被 rename 掉"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
