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
#[cfg(target_os = "macos")]
pub fn system_proxy() -> Option<String> {
    let out = Command::new("/usr/sbin/scutil").arg("--proxy").output().ok()?;
    if !out.status.success() {
        return None;
    }
    parse_scutil(&String::from_utf8_lossy(&out.stdout))
}

/// Windows 注册表里 Internet Settings 的键（`reg query` 读系统代理）。
#[cfg(target_os = "windows")]
const WIN_INET_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";

/// 解析 `reg query ...Internet Settings` 的文本输出（纯函数，可单测）。
///
/// 行形如 `    ProxyEnable    REG_DWORD    0x1` / `    ProxyServer    REG_SZ    127.0.0.1:7890`
/// （Windows 10/11 中文版同样输出 `REG_DWORD` / `REG_SZ` 与十六进制值，字段名不本地化）。
/// `ProxyServer` 可能是 `host:port`，也可能是分协议串 `http=...;https=...;socks=...`——
/// 优先 https，其次 http，再次第一个可用项；返回 `http://host:port`。
pub fn parse_reg_proxy(text: &str) -> Option<String> {
    let mut enabled = false;
    let mut server = String::new();
    for line in text.lines() {
        let mut it = line.split_whitespace();
        let (Some(name), Some(kind)) = (it.next(), it.next()) else {
            continue;
        };
        if !kind.starts_with("REG_") {
            continue;
        }
        let value = it.collect::<Vec<_>>().join(" ");
        match name {
            "ProxyEnable" => {
                let v = value.trim().to_ascii_lowercase();
                enabled = v == "0x1" || v == "1";
            }
            "ProxyServer" => server = value.trim().to_string(),
            _ => {}
        }
    }
    if !enabled || server.is_empty() {
        return None;
    }
    let mut by_scheme = BTreeMap::new();
    for part in server.split(';') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        if let Some((scheme, addr)) = part.split_once('=') {
            by_scheme.insert(scheme.trim().to_ascii_lowercase(), addr.trim().to_string());
        } else if !part.contains("://") {
            by_scheme.entry("plain".to_string()).or_insert(part.to_string());
        } else {
            by_scheme.entry("plain".to_string()).or_insert(part.to_string());
        }
    }
    let addr = by_scheme
        .get("https")
        .or_else(|| by_scheme.get("http"))
        .or_else(|| by_scheme.get("plain"))
        .or_else(|| by_scheme.values().next())?;
    if addr.is_empty() {
        return None;
    }
    if addr.contains("://") {
        Some(addr.clone())
    } else {
        Some(format!("http://{addr}"))
    }
}

/// 读 Windows 系统代理（`reg query` Internet Settings）。失败 / 未开 → `None`。
#[cfg(target_os = "windows")]
pub fn system_proxy() -> Option<String> {
    let out = Command::new("reg")
        .args(["query", WIN_INET_KEY])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    parse_reg_proxy(&String::from_utf8_lossy(&out.stdout))
}

/// 其余平台没有系统代理回落（用户在设置里手填 `tube.proxy`）。
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn system_proxy() -> Option<String> {
    None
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

    #[test]
    fn parse_reg_proxy_reads_enable_and_server() {
        let sample = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r\n    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n    ProxyOverride    REG_SZ    <local>\r\n";
        assert_eq!(parse_reg_proxy(sample).as_deref(), Some("http://127.0.0.1:7890"));
        let off = "    ProxyEnable    REG_DWORD    0x0\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n";
        assert_eq!(parse_reg_proxy(off), None);
        let per_scheme = "    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080\r\n";
        assert_eq!(parse_reg_proxy(per_scheme).as_deref(), Some("http://127.0.0.1:8443"));
        assert_eq!(parse_reg_proxy(""), None);
    }
}
