//! 账号域（IPC.md §2 G · v1.1）——**M1 占位**（M2.5 接 `crates/nemo-yt` 引擎；token 只进 Keychain）。
//!
//! - `yt_auth_status`：纯本地，读 `settings.tube.account`（`account_id` 非空 → `logged_in:true`；`expires_at` 给 0）；
//! - `yt_auth_login_start`：M1 → `NETWORK`（"nemo-yt engine not implemented in M1 (M2.5)"）；
//! - `yt_auth_login_poll{device_code}`：M1 忽略 `device_code`（前端会把 `user_code` 填进去），恒回 `{state:"failed"}`（ok）；
//! - `yt_auth_cancel`：`{}`；`yt_auth_logout`：清 `tube.account` 五字段（键保留、值归默认）+ emit `yt-auth-changed{state:"logged_out"}`（幂等）；
//! - `yt_account_import_subs` / `yt_account_set_like` / `yt_account_add_watch_later`：M1 恒未登录 → `AUTH_REQUIRED`；
//! - `yt_ai_summarize`：`tube.ai.base_url` / `model` 任一为空 → `AI_NOT_CONFIGURED` 且**不发任何网络请求**。

use serde_json::{json, Value};

use crate::bridge::EV_AUTH_CHANGED;
use crate::domain::settings;
use crate::error::{codes, AppError};
use crate::state::Core;

/// M1 占位 detail（与 IPC.md v1.2 的 nemo-yt 口径一致）。
pub const M1_ENGINE_DETAIL: &str = "nemo-yt engine not implemented in M1 (M2.5)";

/// 是否已登录：`settings.tube.account.account_id` 非空（M1 不接 Keychain，refresh token 不参与判定）。
pub fn logged_in(s: &Value) -> bool {
    s.pointer("/tube/account/account_id")
        .and_then(|v| v.as_str())
        .map(|x| !x.trim().is_empty())
        .unwrap_or(false)
}

/// `yt_auth_status` → `{logged_in, account|null}`（纯本地，不触网）。
pub fn auth_status(core: &Core) -> Value {
    let s = core.settings_snapshot();
    if !logged_in(&s) {
        return json!({ "logged_in": false, "account": null });
    }
    json!({
        "logged_in": true,
        "account": {
            "account_id": s.pointer("/tube/account/account_id").and_then(|v| v.as_str()).unwrap_or(""),
            "name": s.pointer("/tube/account/name").and_then(|v| v.as_str()).unwrap_or(""),
            "avatar": s.pointer("/tube/account/avatar").and_then(|v| v.as_str()).unwrap_or(""),
            // TODO(M2.5): 从 Keychain（service top.wusi321.nemotube.youtube / account oauth）读 expires_at；
            // M1 没有 token → 0（未知）。token 永不出现在 JSON / 日志 / 事件里。
            "expires_at": 0
        }
    })
}

