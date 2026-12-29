//! 探活：`yt_probe` / `yt_kernel_info`（IPC.md #1 #2）。
//!
//! `yt_probe` 出参 4 项：`{ ytdlp:{ok,path,version}, mpv:{ok}, kernel:{version,contract}, proxy:{ok,ms} }`；
//! 代理 preflight ≤1s；整体结果缓存 60s（setting 改 `proxy` / `ytdlp_path` 时失效）。

use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::domain::{settings, sysproxy, ytdlp};
use crate::state::Core;
use crate::store;

/// 探测结果缓存时长（IPC.md §7：60s 内命中）。
pub const PROBE_TTL: Duration = Duration::from_secs(60);
/// 代理 preflight 上限（IPC.md §7：≤1s）。
pub const PREFLIGHT_TIMEOUT: Duration = Duration::from_millis(1000);
/// `yt-dlp --version` 超时。
pub const VERSION_TIMEOUT: Duration = Duration::from_millis(2000);

/// 从 proxy URL 解析 `(host, port)`：只认 `http(s)://`（无 scheme 按 http），缺省端口 80 / 443。
/// 支持 `user:pass@host:port` 与 IPv6 `[::1]:7890`。非法返回 None。
pub fn proxy_host_port(proxy: &str) -> Option<(String, u16)> {
    let t = proxy.trim();
    if t.is_empty() {
        return None;
    }
    let (scheme, rest) = match t.find("://") {
        Some(i) => (t[..i].to_ascii_lowercase(), &t[i + 3..]),
        None => ("http".to_string(), t),
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let authority = match authority.rfind('@') {
        Some(i) => &authority[i + 1..],
        None => authority,
    };
    if authority.is_empty() {
        return None;
    }
    let default_port: u16 = match scheme.as_str() {
        "https" => 443,
        "socks5" | "socks5h" | "socks4" => 1080,
        _ => 80,
    };
    // IPv6 字面量：[::1]:7890
    if let Some(stripped) = authority.strip_prefix('[') {
        let end = stripped.find(']')?;
        let host = &stripped[..end];
        let tail = &stripped[end + 1..];
        if host.is_empty() {
            return None;
        }
        let port = if tail.is_empty() {
            default_port
        } else if let Some(p) = tail.strip_prefix(':') {
            p.parse::<u16>().ok()?
        } else {
            return None;
        };
        if port == 0 {
            return None;
        }
        return Some((host.to_string(), port));
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok()?),
        None => (authority, default_port),
    };
    if host.is_empty() || port == 0 || host.contains(':') || host.chars().any(|c| c.is_whitespace()) {
        return None;
    }
    Some((host.to_string(), port))
}

fn elapsed_ms(start: Instant) -> u64 {
    start.elapsed().as_millis() as u64
}

/// 代理 preflight：解析 host:port → TCP 连接，整体 ≤1s。空代理 → `(true, 0)`。
pub fn preflight(proxy: &str) -> (bool, u64) {
    let t = proxy.trim();
    if t.is_empty() {
        return (true, 0);
    }
    let start = Instant::now();
    let Some((host, port)) = proxy_host_port(t) else {
        return (false, elapsed_ms(start));
    };
    // DNS 解析放到线程里，保证整体不超 1s
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = std::thread::Builder::new()
        .name("proxy-preflight-dns".into())
        .spawn(move || {
            let addrs: Vec<_> = (host.as_str(), port)
                .to_socket_addrs()
                .map(|it| it.collect())
                .unwrap_or_default();
            let _ = tx.send(addrs);
        });
    let addrs = match rx.recv_timeout(PREFLIGHT_TIMEOUT) {
        Ok(a) => a,
        Err(_) => return (false, elapsed_ms(start)),
    };
    let deadline = start + PREFLIGHT_TIMEOUT;
    for addr in addrs {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let remain = deadline - now;
        if TcpStream::connect_timeout(&addr, remain).is_ok() {
            return (true, elapsed_ms(start));
        }
    }
    (false, elapsed_ms(start))
}

/// 找 yt-dlp：`tube.ytdlp_path` 非空 → 只用它（不存在 / 不像 yt-dlp 即缺失）；
/// 否则 安装目录（Windows 随包分发）→ PATH → `/opt/homebrew/bin` → `/usr/local/bin` → `~/.local/bin`。
pub fn find_ytdlp(configured: &str) -> Option<PathBuf> {
    let c = configured.trim();
    if !c.is_empty() {
        let p = PathBuf::from(c);
        if !store::is_executable(&p) {
            return None;
        }
        // P1-7：可执行还不够，得像 yt-dlp（名字或 `--version` 输出；探活有 2s 超时）
        if settings::ytdlp_like_name(c) || settings::ytdlp_like_version(&ytdlp_version(&p)) {
            return Some(p);
        }
        return None;
    }
    // 随应用分发的 yt-dlp（Windows 安装包放在 exe 同目录 / resources 下；macOS 该位置没有则跳过）
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for cand in [
                dir.join(crate::platform::YTDLP_NAME),
                dir.join("resources").join(crate::platform::YTDLP_NAME),
            ] {
                if store::is_executable(&cand) {
                    return Some(cand);
                }
            }
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            if dir.as_os_str().is_empty() {
                continue;
            }
            let cand = dir.join(crate::platform::YTDLP_NAME);
            if store::is_executable(&cand) {
                return Some(cand);
            }
        }
    }
    let mut cands = vec![
        PathBuf::from("/opt/homebrew/bin/yt-dlp"),
        PathBuf::from("/usr/local/bin/yt-dlp"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        cands.push(PathBuf::from(home).join(".local/bin/yt-dlp"));
    }
    cands.into_iter().find(|p| store::is_executable(p))
}

