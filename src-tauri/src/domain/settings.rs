//! `settings.json`（DATA-MODEL §2）：默认值、深合并、`yt_settings_set` 的浅合并 + rejected 逻辑、`yt_set_app_icon`。
//!
//! 口径（IPC.md #4）：
//! - `patch` 浅合并一层；未知 / 非法字段**不写**，键名进 `rejected`（不报错、不崩溃）；
//! - `section` 仅 `shell` / `tube`（其它 / `live` → 不写，回 `rejected:["live"]` / `rejected:["<section>"]`）；
//! - `tube.account` 只由账号域命令写：patch 里出现 `account` 一律 `rejected:["account"]`；
//! - 写盘后若改了 `proxy` / `ytdlp_path` → 清 probe 缓存 + 复测 + emit `yt-probe-changed`。

use std::path::Path;

use serde_json::{json, Map, Value};

use crate::domain::probe;
use crate::error::AppError;
use crate::state::{settings_lock, Core};
use crate::store;

pub const SHELL_KEYS: [&str; 4] = ["skin", "theme", "layout", "app_icon"];
pub const SKINS: [&str; 5] = ["default", "graphite", "paper", "celadon", "indigo"];
pub const THEMES: [&str; 3] = ["light", "dark", "system"];
/// 布局轴 canonical 值域（UI-CONTRACT §6：上游 `native` 已改名 `classic`，不补 `tv`）。
/// 旧 settings.json 里的 `"native"` 在读取时由 [`migrate_legacy_layout`] 归一成 `"classic"`（不再接受写入）。
pub const LAYOUTS: [&str; 3] = ["classic", "focus", "cinema"];
pub const APP_ICONS: [&str; 4] = ["pipe-n", "fast-forward", "collide", "bookmark"];
pub const MAX_HEIGHTS: [i64; 6] = [0, 480, 720, 1080, 1440, 2160];
pub const ENGINES: [&str; 2] = ["ytdlp", "direct"];
pub const VIEW_MODES: [&str; 2] = ["list", "grid"];
pub const SB_CATEGORIES: [&str; 6] = [
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "music_offtopic",
];

/// 默认 `settings.json`（= `docs/fixtures/settings.json`）。
pub fn default_settings() -> Value {
    json!({
        "schema_version": 1,
        "shell": {
            "skin": "default",
            "theme": "system",
            "layout": "classic",
            "app_icon": "pipe-n"
        },
        "tube": {
            "proxy": "",
            "ytdlp_path": "",
            "max_height": 1080,
            "volume": 80,
            "autoplay_next": true,
            "auto_sub": false,
            "sub_lang": "zh-Hans,zh,en",
            "engine": "ytdlp",
            "account": default_account(),
            "ui": { "view_mode": "list" },
            "ai": { "base_url": "", "model": "", "api_key_ref": "keychain" },
            "enhance": {
                "sponsorblock": {
                    "enabled": true,
                    "privacy_hash": true,
                    "categories": ["sponsor", "selfpromo", "interaction", "intro", "outro", "music_offtopic"]
                },
                "dearrow": { "enabled": true, "titles": true, "thumbs": true }
            }
        }
    })
}

/// `tube.account` 五字段默认值（`""` / `false`；键恒在）。
pub fn default_account() -> Value {
    json!({
        "account_id": "",
        "name": "",
        "avatar": "",
        "sync_subs": false,
        "sync_history": false
    })
}

/// `src` 并入 `dst`：两边都是对象则递归并（`src` 有的键覆盖 `dst`，`dst` 独有键保留）。
fn merge_over(dst: &mut Value, src: Value) {
    match (dst, src) {
        (Value::Object(d), Value::Object(s)) => {
            for (k, v) in s {
                match d.get_mut(&k) {
                    Some(dv) if dv.is_object() && v.is_object() => merge_over(dv, v),
                    _ => {
                        d.insert(k, v);
                    }
                }
            }
        }
        (dst, src) => *dst = src,
    }
}

/// 载入的 settings 与默认值合并：缺键补默认、**非法值回默认**、未知键保留、`schema_version` 恒 1、
/// `shell` / `tube` 恒为对象。
///
/// 为什么要校验（P1-8）：手改 `settings.json` 绕过了 `yt_settings_set` 的键表 —— `proxy` 里带逗号
/// 能往 `ytdl-raw-options` 多塞一个 `k=v`；`ytdlp_path` 写成任意可执行文件会被拿去起子进程。
/// 这里按「与 [`apply_patch`] 同一套键表」把非法值清回默认（load 期只做类型/区间/名字校验，
/// 不做 fs / `--version` 探活 —— 那两道在 `yt_settings_set` 走 `apply_patch` 时做）。
pub fn with_defaults(raw: Value) -> Value {
    let mut out = default_settings();
    if raw.is_object() {
        merge_over(&mut out, raw);
    }
    let defaults = default_settings();
    if let Some(o) = out.as_object_mut() {
        o.insert("schema_version".to_string(), json!(1));
        for sec in ["shell", "tube"] {
            if !o.get(sec).map(|v| v.is_object()).unwrap_or(false) {
                o.insert(sec.to_string(), defaults[sec].clone());
            }
        }
        // tube 下的 account 不能是空/非对象（防手改）
        let account_ok = o
            .get("tube")
            .and_then(|t| t.get("account"))
            .map(|a| a.is_object())
            .unwrap_or(false);
        if !account_ok {
            if let Some(tube) = o.get_mut("tube").and_then(|t| t.as_object_mut()) {
                tube.insert("account".to_string(), default_account());
            }
        }
    }
    // 旧档兼容：`shell.layout == "native"` → `"classic"`（必须在 sanitize_known 之前，否则会被当非法值回默认）
    let _ = migrate_legacy_layout(&mut out);
    sanitize_known(&mut out);
    out
}