/// `yt_auth_login_start`：M1 占位 → `NETWORK`（M2.5：TV OAuth device flow，硬超时 10s）。
pub fn login_start() -> Result<Value, AppError> {
    eprintln!("[yt] auth login_start unavailable: {M1_ENGINE_DETAIL}");
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

/// `yt_auth_login_poll{device_code}`：M1 占位，恒 `{state:"failed"}`（ok；不 emit、不写盘）。
pub fn login_poll(_device_code: &str) -> Result<Value, AppError> {
    Ok(json!({ "state": "failed" }))
}

/// `yt_auth_cancel`：M1 没有等待中的 device code → no-op。
pub fn cancel() -> Result<Value, AppError> {
    Ok(json!({}))
}

/// `yt_auth_logout`：清 `tube.account` 五字段（键保留、值归默认）+ emit `yt-auth-changed{state:"logged_out"}`；幂等。
/// `library.json` / `history.json` / `favorites.json` 一字节不动。
pub fn logout(core: &Core) -> Result<Value, AppError> {
    // TODO(M2.5): ① 删 Keychain 条目 → ② 清 settings.tube.account → ③ 引擎 POST /session {tokens:null} 热推
    let fields: Vec<(&str, Value)> = vec![
        ("account_id", json!("")),
        ("name", json!("")),
        ("avatar", json!("")),
        ("sync_subs", json!(false)),
        ("sync_history", json!(false)),
    ];
    settings::update_account_fields(core, &fields)?;
    eprintln!("[yt] auth logged_out");
    core.emit(EV_AUTH_CHANGED, json!({ "state": "logged_out" }));
    Ok(json!({}))
}

fn require_login(core: &Core, what: &str) -> Result<(), AppError> {
    if logged_in(&core.settings_snapshot()) {
        Ok(())
    } else {
        eprintln!("[yt] err code={} detail={what}: not logged in", codes::AUTH_REQUIRED);
        Err(AppError::with_detail(codes::AUTH_REQUIRED, "not logged in"))
    }
}

/// `yt_account_import_subs{limit?}`：M1 恒未登录 → `AUTH_REQUIRED`（不触网）。
pub fn account_import_subs(core: &Core, _limit: i64) -> Result<Value, AppError> {
    require_login(core, "account_import_subs")?;
    // M1 没有能写入登录态的路径（手改 settings 的 account 可到这里）；真正的导入在 M2.5 接 engine.account_subs
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

/// `yt_account_set_like{vid, liked}`：M1 恒未登录 → `AUTH_REQUIRED`；**不动本地 `favorites.json`**。
pub fn account_set_like(core: &Core, _vid: &str, _liked: bool) -> Result<Value, AppError> {
    require_login(core, "account_set_like")?;
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

/// `yt_account_add_watch_later{vid}`：M1 恒未登录 → `AUTH_REQUIRED`。
pub fn account_add_watch_later(core: &Core, _vid: &str) -> Result<Value, AppError> {
    require_login(core, "account_add_watch_later")?;
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

/// `yt_ai_summarize{vid}`：
/// - `tube.ai.base_url` 或 `tube.ai.model` 为空 → `AI_NOT_CONFIGURED`，**不发任何网络请求**；
/// - 已配置 → M1 未实现 → `NETWORK`（detail "ai summarize not implemented in v1"）。
pub fn ai_summarize(core: &Core, _vid: &str) -> Result<Value, AppError> {
    let (base_url, model) = {
        let s = crate::state::settings_lock(core);
        (
            s.pointer("/tube/ai/base_url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
            s.pointer("/tube/ai/model").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
        )
    };
    if base_url.is_empty() || model.is_empty() {
        eprintln!("[yt] err code={} detail=ai not configured", codes::AI_NOT_CONFIGURED);
        return Err(AppError::with_detail(
            codes::AI_NOT_CONFIGURED,
            "tube.ai.base_url / tube.ai.model not configured",
        ));
    }
    // TODO(M2): BYOK 摘要（key 从 Keychain 取，非流式；绝不把 key 写进日志 / 错误 detail）
    let detail = "ai summarize not implemented in v1";
    eprintln!("[yt] err code={} detail={detail}", codes::NETWORK);
    Err(AppError::with_detail(codes::NETWORK, detail))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_in_only_when_account_id_present() {
        assert!(!logged_in(&settings::default_settings()));
        let mut s = settings::default_settings();
        s["tube"]["account"]["account_id"] = json!("UCuAXFkgsw1L7xaCfnd5JJOw");
        assert!(logged_in(&s));
        s["tube"]["account"]["account_id"] = json!("   ");
        assert!(!logged_in(&s));
        s["tube"]["account"]["account_id"] = json!("UCuAXFkgsw1L7xaCfnd5JJOw");
        // 名字缺省空串也照常 logged_in
        s["tube"]["account"]["name"] = json!("");
        assert!(logged_in(&s));
    }

    #[test]
    fn poll_and_cancel_placeholders() {
        assert_eq!(login_poll("K4P-9QX2").unwrap(), json!({ "state": "failed" }));
        assert_eq!(login_poll("").unwrap(), json!({ "state": "failed" }));
        assert_eq!(cancel().unwrap(), json!({}));
        assert_eq!(login_start().unwrap_err().code, codes::NETWORK);
    }
}
