//! 账号域（IPC.md §2 G · v1.1）—— **TV OAuth 设备码登录 + 登录态保持**（M2.5 标准档第一段）。
//!
//! - `yt_auth_status`：纯本地（不触网）。`logged_in` = `settings.tube.account.account_id` 非空 **且** Keychain 里有凭据；
//!   `expires_at` = access token 到期 UTC 秒（来自 Keychain）。
//! - `yt_auth_login_start`：`ytapi::device_start`（`google` 8 位/12 位码）；出参**不含 device_code**（ADR-001-C：
//!   `device_code` 只留在域层内存 pending flow，以 `user_code` 为键；并发第二次调用覆盖上一次）。
//! - `yt_auth_login_poll{device_code}`：入参值 = `user_code`（ADR-001-C）。一轮 `device_poll`，不阻塞；
//!   `success` → 写 Keychain + `settings.tube.account` → emit `yt-auth-changed{state:"logged_in",account}`；
//!   `expired` 清 pending；`failed` 不 emit。
//! - `yt_auth_cancel`：丢弃 pending（不触网）。
//! - `yt_auth_logout`：删 Keychain → 清 `tube.account` 五字段 → emit `logged_out`；幂等；库/历史/收藏一字节不动。
//! - `yt_account_import_subs{limit}`：读订阅频道（InnerTube `FEsubscriptions`）→ 每个频道登记成 `kind=channel` 源
//!   （`library::add_source_stub`，按规范化 url 去重）→ 后台 3 并发 `refresh_source` 拉视频（逐源 emit `yt-source-updated`）。
//! - access token 过期（≤2 分钟余量）→ 用 refresh_token 刷一次并回写 Keychain；`invalid_grant` → 视为被撤销：
//!   清 Keychain + account → emit `yt-auth-changed{state:"expired"}` → `AUTH_FAILED`。
//! - `yt_account_set_like` / `yt_account_add_watch_later`：需登录；写账号动作 spike 未验（D-19「未验」表）→ 仍回 `NETWORK`。
//! - `yt_ai_summarize`：`tube.ai.base_url` / `model` 任一为空 → `AI_NOT_CONFIGURED` 且**不发任何网络请求**。
//!
//! 安全：token 只在 Keychain / 内存里，不进日志、不进错误 detail、不进事件载荷。

use std::sync::Arc;

use serde_json::{json, Value};

use crate::bridge::EV_AUTH_CHANGED;
use crate::domain::keychain::{self, YtTokens};
use crate::domain::ytapi::{self, PollOutcome, RefreshOutcome};
use crate::domain::{library, settings, sysproxy, url};
use crate::error::{codes, AppError};
use crate::state::{lock, Core};
use crate::store;

/// 等待授权的设备码流程（仅内存；`user_code` 是 IPC 轮询的键，见 ADR-001-C）。
#[derive(Debug, Clone)]
pub struct PendingLogin {
    pub user_code: String,
    pub device_code: String,
    pub device_id: String,
}

/// 账号域运行时状态（`Core.auth`）。
#[derive(Debug, Default)]
pub struct AuthRuntime {
    /// 凭据（来源 = Keychain；登录成功 / 刷新成功时更新）。
    pub tokens: Option<YtTokens>,
    pub pending: Option<PendingLogin>,
}

/// 启动时从 Keychain 载入凭据（失败 / 空 = 未登录，不阻塞启动）。
pub fn load_runtime() -> AuthRuntime {
    let tokens = keychain::load().filter(|t| t.has_credential());
    if let Some(t) = &tokens {
        logline!("[yt] auth tokens loaded from keychain (refresh={}, expires_at={})",
            if t.refresh_token.is_empty() { "no" } else { "yes" }, t.expires_at);
    }
    AuthRuntime { tokens, pending: None }
}

/// 是否已登录的**资料侧**判定：`settings.tube.account.account_id` 非空（纯函数，单测用）。
pub fn logged_in(s: &Value) -> bool {
    s.pointer("/tube/account/account_id")
        .and_then(|v| v.as_str())
        .map(|x| !x.trim().is_empty())
        .unwrap_or(false)
}

fn auth_required() -> AppError {
    AppError::with_detail(codes::AUTH_REQUIRED, "not logged in")
}

fn auth_failed(detail: &str) -> AppError {
    AppError::with_detail(codes::AUTH_FAILED, detail)
}

