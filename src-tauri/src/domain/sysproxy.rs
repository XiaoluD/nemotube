//! 生效出网代理：`settings.tube.proxy` 优先；**为空时回落到 macOS 系统代理**（`scutil --proxy`）。
//!
//! 为什么要有回落：本机网络直连 YouTube 不通（实测 yt-dlp 不显式 `--proxy` 会一直挂到超时），
//! 而用户机器上 FlClash 已把系统代理设成 `127.0.0.1:7890`。若坚持「只认设置里的 proxy」，
//! 每个新装用户都得先去设置页手填一遍才能登录 / 加源 —— 这正是「每次都要手动配置」的来源。
//! 规则：设置页填了 proxy 就只用它（含「强制直连」语义的场景由用户自己清空决定）；
//! 没填才问系统。`scutil` 不可用 / 未开代理 → 空串（直连）。

use std::collections::BTreeMap;
use std::process::Command;

/// 设置值 + 系统回落后的最终代理串（空串 = 直连）。
pub fn effective_proxy(configured: &str) -> String {
    let c = configured.trim();
    if !c.is_empty() {
        return c.to_string();
    }
    system_proxy().unwrap_or_default()
}

/// 解析 `scutil --proxy` 的文本输出（纯函数，可单测）。
/// 优先 HTTPS 代理，其次 HTTP 代理；都未启用 → `None`。
pub fn parse_scutil(text: &str) -> Option<String> {
    let mut map: BTreeMap<&str, &str> = BTreeMap::new();
    for line in text.lines() {
        if let Some((k, v)) = line.split_once(':') {
            map.insert(k.trim(), v.trim());
        }
    }
    for (en, host, port) in [
        ("HTTPSEnable", "HTTPSProxy", "HTTPSPort"),
        ("HTTPEnable", "HTTPProxy", "HTTPPort"),
    ] {
        if map.get(en).copied() == Some("1") {
            if let (Some(h), Some(p)) = (map.get(host).copied(), map.get(port).copied()) {
                if !h.is_empty() && !p.is_empty() {
                    return Some(format!("http://{h}:{p}"));
                }
            }
        }
    }
    None
}

/// 读 macOS 系统代理（`scutil --proxy`）。失败 / 未开 → `None`。
pub fn system_proxy() -> Option<String> {
    let out = Command::new("/usr/sbin/scutil").arg("--proxy").output().ok()?;
    if !out.status.success() {
        return None;
    }
    parse_scutil(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "<dictionary> {\n  ExceptionsList : <array> {\n    0 : localhost\n  }\n  HTTPEnable : 1\n  HTTPPort : 7890\n  HTTPProxy : 127.0.0.1\n  HTTPSEnable : 1\n  HTTPSPort : 7890\n  HTTPSProxy : 127.0.0.1\n  SOCKSEnable : 1\n  SOCKSPort : 7890\n  SOCKSProxy : 127.0.0.1\n}\n";

    #[test]
    fn parse_scutil_prefers_https_then_http() {
        assert_eq!(parse_scutil(SAMPLE).as_deref(), Some("http://127.0.0.1:7890"));
        let http_only = "  HTTPEnable : 1\n  HTTPPort : 8080\n  HTTPProxy : 10.0.0.2\n  HTTPSEnable : 0\n";
        assert_eq!(parse_scutil(http_only).as_deref(), Some("http://10.0.0.2:8080"));
        assert_eq!(parse_scutil("  HTTPEnable : 0\n"), None);
        assert_eq!(parse_scutil(""), None);
    }

    #[test]
    fn configured_proxy_wins() {
        assert_eq!(effective_proxy("socks5://127.0.0.1:1080"), "socks5://127.0.0.1:1080");
        assert_eq!(effective_proxy("  http://1.2.3.4:9  "), "http://1.2.3.4:9");
    }
}