/// 旧档迁移（UI-CONTRACT §6）：小丑鱼旧名 `shell.layout = "native"` 与 `classic` 同义 → 就地归一成 canonical `"classic"`。
/// 只认顶层 `shell.layout`；其它未知键 / 未知值不碰（未知值仍走 [`sanitize_known`] 回默认）。
/// 返回是否发生了迁移（[`store::load_or_create_settings`] 据此把 canonical 写回磁盘）。
pub fn migrate_legacy_layout(v: &mut Value) -> bool {
    let Some(shell) = v.get_mut("shell").and_then(|s| s.as_object_mut()) else {
        return false;
    };
    if shell.get("layout").and_then(Value::as_str) == Some("native") {
        shell.insert("layout".to_string(), json!("classic"));
        true
    } else {
        false
    }
}

/// 两个 JSON 值是不是同一「种类」（对象/数组/字符串/布尔/数字/null）。
fn same_kind(a: &Value, b: &Value) -> bool {
    matches!(
        (a, b),
        (Value::String(_), Value::String(_))
            | (Value::Bool(_), Value::Bool(_))
            | (Value::Number(_), Value::Number(_))
            | (Value::Array(_), Value::Array(_))
            | (Value::Object(_), Value::Object(_))
            | (Value::Null, Value::Null)
    )
}

/// `tube` 的已知键（键表；`account` 只由账号域写，见 `apply_patch`）。
pub const TUBE_KEYS: [&str; 12] = [
    "proxy",
    "ytdlp_path",
    "max_height",
    "volume",
    "autoplay_next",
    "auto_sub",
    "sub_lang",
    "engine",
    "ui",
    "ai",
    "enhance",
    "account",
];

/// 用 `apply_patch` 的同一套键表清洗已合并的 settings：非法值回默认，未知键（含嵌套的）保留。
fn sanitize_known(out: &mut Value) {
    // load 期不做 fs / 子进程探活：`is_exec` 恒 true、`--version` 恒空 → 只走名字 / 类型 / 区间校验
    let is_exec = |_: &str| true;
    let version = |_: &str| String::new();
    for section in ["shell", "tube"] {
        let Some(sec_obj) = out.get(section).and_then(|v| v.as_object()) else {
            continue;
        };
        // 只拿已知键当 patch（未知键不进 patch → 不会被 apply_patch 当成 rejected 丢掉）
        let mut patch = Map::new();
        for (k, v) in sec_obj {
            let known = if section == "shell" {
                SHELL_KEYS.contains(&k.as_str())
            } else {
                TUBE_KEYS.contains(&k.as_str()) && k.as_str() != "account"
            };
            if known {
                patch.insert(k.clone(), v.clone());
            }
        }
        // 以默认值为底跑一遍键表：校验不过的键留在默认值上
        let mut probe_doc = default_settings();
        let (rejected, _changed) = apply_patch(&mut probe_doc, section, &patch, &is_exec, &version);
        let Some(src) = probe_doc.get(section).and_then(|v| v.as_object()) else {
            continue;
        };
        let Some(dst) = out.get_mut(section).and_then(|v| v.as_object_mut()) else {
            continue;
        };
        for (k, clean) in src {
            let bad = rejected.iter().any(|r| r == k || r.starts_with(&format!("{k}.")));
            let kind_ok = dst.get(k).map(|v| same_kind(v, clean)).unwrap_or(false);
            if !bad && kind_ok {
                continue; // 合法：原值就是清洗后的值
            }
            if clean.is_object() {
                // 嵌套对象：以清洗后的为准，把未知子键（含多层嵌套）补回去（未知键保留）
                let mut merged = clean.clone();
                if let Some(existing) = dst.get(k) {
                    merge_unknown(&mut merged, existing);
                }
                dst.insert(k.clone(), merged);
            } else {
                dst.insert(k.clone(), clean.clone());
            }
        }
    }
    sanitize_account(out);
}

/// 把 `dst` 里 `clean` 没有的键（递归进对象）补进 `clean`：未知键（含多层嵌套）保留。
fn merge_unknown(clean: &mut Value, dst: &Value) {
    if let (Value::Object(c), Value::Object(d)) = (clean, dst) {
        for (k, v) in d {
            match c.get_mut(k) {
                Some(cv) => merge_unknown(cv, v),
                None => {
                    c.insert(k.clone(), v.clone());
                }
            }
        }
    }
}