/// 当前生效代理：设置优先，空则回落系统代理（`sysproxy`）。
fn current_proxy(core: &Core) -> String {
    let s = core.settings_snapshot();
    sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"))
}

/// `yt_auth_status` → `{logged_in, account|null}`（纯本地，不触网）。
pub fn auth_status(core: &Core) -> Value {
    let s = core.settings_snapshot();
    let tokens = { lock(&core.auth).tokens.clone() };
    let has_cred = tokens.as_ref().map(|t| t.has_credential()).unwrap_or(false);
    if !logged_in(&s) || !has_cred {
        return json!({ "logged_in": false, "account": null });
    }
    json!({
        "logged_in": true,
        "account": {
            "account_id": s.pointer("/tube/account/account_id").and_then(|v| v.as_str()).unwrap_or(""),
            "name": s.pointer("/tube/account/name").and_then(|v| v.as_str()).unwrap_or(""),
            "avatar": s.pointer("/tube/account/avatar").and_then(|v| v.as_str()).unwrap_or(""),
            "expires_at": tokens.map(|t| t.expires_at).unwrap_or(0),
        }
    })
}

/// `yt_auth_login_start` → `{user_code, verification_url, expires_in, interval}`（不触网之前先清旧 pending）。
pub fn login_start(core: &Core) -> Result<Value, AppError> {
    let proxy = current_proxy(core);
    let device_id = ytapi::random_uuid_v4();
    let dev = ytapi::device_start(&proxy, &device_id)?;
    logline!(
        "[yt] auth device_start user_code={} expires_in={} interval={} proxy={}",
        dev.user_code,
        dev.expires_in,
        dev.interval,
        if proxy.is_empty() { "direct" } else { "on" }
    );
    {
        let mut rt = lock(&core.auth);
        rt.pending = Some(PendingLogin {
            user_code: dev.user_code.clone(),
            device_code: dev.device_code,
            device_id,
        });
    }
    Ok(json!({
        "user_code": dev.user_code,
        "verification_url": dev.verification_url,
        "expires_in": dev.expires_in,
        "interval": dev.interval,
    }))
}

/// `yt_auth_login_poll{device_code}`：入参值 = `user_code`（ADR-001-C）。
pub fn login_poll(core: &Core, user_code: &str) -> Result<Value, AppError> {
    let key = user_code.trim();
    let pending = {
        let rt = lock(&core.auth);
        rt.pending.clone().filter(|p| p.user_code.eq_ignore_ascii_case(key))
    };
    let Some(p) = pending else {
        return Ok(json!({ "state": "failed" }));
    };
    let proxy = current_proxy(core);
    let outcome = ytapi::device_poll(&proxy, &p.device_code)?;
    match outcome {
        PollOutcome::Pending => Ok(json!({ "state": "pending" })),
        PollOutcome::SlowDown => Ok(json!({ "state": "slow_down" })),
        PollOutcome::Expired => {
            clear_pending(core, &p.user_code);
            logline!("[yt] auth device code expired user_code={}", p.user_code);
            Ok(json!({ "state": "expired" }))
        }
        PollOutcome::Denied => {
            clear_pending(core, &p.user_code);
            logline!("[yt] auth denied by user user_code={}", p.user_code);
            Ok(json!({ "state": "failed" }))
        }
        PollOutcome::Other(msg) => {
            logline!("[yt] auth poll error: {msg}");
            clear_pending(core, &p.user_code);
            Ok(json!({ "state": "failed" }))
        }
        PollOutcome::Success {
            access_token,
            refresh_token,
            expires_in,
        } => finish_login(core, &proxy, &p, access_token, refresh_token, expires_in),
    }
}

fn clear_pending(core: &Core, user_code: &str) {
    let mut rt = lock(&core.auth);
    if rt.pending.as_ref().map(|p| p.user_code.eq_ignore_ascii_case(user_code)).unwrap_or(false) {
        rt.pending = None;
    }
}

