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