/// `tube.account` 五字段的类型校验（手改 JSON 把 `sync_subs` 写成 `"yes"` 不该传染到账号域）。
fn sanitize_account(out: &mut Value) {
    let dflt = default_account();
    let Some(acct) = out
        .get_mut("tube")
        .and_then(|t| t.as_object_mut())
        .and_then(|t| t.get_mut("account"))
        .and_then(|a| a.as_object_mut())
    else {
        return;
    };
    if let Some(d) = dflt.as_object() {
        for (k, dv) in d {
            let ok = acct.get(k).map(|v| same_kind(v, dv)).unwrap_or(false);
            if !ok {
                acct.insert(k.clone(), dv.clone());
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 字段校验（纯函数）
// ---------------------------------------------------------------------------

fn as_int(v: &Value) -> Option<i64> {
    if let Some(i) = v.as_i64() {
        return Some(i);
    }
    if let Some(f) = v.as_f64() {
        if f.is_finite() && f.fract() == 0.0 {
            return Some(f as i64);
        }
    }
    None
}

/// `proxy`：空 = 直连；非空须 `http://` / `https://` 开头、无空白/控制符/逗号（逗号是 mpv `ytdl-raw-options` 分隔符），
/// 且能解析出 host[:port]。
pub fn valid_proxy(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    let t = s.trim();
    if t.is_empty() {
        return Some(String::new());
    }
    if t.len() > 2048 {
        return None;
    }
    let low = t.to_ascii_lowercase();
    if !(low.starts_with("http://") || low.starts_with("https://")) {
        return None;
    }
    if t.chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == ',' || c == ';' || c == '"' || c == '\'')
    {
        return None;
    }
    if probe::proxy_host_port(t).is_none() {
        return None;
    }
    Some(t.to_string())
}

fn valid_shell_value(key: &str, v: &Value) -> Option<Value> {
    let s = v.as_str()?;
    let ok = match key {
        "skin" => SKINS.contains(&s),
        "theme" => THEMES.contains(&s),
        "layout" => LAYOUTS.contains(&s),
        "app_icon" => APP_ICONS.contains(&s),
        _ => false,
    };
    if ok {
        Some(json!(s))
    } else {
        None
    }
}

fn valid_sub_lang(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() || s.len() > 120 {
        return None;
    }
    let mut count = 0usize;
    for tok in s.split(',') {
        if tok.is_empty() || tok.len() > 24 {
            return None;
        }
        if !tok
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return None;
        }
        count += 1;
    }
    if count == 0 || count > 12 {
        return None;
    }
    Some(s.to_string())
}

/// `yt-dlp` 可执行文件的 basename 像不像 yt-dlp（`yt-dlp` / `yt-dlp_macos` / `ytdlp`…）。
pub(crate) fn ytdlp_like_name(path: &str) -> bool {
    let base = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    base.contains("yt-dlp") || base.contains("ytdlp")
}

/// `--version` 的输出像不像 yt-dlp：含 `yt-dlp` 字样，或形如 `2024.08.06`（yt-dlp 的版本号就是日期）。
///
/// `python3 --version` → `Python 3.11.5`、`bash --version` → `GNU bash, version 3.2.57…` 都不匹配。
pub(crate) fn ytdlp_like_version(out: &str) -> bool {
    let first = out.lines().next().unwrap_or("").trim();
    if first.is_empty() {
        return false;
    }
    if first.to_ascii_lowercase().contains("yt-dlp") {
        return true;
    }
    let seg_ok = |s: &str| !s.is_empty() && s.len() <= 8 && s.chars().all(|c| c.is_ascii_digit());
    let mut parts = first.split('.');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some(a), Some(b), Some(c), None) => {
            a.len() == 4 && seg_ok(a) && seg_ok(b) && seg_ok(c)
        }
        _ => false,
    }
}

/// `ytdlp_path` 校验（P1-7 收紧）：
/// - 空 = 走 PATH 查找（合法）；
/// - 非空必须**可执行**，且**像 yt-dlp**：basename 含 `yt-dlp`，或 `--version`（有超时）输出像 yt-dlp。
///
/// 以前只要「可执行」就通过 → 手改 `settings.json` 把 `/bin/sh` 写进去，
/// `yt_search` / `yt_add_source` 就会拿它当 yt-dlp 起子进程。
fn valid_ytdlp_path(
    v: &Value,
    is_exec: &dyn Fn(&str) -> bool,
    version: &dyn Fn(&str) -> String,
) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() {
        return Some(String::new());
    }
    if s.len() > 1024 || s.chars().any(|c| c.is_control()) {
        return None;
    }
    if !is_exec(s) {
        return None;
    }
    if ytdlp_like_name(s) || ytdlp_like_version(&version(s)) {
        Some(s.to_string())
    } else {
        None
    }
}

fn valid_urlish(v: &Value, allow_empty: bool) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() {
        return if allow_empty { Some(String::new()) } else { None };
    }
    if s.len() > 2048 || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let low = s.to_ascii_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") {
        Some(s.to_string())
    } else {
        None
    }
}

fn valid_model(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.len() > 200 || s.chars().any(|c| c.is_control()) {
        return None;
    }
    Some(s.to_string())
}

fn merge_ui(existing: &Value, patch: &Value, rejected: &mut Vec<String>) -> Option<Value> {
    let Some(p) = patch.as_object() else {
        rejected.push("ui".to_string());
        return None;
    };
    let mut out = existing.as_object().cloned().unwrap_or_default();
    let mut changed = false;
    for (k, v) in p {
        match k.as_str() {
            "view_mode" => match v.as_str() {
                Some(s) if VIEW_MODES.contains(&s) => {
                    out.insert(k.clone(), json!(s));
                    changed = true;
                }
                _ => rejected.push("ui.view_mode".to_string()),
            },
            other => rejected.push(format!("ui.{other}")),
        }
    }
    if changed {
        Some(Value::Object(out))
    } else {
        None
    }
}

fn merge_ai(existing: &Value, patch: &Value, rejected: &mut Vec<String>) -> Option<Value> {
    let Some(p) = patch.as_object() else {
        rejected.push("ai".to_string());
        return None;
    };
    let mut out = existing.as_object().cloned().unwrap_or_default();
    let mut changed = false;
    for (k, v) in p {
        match k.as_str() {
            "base_url" => match valid_urlish(v, true) {
                Some(s) => {
                    out.insert(k.clone(), json!(s));
                    changed = true;
                }
                None => rejected.push("ai.base_url".to_string()),
            },
            "model" => match valid_model(v) {
                Some(s) => {
                    out.insert(k.clone(), json!(s));
                    changed = true;
                }
                None => rejected.push("ai.model".to_string()),
            },
            "api_key_ref" => match v.as_str() {
                // 只接受引用名；key 本体不许进 settings.json（DATA-MODEL §2）
                Some("keychain") => {
                    out.insert(k.clone(), json!("keychain"));
                    changed = true;
                }
                _ => rejected.push("ai.api_key_ref".to_string()),
            },
            other => rejected.push(format!("ai.{other}")),
        }
    }
    if changed {
        Some(Value::Object(out))
    } else {
        None
    }
}

