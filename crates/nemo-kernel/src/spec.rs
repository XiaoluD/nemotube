//! `MediaSpec` / `PlayerConfig` 与白名单校验（KERNEL-CONTRACT §2 §4）。

use serde::{Deserialize, Serialize};

use crate::contract;

fn default_ytdl() -> bool {
    false
}

/// 一次播放请求。字段顺序/名字 = 契约（`snake_case`）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MediaSpec {
    /// 已由域规范化好的可播地址（http/https）。
    pub url: String,
    /// 透传头（Referer / User-Agent / Cookie 由域决定，内核不解释）。
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    /// 单次 file-local：true 时 loadfile 走 ytdl_hook。
    #[serde(default = "default_ytdl")]
    pub ytdl: bool,
    /// 起播秒（续播）。
    #[serde(default)]
    pub start_at: Option<f64>,
    /// 仅日志用。
    #[serde(default)]
    pub title: Option<String>,
    /// r2 新增：file-local 选项，白名单 4 个 key（`contract::MPV_OPTIONS_ALLOWLIST`）。
    #[serde(default)]
    pub mpv_options: Vec<(String, String)>,
}

impl MediaSpec {
    /// 最常用构造：yt-dlp 路线 / direct 路线都走这里，保证字段齐全。
    pub fn new(url: impl Into<String>, ytdl: bool) -> Self {
        Self {
            url: url.into(),
            headers: Vec::new(),
            ytdl,
            start_at: None,
            title: None,
            mpv_options: Vec::new(),
        }
    }

    /// 契约校验。Err = 人类可读 detail（域映射 `MEDIA_BAD_SPEC`，同打 `[yt] bug bad-spec`）。
    ///
    /// 规则（KERNEL-CONTRACT §4）：
    /// 1. `url` 非空、`http://` / `https://` / `edl://` 开头（r3：`edl://` 只给 direct 引擎把
    ///    adaptiveFormats 的音视频两条直链合成一个虚拟流，见 `docs/ADR-002`）、无空白 / 控制字符；
    /// 2. `mpv_options` key ∈ 白名单；值 ≤ 2048 char、不含 `\n` `\r` NUL；同 key 不重复；
    /// 3. `headers` 名非空、名无 `:` / CR / LF；值无 CR / LF；
    /// 4. `start_at` 有限且 ≥ 0。
    pub fn validate(&self) -> Result<(), String> {
        let url = self.url.trim();
        if url.is_empty() {
            return Err("url is empty".into());
        }
        if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("edl://")) {
            return Err("url must be http(s) or edl".into());
        }
        if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("url contains whitespace/control char".into());
        }

        let mut seen: Vec<&str> = Vec::new();
        for (k, v) in &self.mpv_options {
            if !contract::MPV_OPTIONS_ALLOWLIST.contains(&k.as_str()) {
                return Err(format!("mpv_options key not allowed: {k}"));
            }
            if seen.contains(&k.as_str()) {
                return Err(format!("mpv_options duplicate key: {k}"));
            }
            seen.push(k.as_str());
            let n = v.chars().count();
            if n > contract::LIMITS.mpv_option_value_max_chars {
                return Err(format!("mpv_options value too long: {k} ({n} chars)"));
            }
            if v.chars().any(|c| c == '\n' || c == '\r' || c == '\0') {
                return Err(format!("mpv_options value has control char: {k}"));
            }
        }

        for (name, value) in &self.headers {
            if name.trim().is_empty() {
                return Err("header name is empty".into());
            }
            if name.contains(':') || name.chars().any(|c| c == '\r' || c == '\n') {
                return Err(format!("header name invalid: {name}"));
            }
            if value.chars().any(|c| c == '\r' || c == '\n') {
                return Err(format!("header value has CR/LF: {name}"));
            }
        }

        if let Some(t) = self.start_at {
            if !t.is_finite() || t < 0.0 {
                return Err("start_at must be finite and >= 0".into());
            }
        }
        Ok(())
    }

    /// 是否含 `http-proxy`（契约 §4 规则 4：ytdl 路线下必须同时给 `ytdl-raw-options` 含 `proxy=`，由域保证）。
    pub fn has_proxy_option(&self) -> bool {
        self.mpv_options.iter().any(|(k, _)| k == "http-proxy")
    }

    /// 红线自检（域层闸门用）：`ytdl=true` 且给 `http-proxy` ⇒ `ytdl-raw-options` 必须含 `proxy=`。
    pub fn proxy_pairing_ok(&self) -> bool {
        if !self.ytdl || !self.has_proxy_option() {
            return true;
        }
        self.mpv_options
            .iter()
            .any(|(k, v)| k == "ytdl-raw-options" && v.split(',').any(|p| p.starts_with("proxy=")))
    }
}

/// 启动配置（生命周期 `init(PlayerConfig)` 用；不含 proxy——代理是每次播放的参数）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlayerConfig {
    pub hwdec: String,
    pub max_height: Option<u32>,
    pub volume: f64,
    pub cache_secs: u32,
}

impl Default for PlayerConfig {
    fn default() -> Self {
        Self {
            hwdec: "auto-safe".into(),
            max_height: Some(1080),
            volume: 80.0,
            cache_secs: 10,
        }
    }
}

/// `set_option` 校验（白名单与 `mpv_options` 无关）。
pub fn validate_set_option(key: &str, value: &str) -> Result<(), String> {
    if !contract::SET_OPTION_ALLOWLIST.contains(&key) {
        return Err(format!("set_option key not allowed: {key}"));
    }
    if value.chars().count() > contract::LIMITS.mpv_option_value_max_chars {
        return Err(format!("set_option value too long: {key}"));
    }
    if value.chars().any(|c| c == '\n' || c == '\r' || c == '\0') {
        return Err(format!("set_option value has control char: {key}"));
    }
    Ok(())
}