/// 轮询成功：写 Keychain → 读账号资料 → 写 `settings.tube.account` → emit `yt-auth-changed{logged_in}`。
fn finish_login(
    core: &Core,
    proxy: &str,
    pending: &PendingLogin,
    access_token: String,
    refresh_token: String,
    expires_in: i64,
) -> Result<Value, AppError> {
    let now = store::now_secs();
    let tokens = YtTokens {
        access_token: access_token.clone(),
        refresh_token,
        expires_at: now + expires_in.max(60),
        device_id: pending.device_id.clone(),
    };

    // 资料：拿不到也照常算登录成功（用占位名，别让一次 5xx 白费用户的授权）
    let account = match ytapi::fetch_account(proxy, &access_token) {
        Ok(Some(a)) => a,
        Ok(None) => {
            logline!("[yt] auth account info empty; using placeholder profile");
            Default::default()
        }
        Err(e) => {
            logline!("[yt] auth account info failed code={} (login kept)", e.code);
            Default::default()
        }
    };
    let account_id = if !account.handle.trim().is_empty() {
        account.handle.trim().to_string()
    } else if !account.name.trim().is_empty() {
        format!("yt-{}", account.name.trim().replace(char::is_whitespace, ""))
    } else {
        format!("yt-{}", pending.device_id.chars().take(8).collect::<String>())
    };
    let name = if account.name.trim().is_empty() {
        "YouTube 用户".to_string()
    } else {
        account.name.trim().to_string()
    };
    let avatar = account.avatar.trim().to_string();

    if let Err(e) = keychain::save(&tokens) {
        // Keychain 写失败不阻塞本次登录（内存里仍已登录），但下次启动会掉登录 —— 记日志
        logline!("[yt] auth keychain save failed: {e}");
    }
    settings::update_account_fields(
        core,
        &[
            ("account_id", json!(account_id)),
            ("name", json!(name)),
            ("avatar", json!(avatar)),
        ],
    )?;
    {
        let mut rt = lock(&core.auth);
        rt.tokens = Some(tokens);
        rt.pending = None;
    }
    logline!("[yt] auth logged_in name={name} account_id={account_id}");
    let acc = json!({ "account_id": account_id, "name": name, "avatar": avatar });
    core.emit(EV_AUTH_CHANGED, json!({ "state": "logged_in", "account": acc }));
    Ok(json!({ "state": "success", "account": acc }))
}

/// `yt_auth_cancel`：丢弃等待中的 device code（不触网、no-op 安全）。
pub fn cancel(core: &Core) -> Result<Value, AppError> {
    lock(&core.auth).pending = None;
    Ok(json!({}))
}

/// `yt_auth_logout`：删 Keychain → 清内存 → 清 `tube.account` 五字段 → emit `logged_out`；幂等。
/// `library.json` / `history.json` / `favorites.json` 一字节不动。
pub fn logout(core: &Core) -> Result<Value, AppError> {
    if let Err(e) = keychain::clear() {
        logline!("[yt] auth keychain clear failed: {e}");
    }
    {
        let mut rt = lock(&core.auth);
        rt.tokens = None;
        rt.pending = None;
    }
    let fields: Vec<(&str, Value)> = vec![
        ("account_id", json!("")),
        ("name", json!("")),
        ("avatar", json!("")),
        ("sync_subs", json!(false)),
        ("sync_history", json!(false)),
    ];
    settings::update_account_fields(core, &fields)?;
    logline!("[yt] auth logged_out");
    core.emit(EV_AUTH_CHANGED, json!({ "state": "logged_out" }));
    Ok(json!({}))
}

/// 取可用 access token（过期则用 refresh_token 刷一次并回写 Keychain）。
pub(crate) fn access_token(core: &Core) -> Result<(String, i64), AppError> {
    let cur = { lock(&core.auth).tokens.clone() };
    let Some(t) = cur else {
        logline!("[yt] err code={} detail=no tokens", codes::AUTH_REQUIRED);
        return Err(auth_required());
    };
    let now = store::now_secs();
    if !t.access_token.is_empty() && t.expires_at > now + 120 {
        return Ok((t.access_token, t.expires_at));
    }
    if t.refresh_token.trim().is_empty() {
        logline!("[yt] err code={} detail=no refresh token", codes::AUTH_FAILED);
        return Err(auth_failed("no refresh token"));
    }
    let proxy = current_proxy(core);
    match ytapi::refresh(&proxy, &t.refresh_token)? {
        RefreshOutcome::Ok { access_token, expires_in } => {
            let mut updated = t.clone();
            updated.access_token = access_token.clone();
            updated.expires_at = now + expires_in.max(60);
            if let Err(e) = keychain::save(&updated) {
                logline!("[yt] auth keychain save (refresh) failed: {e}");
            }
            {
                let mut rt = lock(&core.auth);
                if rt.tokens.is_some() {
                    rt.tokens = Some(updated.clone());
                }
            }
            logline!("[yt] auth refreshed expires_at={}", updated.expires_at);
            Ok((access_token, updated.expires_at))
        }
        RefreshOutcome::InvalidGrant => {
            // 被撤销：清凭据 + account，通知前端「登录已过期」
            let _ = keychain::clear();
            {
                let mut rt = lock(&core.auth);
                rt.tokens = None;
                rt.pending = None;
            }
            let fields: Vec<(&str, Value)> = vec![
                ("account_id", json!("")),
                ("name", json!("")),
                ("avatar", json!("")),
                ("sync_subs", json!(false)),
                ("sync_history", json!(false)),
            ];
            let _ = settings::update_account_fields(core, &fields);
            core.emit(EV_AUTH_CHANGED, json!({ "state": "expired" }));
            logline!("[yt] auth refresh invalid_grant -> logged out (expired)");
            Err(auth_failed("refresh token revoked"))
        }
        RefreshOutcome::Failed(msg) => {
            logline!("[yt] auth refresh failed: {msg}");
            Err(AppError::with_detail(codes::NETWORK, msg))
        }
    }
}