fn merge_enhance(existing: &Value, patch: &Value, rejected: &mut Vec<String>) -> Option<Value> {
    let Some(p) = patch.as_object() else {
        rejected.push("enhance".to_string());
        return None;
    };
    let mut out = existing.as_object().cloned().unwrap_or_default();
    let mut changed = false;

    for (k, v) in p {
        match k.as_str() {
            "sponsorblock" => {
                let Some(sp) = v.as_object() else {
                    rejected.push("enhance.sponsorblock".to_string());
                    continue;
                };
                let mut sb = out
                    .get("sponsorblock")
                    .and_then(|x| x.as_object())
                    .cloned()
                    .unwrap_or_default();
                for (sk, sv) in sp {
                    match sk.as_str() {
                        "enabled" | "privacy_hash" => match sv.as_bool() {
                            Some(b) => {
                                sb.insert(sk.clone(), json!(b));
                                changed = true;
                            }
                            None => rejected.push(format!("enhance.sponsorblock.{sk}")),
                        },
                        "categories" => {
                            let ok = sv.as_array().map(|arr| {
                                arr.len() <= SB_CATEGORIES.len()
                                    && arr.iter().all(|c| {
                                        c.as_str().map(|s| SB_CATEGORIES.contains(&s)).unwrap_or(false)
                                    })
                            });
                            match ok {
                                Some(true) => {
                                    let cats: Vec<Value> = sv
                                        .as_array()
                                        .unwrap()
                                        .iter()
                                        .map(|c| json!(c.as_str().unwrap_or("")))
                                        .collect();
                                    sb.insert("categories".to_string(), Value::Array(cats));
                                    changed = true;
                                }
                                _ => rejected.push("enhance.sponsorblock.categories".to_string()),
                            }
                        }
                        other => rejected.push(format!("enhance.sponsorblock.{other}")),
                    }
                }
                out.insert("sponsorblock".to_string(), Value::Object(sb));
            }
            "dearrow" => {
                let Some(dp) = v.as_object() else {
                    rejected.push("enhance.dearrow".to_string());
                    continue;
                };
                let mut da = out
                    .get("dearrow")
                    .and_then(|x| x.as_object())
                    .cloned()
                    .unwrap_or_default();
                for (dk, dv) in dp {
                    match dk.as_str() {
                        "enabled" | "titles" | "thumbs" => match dv.as_bool() {
                            Some(b) => {
                                da.insert(dk.clone(), json!(b));
                                changed = true;
                            }
                            None => rejected.push(format!("enhance.dearrow.{dk}")),
                        },
                        other => rejected.push(format!("enhance.dearrow.{other}")),
                    }
                }
                out.insert("dearrow".to_string(), Value::Object(da));
            }
            other => rejected.push(format!("enhance.{other}")),
        }
    }
    if changed {
        Some(Value::Object(out))
    } else {
        None
    }
}

/// 纯函数：把 `patch` 校验后写入 `settings`（就地，调用方先 clone）。
///
/// 返回 `(rejected, changed)`：`rejected` = 未写入的键名（含嵌套键的 dotted 名）；`changed` = 实际变化的 section 内键名。
pub fn apply_patch(
    settings: &mut Value,
    section: &str,
    patch: &Map<String, Value>,
    is_exec: &dyn Fn(&str) -> bool,
    version: &dyn Fn(&str) -> String,
) -> (Vec<String>, Vec<String>) {
    let mut rejected: Vec<String> = Vec::new();
    let mut changed: Vec<String> = Vec::new();

    if section != "shell" && section != "tube" {
        rejected.push(section.to_string());
        return (rejected, changed);
    }
    let Some(sec_obj) = settings.get_mut(section).and_then(|v| v.as_object_mut()) else {
        rejected.push(section.to_string());
        return (rejected, changed);
    };

    for (k, v) in patch {
        let before = sec_obj.get(k).cloned();
        match section {
            "shell" => {
                if !SHELL_KEYS.contains(&k.as_str()) {
                    rejected.push(k.clone());
                    continue;
                }
                match valid_shell_value(k, v) {
                    Some(nv) => {
                        if before.as_ref() != Some(&nv) {
                            sec_obj.insert(k.clone(), nv);
                            changed.push(k.clone());
                        }
                    }
                    None => rejected.push(k.clone()),
                }
            }
            "tube" => {
                let new_val: Option<Value> = match k.as_str() {
                    // account 只由账号域命令写（防手改 JSON 冒充登录态）
                    "account" => {
                        rejected.push("account".to_string());
                        None
                    }
                    "proxy" => valid_proxy(v).map(|s| json!(s)),
                    "ytdlp_path" => valid_ytdlp_path(v, is_exec, version).map(|s| json!(s)),
                    "max_height" => as_int(v)
                        .filter(|h| MAX_HEIGHTS.contains(h))
                        .map(|h| json!(h)),
                    "volume" => as_int(v).filter(|x| (0..=100).contains(x)).map(|x| json!(x)),
                    "autoplay_next" | "auto_sub" => v.as_bool().map(|b| json!(b)),
                    "sub_lang" => valid_sub_lang(v).map(|s| json!(s)),
                    "engine" => v
                        .as_str()
                        .filter(|s| ENGINES.contains(s))
                        .map(|s| json!(s)),
                    "ui" => merge_ui(before.as_ref().unwrap_or(&Value::Null), v, &mut rejected),
                    "ai" => merge_ai(before.as_ref().unwrap_or(&Value::Null), v, &mut rejected),
                    "enhance" => {
                        merge_enhance(before.as_ref().unwrap_or(&Value::Null), v, &mut rejected)
                    }
                    _ => {
                        rejected.push(k.clone());
                        None
                    }
                };
                match new_val {
                    Some(nv) => {
                        if before.as_ref() != Some(&nv) {
                            sec_obj.insert(k.clone(), nv);
                            changed.push(k.clone());
                        }
                    }
                    None => {
                        // account / ui / ai / enhance 自行把键名（或 dotted 子键）记进 rejected；
                        // 其余标量字段校验不过 → 把顶层键名列进 rejected。
                        if !matches!(k.as_str(), "account" | "ui" | "ai" | "enhance") {
                            rejected.push(k.clone());
                        }
                    }
                }
            }
            _ => unreachable!(),
        }
    }
    (rejected, changed)
}

