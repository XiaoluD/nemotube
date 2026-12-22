//! `detail` 取样规则（KERNEL-CONTRACT §6.1）——纯函数，可离线单测。
//!
//! 播放期 yt-dlp 的 stderr 进 mpv 日志，Rust 拿不到管道；内核从环形缓冲取样：
//! 1. 取 `[ytdl_hook]` 开头行、含 `ERROR:` 的行、以及调用方给的 end-file 原因行；
//! 2. 丢弃 `Cookie:` / `Authorization:` 行；
//! 3. 去掉 URL query（`?…` 之后替换成 `?…`）；
//! 4. 换行替换为 `⏎`（单行）；取最后 ≤ 300 个 char（按 UTF-8 字符边界，不按字节切）。

use crate::contract::LIMITS;

/// 一行里 `?` 之后的 query 统一替换为 `?…`（只处理 http(s):// 开头的 token）。
fn redact_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(pos) = rest.find("http") {
        let (before, after) = rest.split_at(pos);
        out.push_str(before);
        // 取到下一个空白为止的 token
        let end = after
            .find(|c: char| c.is_whitespace())
            .unwrap_or(after.len());
        let (token, tail) = after.split_at(end);
        if let Some(q) = token.find('?') {
            out.push_str(&token[..q]);
            out.push_str("?…");
        } else {
            out.push_str(token);
        }
        rest = tail;
    }
    out.push_str(rest);
    out
}

fn sensitive(line: &str) -> bool {
    let l = line.to_ascii_lowercase();
    l.contains("cookie:") || l.contains("authorization:")
}

/// 从环形日志 + end-file 原因取样，拼出最终 `detail`。
///
/// `prefix`：`MPV_NO_FIRST_FRAME` 时给 `Some("no-first-frame after 15000ms; ")`。
pub fn collect_detail(ring: &[String], end_reason: Option<&str>, prefix: Option<&str>) -> String {
    let mut picked: Vec<String> = Vec::new();
    for line in ring {
        let l = line.trim();
        if l.is_empty() || sensitive(l) {
            continue;
        }
        if l.starts_with("[ytdl_hook]") || l.contains("ERROR:") {
            picked.push(redact_line(l));
        }
    }
    if let Some(reason) = end_reason {
        let r = reason.trim();
        if !r.is_empty() && !sensitive(r) {
            picked.push(redact_line(&format!("end-file reason={r}")));
        }
    }

    // 单行化：多行拼成 ⏎ 分隔；最后按字符截尾 ≤300
    let joined = picked.join("⏎");
    let body = tail_chars(&joined, LIMITS.detail_max_chars);
    match prefix {
        Some(p) => {
            let total = LIMITS.detail_max_chars;
            let rest = total.saturating_sub(p.chars().count());
            format!("{p}{}", tail_chars(&body, rest))
        }
        None => body,
    }
}

/// 取字符串**最后** `max` 个字符（按 char，不切坏 UTF-8）；若超长在前面加 `…` 已无必要（契约只要求 ≤ max 字）。
pub fn tail_chars(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let count = s.chars().count();
    if count <= max {
        return s.to_string();
    }
    let skip = count - max;
    s.chars().skip(skip).collect()
}

/// 环形缓冲：最近 N 行（默认 64 行，契约 `mpv_log_ring_lines`）。
#[derive(Debug, Default, Clone)]
pub struct LogRing {
    lines: Vec<String>,
    cap: usize,
}

impl LogRing {
    pub fn new() -> Self {
        Self {
            lines: Vec::with_capacity(LIMITS.mpv_log_ring_lines),
            cap: LIMITS.mpv_log_ring_lines,
        }
    }

    pub fn push(&mut self, line: impl Into<String>) {
        if self.lines.len() == self.cap {
            self.lines.remove(0);
        }
        self.lines.push(line.into());
    }

    pub fn clear(&mut self) {
        self.lines.clear();
    }

    pub fn lines(&self) -> &[String] {
        &self.lines
    }
}