/// 已登录账号的 `(access_token, proxy)`；未登录 / 刷新失败 → `None`（内部已记日志）。
/// 推荐流 / 订阅流 / 写作动作都走这里；匿名功能不受影响。
pub fn try_token(core: &Core) -> Option<(String, String)> {
    if !logged_in(&core.settings_snapshot()) {
        return None;
    }
    match access_token(core) {
        Ok((t, _)) => Some((t, current_proxy(core))),
        Err(_) => None,
    }
}

/// 同 [`try_token`]，但未登录 / 刷新失败 → `AUTH_REQUIRED` / 原错误（给必须登录的命令用）。
fn require_token(core: &Core) -> Result<(String, String), AppError> {
    if !logged_in(&core.settings_snapshot()) {
        logline!("[yt] err code={} detail=login required", codes::AUTH_REQUIRED);
        return Err(auth_required());
    }
    let (t, _) = access_token(core)?;
    Ok((t, current_proxy(core)))
}

/// 发一次 TVHTML5 写动作（`like/like` / `browse/edit_playlist` / `subscription/subscribe`…）。
fn write_action(core: &Core, path: &str, body: Value, what: &str) -> Result<(), AppError> {
    let (token, proxy) = require_token(core)?;
    match ytapi::tv_json(&proxy, &token, path, &body, std::time::Duration::from_secs(15)) {
        Ok(_) => {
            logline!("[yt] {what} ok");
            Ok(())
        }
        Err(e) => {
            logline!(
                "[yt] {what} failed code={} detail={}",
                e.code,
                e.detail.as_deref().unwrap_or("")
            );
            Err(e)
        }
    }
}

/// `yt_account_import_subs{limit}` → `{total, added, skipped}`。
///
/// 流程：读订阅频道（≤limit）→ 每个频道 `https://www.youtube.com/channel/<UC…>` 登记成 `channel` 源（去重）→
/// 新建的源交给后台线程 3 并发拉视频（每源完成 emit `yt-source-updated`，前端边收边刷新）。
pub fn account_import_subs(core: &Arc<Core>, limit: i64) -> Result<Value, AppError> {
    let limit = limit.clamp(1, 200) as usize;
    let (token, _) = access_token(core)?;
    let proxy = current_proxy(core);
    let channels = ytapi::fetch_sub_channels(&proxy, &token, limit)?;
    let total = channels.len();
    let mut added_sources = 0usize;
    let mut new_ids: Vec<String> = Vec::new();
    for ch in &channels {
        let url = format!("https://www.youtube.com/channel/{}", ch.id);
        match library::add_source_stub(core, "channel", &url, &ch.name) {
            Ok(Some(src)) => {
                added_sources += 1;
                new_ids.push(src.id);
            }
            Ok(None) => {}
            Err(e) => logline!("[yt] import_subs stub failed channel={} code={}", ch.id, e.code),
        }
    }
    let skipped = total.saturating_sub(added_sources);
    logline!(
        "[yt] import_subs total={} added={} skipped={} (limit={})",
        total,
        added_sources,
        skipped,
        limit
    );
    if !new_ids.is_empty() {
        library::spawn_refresh_sources(core, new_ids);
    }
    Ok(json!({ "total": total, "added": added_sources, "skipped": skipped }))
}

