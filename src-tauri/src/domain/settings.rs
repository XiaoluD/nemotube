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
pub const LAYOUTS: [&str; 3] = ["native", "focus", "cinema"];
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
            "layout": "native",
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

/// 载入的 settings 与默认值合并：缺键补默认、未知键保留、`schema_version` 恒 1、`shell`/`tube` 恒为对象。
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
    out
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

fn valid_ytdlp_path(v: &Value, is_exec: &dyn Fn(&str) -> bool) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() {
        return Some(String::new());
    }
    if s.len() > 1024 || s.chars().any(|c| c.is_control()) {
        return None;
    }
    if is_exec(s) {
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
                    "ytdlp_path" => valid_ytdlp_path(v, is_exec).map(|s| json!(s)),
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
        eprintln!("[settings] reject {section}");
        return Ok(json!({ "section": current, "rejected": [section] }));
    }

    let patch_obj: Map<String, Value> = patch.as_object().cloned().unwrap_or_default();
    let is_exec = |p: &str| store::is_executable(Path::new(p));

    let (rejected, changed, sec_value) = {
        let mut guard = settings_lock(core);
        let mut next = guard.clone();
        let (rejected, changed) = apply_patch(&mut next, section, &patch_obj, &is_exec);
        if !changed.is_empty() {
            // 写盘失败 → 内存保持旧值，回错误码
            store::save_settings(&core.data_root, &next)?;
            *guard = next;
        }
        let sec_value = guard.get(section).cloned().unwrap_or_else(|| json!({}));
        (rejected, changed, sec_value)
    };

    for r in &rejected {
        eprintln!("[settings] reject {r}");
    }

    if changed.iter().any(|k| k == "proxy" || k == "ytdlp_path") {
        probe::invalidate(core);
        let p = probe::probe_now(core);
        eprintln!("[yt] probe re-run after settings change");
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
        eprintln!("[settings] reject app_icon");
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
            eprintln!("[yt] err code={} detail=set_app_icon write failed", e.code);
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
        let (rej, ch) = apply_patch(&mut s, "tube", &patch(json!({"volume": 80, "proxy": ""})), &no_exec);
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
}
