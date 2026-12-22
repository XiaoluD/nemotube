//! 落盘与 IPC 数据结构（`docs/DATA-MODEL.md` v1 + `docs/IPC.md` v1.2）。
//!
//! 约定：
//! - 字段名全部 `snake_case`；与 `docs/fixtures/*.json` 逐字对齐；
//! - 未知字段原样保留（`#[serde(flatten)] extra`）；
//! - 缺失字段按 DATA-MODEL 的「默认」列补齐（向后兼容）。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const SCHEMA_VERSION: i64 = 1;

pub fn default_schema_version() -> i64 {
    SCHEMA_VERSION
}

fn default_true() -> bool {
    true
}

/// 扩展字段袋：未知键原样保留（前向兼容）。
pub type Extra = Map<String, Value>;

// ---------------------------------------------------------------------------
// library.json
// ---------------------------------------------------------------------------

/// 订阅源（`library.sources[]`，≤200 条）。
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Source {
    pub id: String,
    /// `channel` | `playlist`
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub added_at: i64,
    #[serde(default)]
    pub last_refresh: Option<i64>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// 视频元数据（`library.videos[vid]`，≤20000 条）。
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Video {
    pub vid: String,
    #[serde(default)]
    pub src: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub dur: i64,
    /// JSON 键名是 `pub`（Rust 关键字 → 字段名 `published`）。
    #[serde(rename = "pub", default)]
    pub published: i64,
    #[serde(default)]
    pub thumb: Option<String>,
    #[serde(default)]
    pub live: bool,
    #[serde(default)]
    pub index: i64,
    #[serde(default)]
    pub view_count: Option<i64>,
    #[serde(default = "default_true")]
    pub unread: bool,
    #[serde(default)]
    pub gone: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Video {
    /// 新建一条来自清单（yt-dlp）的条目。`src`/`index`/`unread` 由调用方按源类型填。
    pub fn from_entry(vid: &str, src: &str, kind: &str) -> Self {
        Video {
            vid: vid.to_string(),
            src: src.to_string(),
            unread: kind != "playlist",
            ..Video::default()
        }
    }
}

/// `library.json` v1。
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Library {
    #[serde(default = "default_schema_version")]
    pub schema_version: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub sources: Vec<Source>,
    #[serde(default)]
    pub videos: BTreeMap<String, Video>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for Library {
    fn default() -> Self {
        Library {
            schema_version: SCHEMA_VERSION,
            updated_at: 0,
            sources: Vec::new(),
            videos: BTreeMap::new(),
            extra: Extra::new(),
        }
    }
}

impl Library {
    /// 载入后的轻量规范化：`schema_version` 补齐、`videos[vid].vid` 与键一致。
    pub fn normalize(&mut self) {
        self.schema_version = SCHEMA_VERSION;
        for (k, v) in self.videos.iter_mut() {
            if v.vid.is_empty() {
                v.vid = k.clone();
            }
        }
    }

    pub fn find_source(&self, id: &str) -> Option<&Source> {
        self.sources.iter().find(|s| s.id == id)
    }

    pub fn find_source_by_url(&self, url: &str) -> Option<&Source> {
        self.sources.iter().find(|s| s.url == url)
    }
}

// ---------------------------------------------------------------------------
// history.json
// ---------------------------------------------------------------------------

/// 历史条目（一 vid 一条；出参可带关联的 `video`）。
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct HistoryItem {
    pub vid: String,
    #[serde(default)]
    pub watched_s: i64,
    #[serde(default)]
    pub dur: i64,
    #[serde(default)]
    pub at: i64,
    /// 只在 `yt_history_list` 出参里出现（从 library 关联，gone 也返回）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<Video>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HistoryFile {
    #[serde(default = "default_schema_version")]
    pub schema_version: i64,
    #[serde(default)]
    pub items: Vec<HistoryItem>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for HistoryFile {
    fn default() -> Self {
        HistoryFile {
            schema_version: SCHEMA_VERSION,
            items: Vec::new(),
            extra: Extra::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// favorites.json
// ---------------------------------------------------------------------------

/// 收藏条目（出参可带关联的 `video`）。
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct FavItem {
    pub vid: String,
    #[serde(default)]
    pub added_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<Video>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FavoritesFile {
    #[serde(default = "default_schema_version")]
    pub schema_version: i64,
    #[serde(default)]
    pub items: Vec<FavItem>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for FavoritesFile {
    fn default() -> Self {
        FavoritesFile {
            schema_version: SCHEMA_VERSION,
            items: Vec::new(),
            extra: Extra::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// cache/enhance/<vid>.json（DATA-MODEL §6 / fixture enhance.json）
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct SkipSegment {
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub s: f64,
    #[serde(default)]
    pub e: f64,
    #[serde(default)]
    pub uuid: String,
    #[serde(default)]
    pub action: String,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct DeArrowTitle {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub locked: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct DeArrowThumb {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub orig: f64,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct DeArrow {
    #[serde(default)]
    pub titles: Vec<DeArrowTitle>,
    #[serde(default)]
    pub thumbs: Vec<DeArrowThumb>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EnhanceCache {
    #[serde(default = "default_schema_version")]
    pub schema_version: i64,
    #[serde(default)]
    pub vid: String,
    #[serde(default)]
    pub fetched_at: i64,
    #[serde(default)]
    pub sb: Vec<SkipSegment>,
    #[serde(default)]
    pub da: DeArrow,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for EnhanceCache {
    fn default() -> Self {
        EnhanceCache {
            schema_version: SCHEMA_VERSION,
            vid: String::new(),
            fetched_at: 0,
            sb: Vec::new(),
            da: DeArrow::default(),
            extra: Extra::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// 评论（IPC.md §2 H · 只读；M1 占位，M3.6 由 nemo-yt 引擎填充）
// ---------------------------------------------------------------------------

#[allow(dead_code)] // 契约形状：M3.6 评论引擎用
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Comment {
    pub cid: String,
    #[serde(default)]
    pub author: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub likes: i64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub hearted: bool,
    #[serde(default)]
    pub published_at: i64,
    #[serde(default)]
    pub replies_preview: Vec<Comment>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixtures_roundtrip() {
        // golden fixtures：反序列化 → 再序列化 = 等价 JSON（键序忽略）
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("docs")
            .join("fixtures");
        let lib_raw = std::fs::read_to_string(root.join("library.json")).unwrap();
        let lib: Library = serde_json::from_str(&lib_raw).unwrap();
        let lib_json: Value = serde_json::to_value(&lib).unwrap();
        assert_eq!(lib_json, serde_json::from_str::<Value>(&lib_raw).unwrap());
        assert_eq!(lib.videos.len(), 1);
        let v = lib.videos.get("dQw4w9WgXcQ").unwrap();
        assert_eq!(v.published, 1734400000);
        assert_eq!(v.view_count, Some(81000));
        assert!(v.unread);

        let hist_raw = std::fs::read_to_string(root.join("history.json")).unwrap();
        let hist: HistoryFile = serde_json::from_str(&hist_raw).unwrap();
        assert_eq!(serde_json::to_value(&hist).unwrap(), serde_json::from_str::<Value>(&hist_raw).unwrap());
        assert!(hist.items[0].video.is_none());

        let fav_raw = std::fs::read_to_string(root.join("favorites.json")).unwrap();
        let fav: FavoritesFile = serde_json::from_str(&fav_raw).unwrap();
        assert_eq!(serde_json::to_value(&fav).unwrap(), serde_json::from_str::<Value>(&fav_raw).unwrap());

        let enh_raw = std::fs::read_to_string(root.join("enhance.json")).unwrap();
        let enh: EnhanceCache = serde_json::from_str(&enh_raw).unwrap();
        assert_eq!(serde_json::to_value(&enh).unwrap(), serde_json::from_str::<Value>(&enh_raw).unwrap());
    }

    #[test]
    fn unknown_fields_survive_and_defaults_apply() {
        let raw = r#"{"schema_version":1,"sources":[],"videos":{"abcdefghijk":{"vid":"abcdefghijk","title":"t","future_field":42}},"future_top":{"a":1}}"#;
        let lib: Library = serde_json::from_str(raw).unwrap();
        let v = lib.videos.get("abcdefghijk").unwrap();
        assert!(v.unread, "unread defaults to true");
        assert_eq!(v.dur, 0);
        assert_eq!(v.extra.get("future_field"), Some(&json_num(42)));
        let out = serde_json::to_value(&lib).unwrap();
        assert_eq!(out["future_top"]["a"], 1);
        assert_eq!(out["videos"]["abcdefghijk"]["future_field"], 42);
    }

    fn json_num(n: i64) -> Value {
        Value::from(n)
    }
}