// ---------------------------------------------------------------------------
// 命令实现
// ---------------------------------------------------------------------------

/// `yt_settings_get`：整份 settings（保证 `schema_version:1`、`shell` / `tube` 都在）。
pub fn get(core: &Core) -> Value {
    let guard = settings_lock(core);
    with_defaults(guard.clone())
}

/// `yt_settings_set{section, patch}` → `{section, rejected}`。
pub fn set(core: &Core, section: &str, patch: Value) -> Result<Value, AppError> {
    let section = section.trim();
    if section != "shell" && section != "tube" {
        let current = settings_lock(core)
            .get(section)
            .cloned()
            .unwrap_or_else(|| json!({}));
        logline!("[settings] reject {section}");
        return Ok(json!({ "section": current, "rejected": [section] }));
    }

    let patch_obj: Map<String, Value> = patch.as_object().cloned().unwrap_or_default();
    let is_exec = |p: &str| store::is_executable(Path::new(p));
    let version = |p: &str| probe::ytdlp_version(Path::new(p));

    let (rejected, changed, sec_value) = {
        let mut guard = settings_lock(core);
        let mut next = guard.clone();
        let (rejected, changed) = apply_patch(&mut next, section, &patch_obj, &is_exec, &version);
        if !changed.is_empty() {
            // 写盘失败 → 内存保持旧值，回错误码
            store::save_settings(&core.data_root, &next)?;
            *guard = next;
        }
        let sec_value = guard.get(section).cloned().unwrap_or_else(|| json!({}));
        (rejected, changed, sec_value)
    };

    for r in &rejected {
        logline!("[settings] reject {r}");
    }

    if changed.iter().any(|k| k == "proxy" || k == "ytdlp_path") {
        probe::invalidate(core);
        let p = probe::probe_now(core);
        logline!("[yt] probe re-run after settings change");
        core.emit(crate::bridge::EV_PROBE_CHANGED, p);
    }

    Ok(json!({ "section": sec_value, "rejected": rejected }))
}

/// `yt_set_app_icon{id}` → `{ok, applied}`。
///
/// M1：只写 `shell.app_icon`；不调 NSApplication（Dock 图标切换留到打包阶段），`applied` 恒 false。
/// 写盘失败 → 内存保持旧值（等价回滚）并回 `ok:false`。
pub fn set_app_icon(core: &Core, id: &str) -> Value {
    let id = id.trim();
    if !APP_ICONS.contains(&id) {
        logline!("[settings] reject app_icon");
        return json!({ "ok": false, "applied": false });
    }
    let mut guard = settings_lock(core);
    let mut next = guard.clone();
    let Some(shell) = next.get_mut("shell").and_then(|v| v.as_object_mut()) else {
        return json!({ "ok": false, "applied": false });
    };
    if shell.get("app_icon").and_then(|v| v.as_str()) == Some(id) {
        return json!({ "ok": true, "applied": false });
    }
    shell.insert("app_icon".to_string(), json!(id));
    match store::save_settings(&core.data_root, &next) {
        Ok(()) => {
            *guard = next;
            // TODO(M1.5): NSApplication.setApplicationIconImage(id)；失败时回滚旧值并回 {ok:true, applied:false}
            json!({ "ok": true, "applied": false })
        }
        Err(e) => {
            logline!("[yt] err code={} detail=set_app_icon write failed", e.code);
            json!({ "ok": false, "applied": false })
        }
    }
}

/// 内部写（不走 patch 校验）：`tube.<key> = value`；有变化才写盘。返回是否写盘。
pub fn set_tube_value(core: &Core, key: &str, value: Value) -> Result<bool, AppError> {
    let mut guard = settings_lock(core);
    if guard.pointer(&format!("/tube/{key}")) == Some(&value) {
        return Ok(false);
    }
    let mut next = guard.clone();
    let Some(tube) = next.get_mut("tube").and_then(|v| v.as_object_mut()) else {
        return Ok(false);
    };
    tube.insert(key.to_string(), value);
    store::save_settings(&core.data_root, &next)?;
    *guard = next;
    Ok(true)
}

/// 内部写（账号域专用）：覆盖 `tube.account` 的若干字段，未知键保留。
pub fn update_account_fields(core: &Core, fields: &[(&str, Value)]) -> Result<(), AppError> {
    let mut guard = settings_lock(core);
    let mut next = guard.clone();
    let Some(tube) = next.get_mut("tube").and_then(|v| v.as_object_mut()) else {
        return Ok(());
    };
    let mut acct = tube
        .get("account")
        .and_then(|a| a.as_object())
        .cloned()
        .unwrap_or_default();
    for (k, v) in fields {
        acct.insert((*k).to_string(), v.clone());
    }
    tube.insert("account".to_string(), Value::Object(acct));
    store::save_settings(&core.data_root, &next)?;
    *guard = next;
    Ok(())
}

// ---------------------------------------------------------------------------
// settings 读取小工具（其它 domain 用；调用方自己先拿 snapshot）
// ---------------------------------------------------------------------------

