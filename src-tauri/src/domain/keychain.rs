//! YouTube OAuth 凭据的 macOS Keychain 存取（`DATA-MODEL.md` · Keychain 键约定：
//! service `top.wusi321.nemotube.youtube` / account `oauth`）。
//!
//! - 凭据只存 Keychain，**不落任何 JSON**；`settings.tube.account` 只放非敏感的资料字段。
//! - 写入走 `security -i` 经 **stdin** 传密文（不进 argv / 不进进程列表）；
//!   `-w` 的值是 base64(JSON)，只有 `[A-Za-z0-9+/=]`，无需引号转义。
//! - 读取用 `security find-generic-password -w`（argv 只有 service / account，无密文）。
//! - 不引 `keyring` crate（ENGINE.md §7 依赖预算）。

use std::io::Write;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::domain::b64;

pub const SERVICE: &str = "top.wusi321.nemotube.youtube";
pub const ACCOUNT: &str = "oauth";

const SECURITY: &str = "/usr/bin/security";

/// Keychain 里的凭据（JSON 序列化后 base64 写入）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct YtTokens {
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    /// access token 到期时刻（UTC 秒）。
    #[serde(default)]
    pub expires_at: i64,
    /// 设备码登录时生成的 device id（UUID v4）。
    #[serde(default)]
    pub device_id: String,
}

impl YtTokens {
    pub fn has_credential(&self) -> bool {
        !self.refresh_token.trim().is_empty() || !self.access_token.trim().is_empty()
    }
}

/// 读凭据：没有 / 解不开 → `None`（不报错；等价未登录）。
#[cfg(not(target_os = "windows"))]
pub fn load() -> Option<YtTokens> {
    let out = Command::new(SECURITY)
        .args(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw.is_empty() {
        return None;
    }
    let bytes = b64::decode(&raw)?;
    serde_json::from_slice::<YtTokens>(&bytes).ok()
}

/// 写凭据（覆盖已有条目）。
#[cfg(not(target_os = "windows"))]
pub fn save(tokens: &YtTokens) -> Result<(), String> {
    let json = serde_json::to_string(tokens).map_err(|e| e.to_string())?;
    let secret = b64::encode(json.as_bytes());
    let line = format!("add-generic-password -U -s {SERVICE} -a {ACCOUNT} -w {secret}\n");
    let mut child = Command::new(SECURITY)
        .arg("-i")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("security spawn failed: {e}"))?;
    if let Some(mut sin) = child.stdin.take() {
        let _ = sin.write_all(line.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "security add failed (exit {}): {}",
            out.status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// 删凭据；本来就没有 → `Ok(())`（幂等）。
#[cfg(not(target_os = "windows"))]
pub fn clear() -> Result<(), String> {
    let out = Command::new(SECURITY)
        .args(["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT])
        .output()
        .map_err(|e| format!("security spawn failed: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    // 44 = errSecItemNotFound；老版本文案 "could not be found"
    if out.status.code() == Some(44) || stderr.contains("could not be found") {
        Ok(())
    } else {
        Err(format!("security delete failed: {}", stderr.trim()))
    }
}

// ---------------------------------------------------------------------------
// Windows 后端：DPAPI（CurrentUser 范围）加密后落 `<data_root>/yt-oauth.bin`
// ---------------------------------------------------------------------------
//
// 不引 crate：借系统自带 Windows PowerShell 5.1 的 `System.Security.Cryptography.ProtectedData`
// （`Add-Type -AssemblyName System.Security`）。密钥由 Windows 按当前登录用户派生，拷走文件也解不开；
// 同样只存密文不落明文 JSON。字符串全为 base64（`[A-Za-z0-9+/=]`），经 stdin 传递避免命令行转义。

/// DPAPI 密文文件名（位于 `<data_root>` 下）。
pub const DPAPI_FILE: &str = "yt-oauth.bin";

#[cfg(target_os = "windows")]
fn dpapi_path() -> std::path::PathBuf {
    crate::store::data_root().join(DPAPI_FILE)
}

#[cfg(target_os = "windows")]
fn ps_quote(s: &str) -> String {
    s.replace('\'', "''")
}

/// 读凭据（Windows / DPAPI）：没有 / 解不开 → `None`（等价未登录）。
#[cfg(target_os = "windows")]
pub fn load() -> Option<YtTokens> {
    let path = dpapi_path();
    if !path.exists() {
        return None;
    }
    let script = format!(
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; \
         $b=[Convert]::FromBase64String(([IO.File]::ReadAllText('{}')).Trim()); \
         $p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); \
         [Console]::Out.Write([Text.Encoding]::UTF8.GetString($p))",
        ps_quote(&path.to_string_lossy())
    );
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    serde_json::from_slice::<YtTokens>(&out.stdout).ok()
}

/// 写凭据（Windows / DPAPI）：明文 JSON 经 stdin 交给 PowerShell 加密后写盘。
#[cfg(target_os = "windows")]
pub fn save(tokens: &YtTokens) -> Result<(), String> {
    let json = serde_json::to_string(tokens).map_err(|e| e.to_string())?;
    let path = dpapi_path();
    let script = format!(
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; \
         $t=[Console]::In.ReadToEnd(); \
         $e=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t),$null,'CurrentUser'); \
         [IO.File]::WriteAllText('{}',[Convert]::ToBase64String($e))",
        ps_quote(&path.to_string_lossy())
    );
    let mut child = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("powershell spawn failed: {e}"))?;
    if let Some(mut sin) = child.stdin.take() {
        let _ = sin.write_all(json.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "dpapi save failed (exit {}): {}",
            out.status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// 删凭据（Windows / DPAPI）；本来就没有 → `Ok(())`（幂等）。
#[cfg(target_os = "windows")]
pub fn clear() -> Result<(), String> {
    match std::fs::remove_file(dpapi_path()) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("dpapi remove failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_json_roundtrip() {
        let t = YtTokens {
            access_token: "ya29.a".into(),
            refresh_token: "1//0g".into(),
            expires_at: 1_700_000_000,
            device_id: "uuid".into(),
        };
        let json = serde_json::to_string(&t).unwrap();
        let b64s = b64::encode(json.as_bytes());
        let back: YtTokens = serde_json::from_slice(&b64::decode(&b64s).unwrap()).unwrap();
        assert_eq!(back, t);
        assert!(t.has_credential());
        assert!(!YtTokens::default().has_credential());
        // 缺字段容错（前向兼容：以后加字段不炸旧凭据）
        let partial: YtTokens = serde_json::from_str(r#"{"refresh_token":"r"}"#).unwrap();
        assert_eq!(partial.refresh_token, "r");
        assert_eq!(partial.expires_at, 0);
    }
}