/// `yt-dlp --version`（超时 2s；失败回空串）。
pub fn ytdlp_version(path: &Path) -> String {
    let args = vec!["--version".to_string()];
    match ytdlp::run_with_timeout(path, &args, VERSION_TIMEOUT) {
        Ok(out) if out.ok() => out
            .stdout_str()
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string(),
        _ => String::new(),
    }
}

/// 现测一遍（忽略缓存）并写回缓存。
pub fn probe_now(core: &Core) -> Value {
    let s = core.settings_snapshot();
    let ytdlp_path = settings::tube_str(&s, "ytdlp_path");
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"));

    let (ytdlp_ok, path_str, version) = match find_ytdlp(&ytdlp_path) {
        Some(p) => (
            true,
            p.to_string_lossy().to_string(),
            ytdlp_version(&p),
        ),
        None => (false, String::new(), String::new()),
    };
    let mpv_ok = core.kernel().is_some();
    let (proxy_ok, proxy_ms) = preflight(&proxy);

    let value = json!({
        "ytdlp": { "ok": ytdlp_ok, "path": path_str, "version": version },
        "mpv": { "ok": mpv_ok },
        "kernel": { "version": nemo_kernel::version(), "contract": nemo_kernel::contract_version() },
        "proxy": { "ok": proxy_ok, "ms": proxy_ms },
    });

    logline!(
        "[yt] probe ytdlp={} ({} {}) mpv={} proxy={} ({}ms)",
        ytdlp_ok, path_str, version, mpv_ok, proxy_ok, proxy_ms
    );

    *core.probe_cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), value.clone()));
    value
}

/// `yt_probe`：60s 内命中缓存，否则现测。
pub fn probe(core: &Core) -> Value {
    {
        let g = core.probe_cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, v)) = g.as_ref() {
            if at.elapsed() < PROBE_TTL {
                return v.clone();
            }
        }
    }
    probe_now(core)
}

/// 清 probe 缓存（settings 改了 `proxy` / `ytdlp_path` 时）。
pub fn invalidate(core: &Core) {
    *core.probe_cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// `yt_play` 预检用：代理可达吗？空代理恒 true；60s 内缓存命中直接用；否则现测（≤1s）。
pub fn proxy_ok(core: &Core, proxy: &str) -> bool {
    if proxy.trim().is_empty() {
        return true;
    }
    {
        let g = core.probe_cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, v)) = g.as_ref() {
            if at.elapsed() < PROBE_TTL {
                return v
                    .pointer("/proxy/ok")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(true);
            }
        }
    }
    preflight(proxy).0
}

/// `yt_kernel_info`：`{ version, contract, ops, events }`（恒有 `contract: "1.0"`）。
pub fn kernel_info() -> Value {
    nemo_kernel::kernel_info()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_host_port_parses() {
        assert_eq!(proxy_host_port("http://127.0.0.1:7890"), Some(("127.0.0.1".into(), 7890)));
        assert_eq!(proxy_host_port("http://127.0.0.1:7890/"), Some(("127.0.0.1".into(), 7890)));
        assert_eq!(proxy_host_port("https://proxy.example.com"), Some(("proxy.example.com".into(), 443)));
        assert_eq!(proxy_host_port("http://proxy.example.com"), Some(("proxy.example.com".into(), 80)));
        assert_eq!(proxy_host_port("http://user:pass@10.0.0.2:8080/path?x=1"), Some(("10.0.0.2".into(), 8080)));
        assert_eq!(proxy_host_port("[::1]:7890"), Some(("::1".into(), 7890)));
        assert_eq!(proxy_host_port("http://[::1]:7890"), Some(("::1".into(), 7890)));
        assert_eq!(proxy_host_port("[::1]"), Some(("::1".into(), 80)));
        assert_eq!(proxy_host_port(""), None);
        assert_eq!(proxy_host_port("   "), None);
        assert_eq!(proxy_host_port("http://"), None);
        assert_eq!(proxy_host_port("http://127.0.0.1:notaport"), None);
        assert_eq!(proxy_host_port("http://127.0.0.1:0"), None);
        assert_eq!(proxy_host_port("http://:7890"), None);
    }

    #[test]
    fn preflight_empty_and_unreachable() {
        assert_eq!(preflight(""), (true, 0));
        let (ok, ms) = preflight("http://127.0.0.1:1");
        assert!(!ok);
        assert!(ms <= 1200, "preflight must stay within ~1s, took {ms}ms");
        let (ok2, _) = preflight("not a proxy");
        assert!(!ok2);
    }

    #[test]
    fn kernel_info_has_contract() {
        let ki = kernel_info();
        assert_eq!(ki["contract"], "1.0");
        assert_eq!(ki["ops"], 10);
        assert_eq!(ki["events"], 8);
        assert!(ki["version"].as_str().map(|v| !v.is_empty()).unwrap_or(false));
    }

    #[test]
    fn find_ytdlp_respects_configured_path() {
        // 非空但不存在 → 不回退 PATH
        assert!(find_ytdlp("/nonexistent/definitely/not/yt-dlp").is_none());
        // 可执行但不像 yt-dlp（/bin/sh）→ 缺失，不拿去起子进程（P1-7）
        assert!(find_ytdlp("/bin/sh").is_none());

        // 可执行且名字像 yt-dlp → 用它
        let dir = std::env::temp_dir().join(format!("nemotube-probe-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("yt-dlp-fake");
        std::fs::write(&fake, b"#!/bin/sh\necho 2024.08.06\n").unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(
            find_ytdlp(&fake.to_string_lossy()).map(|p| p.to_string_lossy().to_string()),
            Some(fake.to_string_lossy().to_string())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