pub fn tube_str(s: &Value, key: &str) -> String {
    s.pointer(&format!("/tube/{key}"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

pub fn tube_i64(s: &Value, key: &str, default: i64) -> i64 {
    s.pointer(&format!("/tube/{key}"))
        .and_then(as_int)
        .unwrap_or(default)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap_or_default()
    }

    fn no_exec(_: &str) -> bool {
        false
    }

    fn no_version(_: &str) -> String {
        String::new()
    }

    fn yes_exec(_: &str) -> bool {
        true
    }

    #[test]
    fn defaults_match_fixture() {
        let fixture = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/fixtures/settings.json"),
        )
        .unwrap();
        let fixture: Value = serde_json::from_str(&fixture).unwrap();
        assert_eq!(default_settings(), fixture);
    }

    #[test]
    fn with_defaults_fills_gaps_and_keeps_unknown() {
        let raw = json!({"schema_version": 9, "shell": {"skin": "paper", "future": 1}, "future_top": {"x": true}});
        let s = with_defaults(raw);
        assert_eq!(s["schema_version"], 1);
        assert_eq!(s["shell"]["skin"], "paper");
        assert_eq!(s["shell"]["theme"], "system");
        assert_eq!(s["shell"]["future"], 1);
        assert_eq!(s["tube"]["max_height"], 1080);
        assert_eq!(s["tube"]["account"]["account_id"], "");
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["enabled"], true);
        assert_eq!(s["future_top"]["x"], true);

        // shell 不是对象 → 回默认
        let s2 = with_defaults(json!({"shell": "oops", "tube": null}));
        assert_eq!(s2["shell"]["skin"], "default");
        assert_eq!(s2["tube"]["engine"], "ytdlp");
    }

    #[test]
    fn shell_patch_validates_values() {
        let mut s = default_settings();
        let (rej, ch) = apply_patch(
            &mut s,
            "shell",
            &patch(json!({"skin": "paper", "theme": "neon", "layout": "cinema", "bogus": 1, "app_icon": "collide"})),
            &no_exec,
            &no_version,
        );
        // serde_json::Map 默认按 key 字典序迭代（bogus < theme），rejected 顺序不保证，按集合断言
        let mut rej_sorted = rej.clone();
        rej_sorted.sort();
        assert_eq!(rej_sorted, vec!["bogus".to_string(), "theme".to_string()]);
        assert_eq!(s["shell"]["skin"], "paper");
        assert_eq!(s["shell"]["theme"], "system");
        assert_eq!(s["shell"]["layout"], "cinema");
        assert_eq!(s["shell"]["app_icon"], "collide");
        assert!(ch.contains(&"skin".to_string()));
        assert!(ch.contains(&"layout".to_string()));
        assert!(!ch.contains(&"theme".to_string()));
    }

    #[test]
    fn tube_patch_rejects_unknown_and_account() {
        let mut s = default_settings();
        let (rej, ch) = apply_patch(
            &mut s,
            "tube",
            &patch(json!({
                "proxy": "http://127.0.0.1:7890",
                "ytdlp_path": "/usr/local/bin/yt-dlp",
                "max_height": 720,
                "volume": 55,
                "autoplay_next": false,
                "auto_sub": true,
                "sub_lang": "en,zh",
                "engine": "direct",
                "account": {"account_id": "UC_hacker", "name": "evil"},
                "unknown_key": true,
                "ui": {"view_mode": "grid", "nope": 1},
                "ai": {"base_url": "https://api.example.com/v1", "model": "m1", "api_key": "sk-SECRET"},
                "enhance": {"sponsorblock": {"enabled": false, "categories": ["sponsor"]}, "dearrow": {"titles": false, "zzz": 1}}
            })),
            &|p| p == "/usr/local/bin/yt-dlp",
            &no_version,
        );
        assert!(rej.contains(&"account".to_string()));
        assert!(rej.contains(&"unknown_key".to_string()));
        assert!(rej.contains(&"ui.nope".to_string()));
        assert!(rej.contains(&"ai.api_key".to_string()));
        assert!(rej.contains(&"enhance.dearrow.zzz".to_string()));
        assert!(!rej.contains(&"proxy".to_string()));
        assert!(!rej.contains(&"ytdlp_path".to_string()));

        assert_eq!(s["tube"]["proxy"], "http://127.0.0.1:7890");
        assert_eq!(s["tube"]["ytdlp_path"], "/usr/local/bin/yt-dlp");
        assert_eq!(s["tube"]["max_height"], 720);
        assert_eq!(s["tube"]["volume"], 55);
        assert_eq!(s["tube"]["autoplay_next"], false);
        assert_eq!(s["tube"]["auto_sub"], true);
        assert_eq!(s["tube"]["sub_lang"], "en,zh");
        assert_eq!(s["tube"]["engine"], "direct");
        // account 未被触碰
        assert_eq!(s["tube"]["account"]["account_id"], "");
        // 未知键未写入
        assert!(s["tube"].get("unknown_key").is_none());
        assert!(s["tube"]["ai"].get("api_key").is_none());
        assert_eq!(s["tube"]["ui"]["view_mode"], "grid");
        assert_eq!(s["tube"]["ai"]["base_url"], "https://api.example.com/v1");
        assert_eq!(s["tube"]["ai"]["api_key_ref"], "keychain");
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["enabled"], false);
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["categories"], json!(["sponsor"]));
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["privacy_hash"], true);
        assert_eq!(s["tube"]["enhance"]["dearrow"]["titles"], false);
        assert_eq!(s["tube"]["enhance"]["dearrow"]["enabled"], true);
        assert!(ch.contains(&"proxy".to_string()));
        assert!(ch.contains(&"ytdlp_path".to_string()));
        assert!(!ch.contains(&"account".to_string()));
    }

    #[test]
    fn tube_patch_rejects_bad_values() {
        let mut s = default_settings();
        let (rej, ch) = apply_patch(
            &mut s,
            "tube",
            &patch(json!({
                "proxy": "127.0.0.1:7890",
                "ytdlp_path": "/nope/yt-dlp",
                "max_height": 999,
                "volume": 101,
                "autoplay_next": "yes",
                "sub_lang": "",
                "engine": "magic",
                "ui": "grid",
                "ai": {"base_url": "ftp://x"},
                "enhance": {"sponsorblock": {"categories": ["sponsor", "evil"]}, "dearrow": {"enabled": 1}}
            })),
            &no_exec,
            &no_version,
        );
        for k in [
            "proxy", "ytdlp_path", "max_height", "volume", "autoplay_next", "sub_lang", "engine", "ui",
        ] {
            assert!(rej.contains(&k.to_string()), "expect reject {k}, got {rej:?}");
        }
        assert!(rej.contains(&"ai.base_url".to_string()));
        assert!(rej.contains(&"enhance.sponsorblock.categories".to_string()));
        assert!(rej.contains(&"enhance.dearrow.enabled".to_string()));
        assert!(ch.is_empty(), "nothing should change: {ch:?}");
        assert_eq!(s, default_settings());
    }

    #[test]
    fn unchanged_values_are_not_marked_changed() {
        let mut s = default_settings();
        let (rej, ch) = apply_patch(
            &mut s,
            "tube",
            &patch(json!({"volume": 80, "proxy": ""})),
            &no_exec,
            &no_version,
        );
        assert!(rej.is_empty());
        assert!(ch.is_empty());
    }

    #[test]
    fn valid_proxy_rules() {
        assert_eq!(valid_proxy(&json!("")), Some(String::new()));
        assert_eq!(valid_proxy(&json!("  ")), Some(String::new()));
        assert_eq!(
            valid_proxy(&json!(" http://127.0.0.1:7890 ")),
            Some("http://127.0.0.1:7890".to_string())
        );
        assert_eq!(
            valid_proxy(&json!("https://proxy.local")),
            Some("https://proxy.local".to_string())
        );
        assert!(valid_proxy(&json!("socks5://127.0.0.1:1080")).is_none());
        assert!(valid_proxy(&json!("127.0.0.1:7890")).is_none());
        assert!(valid_proxy(&json!("http://127.0.0.1:7890,extractor-args=x")).is_none());
        assert!(valid_proxy(&json!("http://127.0.0.1:7890 extra")).is_none());
        assert!(valid_proxy(&json!("http://")).is_none());
        assert!(valid_proxy(&json!(123)).is_none());
    }

    // ---- layout 口径（UI-CONTRACT §6）：canonical classic/focus/cinema；旧档 "native" 读时归一 ----

    #[test]
    fn layout_canonical_values_and_legacy_native_migration() {
        // 默认与 canonical 值域：去 native，classic/focus/cinema 三档
        assert_eq!(LAYOUTS, ["classic", "focus", "cinema"]);
        assert_eq!(default_settings()["shell"]["layout"], "classic");

        // 旧 settings.json：shell.layout = "native" → 读时归一成 "classic"；其余合法值 / 未知键保留
        let raw = json!({
            "shell": { "skin": "paper", "theme": "dark", "layout": "native", "app_icon": "collide", "keep_me": 7 },
            "tube": { "volume": 55, "unknown_tube": { "nested": true } },
        });
        let s = with_defaults(raw);
        assert_eq!(s["shell"]["layout"], "classic");
        assert_eq!(s["shell"]["skin"], "paper");
        assert_eq!(s["shell"]["theme"], "dark");
        assert_eq!(s["shell"]["app_icon"], "collide");
        assert_eq!(s["shell"]["keep_me"], 7);
        assert_eq!(s["tube"]["volume"], 55);
        assert_eq!(s["tube"]["unknown_tube"]["nested"], true);

        // 合法 canonical 值原样保留（focus / cinema 不被归一成 classic）
        for want in ["classic", "focus", "cinema"] {
            let s = with_defaults(json!({ "shell": { "layout": want } }));
            assert_eq!(s["shell"]["layout"], want);
        }

        // 迁移函数本身：只动顶层 shell.layout == "native"，其余返回 false
        let mut v = json!({ "shell": { "layout": "native" } });
        assert!(migrate_legacy_layout(&mut v));
        assert_eq!(v["shell"]["layout"], "classic");
        assert!(!migrate_legacy_layout(&mut v)); // 幂等
        assert!(!migrate_legacy_layout(&mut json!({ "shell": { "layout": "focus" } })));
        assert!(!migrate_legacy_layout(&mut json!({ "shell": "oops" })));

        // 写路径：yt_settings_set("shell", …) 不再接受 "native"（非法 → rejected，值不动）
        let mut s = default_settings();
        let (rej, ch) = apply_patch(
            &mut s,
            "shell",
            &patch(json!({ "layout": "native" })),
            &no_exec,
            &no_version,
        );
        assert_eq!(rej, vec!["layout".to_string()]);
        assert!(ch.is_empty());
        assert_eq!(s["shell"]["layout"], "classic");
    }

    // ---- R5 / P1-8：load 期清洗 + ytdlp_path 收紧 ----

    #[test]
    fn with_defaults_sanitizes_known_values() {
        // 手改 settings.json 绕过 yt_settings_set：非法值回默认，未知键保留
        let raw = json!({
            "shell": { "skin": "evil", "theme": "dark", "layout": "bogus", "app_icon": "pipe-n", "keep_me": 7 },
            "tube": {
                "proxy": "http://127.0.0.1:7890,extractor-args=evil",
                "ytdlp_path": "/bin/sh",
                "max_height": 999,
                "volume": 101,
                "autoplay_next": "yes",
                "auto_sub": false,
                "sub_lang": "",
                "engine": "magic",
                "account": { "account_id": 42, "name": "ok", "sync_subs": "yes", "extra": true },
                "ui": { "view_mode": "bogus", "custom": 1 },
                "ai": { "base_url": "ftp://x", "model": 5, "api_key_ref": "keychain" },
                "enhance": {
                    "sponsorblock": { "enabled": "no", "categories": ["sponsor", "evil"], "future": 1 },
                    "dearrow": { "enabled": 1, "titles": false, "thumbs": true }
                },
                "unknown_tube": { "nested": true }
            }
        });
        let s = with_defaults(raw);
        let d = default_settings();
        // 非法 → 回默认
        assert_eq!(s["shell"]["skin"], d["shell"]["skin"]);
        assert_eq!(s["shell"]["layout"], "classic"); // "bogus" → 默认 canonical "classic"
        assert_eq!(s["tube"]["proxy"], "");
        assert_eq!(s["tube"]["ytdlp_path"], "");
        assert_eq!(s["tube"]["max_height"], 1080);
        assert_eq!(s["tube"]["volume"], 80);
        assert_eq!(s["tube"]["autoplay_next"], true);
        assert_eq!(s["tube"]["sub_lang"], d["tube"]["sub_lang"]);
        assert_eq!(s["tube"]["engine"], "ytdlp");
        assert_eq!(s["tube"]["ui"]["view_mode"], "list");
        assert_eq!(s["tube"]["ai"]["base_url"], "");
        assert_eq!(s["tube"]["ai"]["model"], "");
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["enabled"], true);
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["categories"], d["tube"]["enhance"]["sponsorblock"]["categories"]);
        assert_eq!(s["tube"]["enhance"]["dearrow"]["enabled"], true);
        assert_eq!(s["tube"]["account"]["account_id"], "");
        assert_eq!(s["tube"]["account"]["sync_subs"], false);
        assert_eq!(s["tube"]["enhance"]["dearrow"]["titles"], false); // 类型对 → 保留 false
        // 合法值保留
        assert_eq!(s["shell"]["theme"], "dark");
        assert_eq!(s["tube"]["auto_sub"], false);
        assert_eq!(s["tube"]["account"]["name"], "ok");
        // 未知键（含嵌套）保留
        assert_eq!(s["shell"]["keep_me"], 7);
        assert_eq!(s["tube"]["unknown_tube"]["nested"], true);
        assert_eq!(s["tube"]["ui"]["custom"], 1);
        assert_eq!(s["tube"]["enhance"]["sponsorblock"]["future"], 1);
        assert_eq!(s["tube"]["account"]["extra"], true);
    }

    #[test]
    fn with_defaults_keeps_valid_values() {
        let raw = json!({
            "tube": {
                "proxy": "http://127.0.0.1:7890",
                "ytdlp_path": "/opt/homebrew/bin/yt-dlp",
                "max_height": 720,
                "volume": 0,
                "engine": "direct",
                "sub_lang": "en"
            }
        });
        let s = with_defaults(raw);
        assert_eq!(s["tube"]["proxy"], "http://127.0.0.1:7890");
        assert_eq!(s["tube"]["ytdlp_path"], "/opt/homebrew/bin/yt-dlp");
        assert_eq!(s["tube"]["max_height"], 720);
        assert_eq!(s["tube"]["volume"], 0);
        assert_eq!(s["tube"]["engine"], "direct");
        assert_eq!(s["tube"]["sub_lang"], "en");
    }

    #[test]
    fn ytdlp_path_must_look_like_ytdlp() {
        // 可执行但不是 yt-dlp：/bin/sh、/usr/bin/python3 → 拒
        assert!(valid_ytdlp_path(&json!("/bin/sh"), &yes_exec, &no_version).is_none());
        assert!(valid_ytdlp_path(
            &json!("/bin/sh"),
            &yes_exec,
            &|_| "GNU bash, version 3.2.57(1)-release".to_string()
        )
        .is_none());
        assert!(valid_ytdlp_path(
            &json!("/usr/bin/python3"),
            &yes_exec,
            &|_| "Python 3.11.5".to_string()
        )
        .is_none());
        // 名字像 yt-dlp → 过（即使 --version 探活为空）
        assert_eq!(
            valid_ytdlp_path(&json!("/opt/homebrew/bin/yt-dlp"), &yes_exec, &no_version),
            Some("/opt/homebrew/bin/yt-dlp".to_string())
        );
        assert_eq!(
            valid_ytdlp_path(&json!("/tmp/ytdlp_macos"), &yes_exec, &no_version),
            Some("/tmp/ytdlp_macos".to_string())
        );
        // 名字不像但 --version 像 yt-dlp（2024.08.06 / "yt-dlp 2024.08.06"）→ 过
        assert_eq!(
            valid_ytdlp_path(&json!("/tmp/my-fetcher"), &yes_exec, &|_| "2024.08.06".to_string()),
            Some("/tmp/my-fetcher".to_string())
        );
        assert_eq!(
            valid_ytdlp_path(&json!("/tmp/my-fetcher"), &yes_exec, &|_| "yt-dlp 2024.08.06".to_string()),
            Some("/tmp/my-fetcher".to_string())
        );
        // 不可执行 → 拒；空 → 合法（走 PATH）
        assert!(valid_ytdlp_path(&json!("/opt/homebrew/bin/yt-dlp"), &no_exec, &no_version).is_none());
        assert_eq!(valid_ytdlp_path(&json!(""), &no_exec, &no_version), Some(String::new()));
        // 长度 / 控制符 / 非字符串
        assert!(valid_ytdlp_path(&json!(123), &yes_exec, &no_version).is_none());
        let long = format!("/{}/yt-dlp", "a".repeat(1100));
        assert!(valid_ytdlp_path(&json!(long), &yes_exec, &no_version).is_none());
        assert!(valid_ytdlp_path(&json!("/tmp/yt-dlp\u{0000}"), &yes_exec, &no_version).is_none());
    }

    #[test]
    fn ytdlp_name_and_version_heuristics() {
        assert!(ytdlp_like_name("/opt/homebrew/bin/yt-dlp"));
        assert!(ytdlp_like_name("/tmp/yt-dlp_macos"));
        assert!(ytdlp_like_name("ytdlp"));
        assert!(!ytdlp_like_name("/bin/sh"));
        assert!(!ytdlp_like_name("/usr/bin/python3"));
        assert!(!ytdlp_like_name(""));

        assert!(ytdlp_like_version("2024.08.06"));
        assert!(ytdlp_like_version("yt-dlp 2024.08.06\n"));
        assert!(ytdlp_like_version("yt-dlp"));
        assert!(!ytdlp_like_version(""));
        assert!(!ytdlp_like_version("GNU bash, version 3.2.57(1)-release"));
        assert!(!ytdlp_like_version("Python 3.11.5"));
        assert!(!ytdlp_like_version("3.11.5"));
        assert!(!ytdlp_like_version("2024.08"));
        assert!(!ytdlp_like_version("2024.08.06.1"));
        assert!(!ytdlp_like_version("2024.08.0x"));
    }
}