fn check_vid(vid: &str) -> Result<&str, AppError> {
    let v = vid.trim();
    if url::is_vid(v) {
        Ok(v)
    } else {
        Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"))
    }
}

/// `yt_account_set_like{vid, liked}` → `{liked}`：TVHTML5 `like/like` / `like/removelike`
/// （协议对齐 MyDouyin `client.go::SetLiked`）。未登录 → `AUTH_REQUIRED`。
pub fn account_set_like(core: &Core, vid: &str, liked: bool) -> Result<Value, AppError> {
    let v = check_vid(vid)?;
    let ep = if liked { "like/like" } else { "like/removelike" };
    write_action(core, ep, json!({ "target": { "videoId": v } }), "set_like")?;
    Ok(json!({ "liked": liked }))
}

/// `yt_account_add_watch_later{vid}` → `{added: true}`：TVHTML5 `browse/edit_playlist`
/// 往 `WL` 加一条（协议对齐 MyDouyin `playlists.go::AddToWatchLater`）。
pub fn account_add_watch_later(core: &Core, vid: &str) -> Result<Value, AppError> {
    let v = check_vid(vid)?;
    let body = json!({
        "playlistId": "WL",
        "actions": [{ "addedVideoId": v, "action": "ACTION_ADD_VIDEO" }],
    });
    write_action(core, "browse/edit_playlist", body, "add_watch_later")?;
    Ok(json!({ "added": true }))
}

/// `yt_account_remove_watch_later{vid}` → `{removed: true}`：TVHTML5 `browse/edit_playlist`
/// 从 `WL` 移除一条（`ACTION_REMOVE_VIDEO_BY_VIDEO_ID`；对齐 MyDouyin `RemoveFromWatchLater`）。
pub fn account_remove_watch_later(core: &Core, vid: &str) -> Result<Value, AppError> {
    let v = check_vid(vid)?;
    let body = json!({
        "playlistId": "WL",
        "actions": [{ "removedVideoId": v, "action": "ACTION_REMOVE_VIDEO_BY_VIDEO_ID" }],
    });
    write_action(core, "browse/edit_playlist", body, "remove_watch_later")?;
    Ok(json!({ "removed": true }))
}

/// `yt_set_subscribed{cid, subscribed}` → `{subscribed}`：TVHTML5 `subscription/subscribe` |
/// `subscription/unsubscribe`（`{channelIds:[cid]}`；对齐 MyDouyin `SetSubscribed`）。未登录 → `AUTH_REQUIRED`。
pub fn set_subscribed(core: &Core, cid: &str, subscribed: bool) -> Result<Value, AppError> {
    let c = cid.trim();
    if !crate::domain::feed::is_uc(c) {
        return Err(AppError::with_detail(codes::URL_INVALID, "cid must be UC + 22 chars"));
    }
    let ep = if subscribed { "subscription/subscribe" } else { "subscription/unsubscribe" };
    write_action(core, ep, json!({ "channelIds": [c] }), "set_subscribed")?;
    Ok(json!({ "subscribed": subscribed }))
}

/// `yt_ai_summarize{vid}`：
/// - `tube.ai.base_url` 或 `tube.ai.model` 为空 → `AI_NOT_CONFIGURED`，**不发任何网络请求**；
/// - 已配置 → 未实现 → `NETWORK`（detail "ai summarize not implemented in v1"）。
pub fn ai_summarize(core: &Core, _vid: &str) -> Result<Value, AppError> {
    let (base_url, model) = {
        let s = crate::state::settings_lock(core);
        (
            s.pointer("/tube/ai/base_url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
            s.pointer("/tube/ai/model").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
        )
    };
    if base_url.is_empty() || model.is_empty() {
        logline!("[yt] err code={} detail=ai not configured", codes::AI_NOT_CONFIGURED);
        return Err(AppError::with_detail(
            codes::AI_NOT_CONFIGURED,
            "tube.ai.base_url / tube.ai.model not configured",
        ));
    }
    let detail = "ai summarize not implemented in v1";
    logline!("[yt] err code={} detail={detail}", codes::NETWORK);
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
    fn runtime_empty_by_default() {
        let rt = AuthRuntime::default();
        assert!(rt.tokens.is_none());
        assert!(rt.pending.is_none());
    }
}
