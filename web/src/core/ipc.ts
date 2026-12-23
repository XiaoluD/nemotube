// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/ipc.ts —— 86 条 yt_* 命令的唯一 TS 封装（IPC.md v1.9 §2）
//
// 约定：
//  • 命令名 / 入参键名一律照 IPC.md 原文（snake_case；后端 tauri command 用 rename_all="snake_case"）；
//  • 统一把 {ok:true,value} | {ok:false,error} 解包成 Result<T>，**不 throw**（invoke 异常也折成 Result）；
//  • 非 Tauri 环境（浏览器 `npm run dev` 预览）自动走 core/mock.ts；Tauri 里绝不启用 mock。
// ─────────────────────────────────────────────────────────────────────────────

import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "./mock";
import type {
  AddSourceResult,
  AddWatchLaterResult,
  CaptionsResult,
  ChannelPageResult,
  AppError,
  AppIcon,
  AuthLoginStartResult,
  AuthPollResult,
  AuthStatus,
  BiliFeedResult,
  BiliFollowingsResult,
  BiliFavFoldersResult,
  BiliHistoryResult,
  BiliPageResult,
  BiliQrPollResult,
  BiliQrResult,
  BiliRankingResult,
  BiliVideoPageResult,
  BiliWatchLaterResult,
  CommentSort,
  CommentsListResult,
  CommentsRepliesResult,
  DyFeedResult,
  DyFeedPageResult,
  DyFollowingResult,
  DyHotResult,
  DyLikesResult,
  DyUserVideosResult,
  DownloadListResult,
  DownloadStartResult,
  PlatWatchLaterClearResult,
  DyLoginPollResult,
  DyRelatedResult,
  DyWatchLaterResult,
  DyWebLoginStartResult,
  Empty,
  EnhanceResult,
  FavListResult,
  HistoryListResult,
  HomeFeedResult,
  PlatAuthStatus,
  PlatLoginResult,
  SubsFeedResult,
  HideChannelResult,
  HideVideoResult,
  LibraryFeedResult,
  LibraryKind,
  RemoveWatchLaterResult,
  SetSubscribedResult,
  ImportSubsResult,
  KernelInfo,
  ListVideosArgs,
  ListVideosResult,
  ParsedUrl,
  ProbeResult,
  QualityResult,
  RefreshSourceResult,
  ResolveLinkResult,
  Result,
  SearchPageResult,
  SearchResult,
  SetAppIconResult,
  SetLikeResult,
  Settings,
  SettingsSection,
  SettingsSetResult,
  SpeedResult,
  Source,
  SubtitleResult,
  SuggestResult,
  SummarizeResult,
  WatchDetail,
} from "./types";

/** 当前是否运行在 Tauri WebView 里（Tauri 2 注入 __TAURI_INTERNALS__）。 */
export const IS_TAURI: boolean = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function isTauri(): boolean {
  return IS_TAURI;
}

/** 去掉 undefined 的键（可选参数不传，而不是传 null）。 */
function compact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(args)) {
    if (args[k] !== undefined) out[k] = args[k];
  }
  return out;
}

function badEnvelope(detail: string): Result<never> {
  return { ok: false, error: { code: "YTDLP_FAIL_UNKNOWN", detail } };
}

/** 统一出口：Tauri → invoke；浏览器预览 → mock。任何异常都折成 {ok:false}，永不 throw。 */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<Result<T>> {
  const payload = args ? compact(args) : {};
  if (!IS_TAURI) return mockInvoke<T>(cmd, payload);
  try {
    const raw = await invoke<Result<T>>(cmd, payload);
    if (raw && typeof raw === "object" && typeof (raw as { ok?: unknown }).ok === "boolean") {
      return raw;
    }
    return badEnvelope(`ipc: ${cmd}: bad envelope`);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return badEnvelope(`ipc: ${cmd}: ${detail}`);
  }
}

function asError(e: unknown): AppError {
  if (e && typeof e === "object" && "code" in e) return e as AppError;
  return { code: "YTDLP_FAIL_UNKNOWN", detail: String(e) };
}

// ───────────────────────── A · 探活与设置（4） ─────────────────────────

/** #1 yt_probe {} → { ytdlp, mpv, kernel, proxy } */
export function ytProbe(): Promise<Result<ProbeResult>> {
  return call<ProbeResult>("yt_probe");
}

/** #2 yt_kernel_info {} → { version, contract, ops, events } */
export function ytKernelInfo(): Promise<Result<KernelInfo>> {
  return call<KernelInfo>("yt_kernel_info");
}

/** #3 yt_settings_get {} → { schema_version, shell, tube } */
export function ytSettingsGet(): Promise<Result<Settings>> {
  return call<Settings>("yt_settings_get");
}

/** #4 yt_settings_set { section, patch } → { section, rejected }（patch 浅合并一层） */
export function ytSettingsSet(section: SettingsSection, patch: object): Promise<Result<SettingsSetResult>> {
  return call<SettingsSetResult>("yt_settings_set", { section, patch });
}

// ───────────────────────── B · URL 与播放（7） ─────────────────────────

/** #5 yt_parse_url { text } → { kind, id, url }（纯本地正则，不触网） */
export function ytParseUrl(text: string): Promise<Result<ParsedUrl>> {
  return call<ParsedUrl>("yt_parse_url", { text });
}

/** #6 yt_play { vid? , url? }（二选一必填）→ { started: true } */
export function ytPlay(target: { vid?: string; url?: string }): Promise<Result<{ started: true }>> {
  return call<{ started: true }>("yt_play", { vid: target.vid, url: target.url });
}

/** #7 yt_play_from_clipboard {} → { started: true }；未命中回 URL_INVALID */
export function ytPlayFromClipboard(): Promise<Result<{ started: true }>> {
  return call<{ started: true }>("yt_play_from_clipboard");
}

/** #8 yt_stop {} → {}（切行前必须先发） */
export function ytStop(): Promise<Result<Empty>> {
  return call<Empty>("yt_stop");
}

/** #9 yt_set_paused { paused } → {} */
export function ytSetPaused(paused: boolean): Promise<Result<Empty>> {
  return call<Empty>("yt_set_paused", { paused });
}

/** #10 yt_seek { pos } → { applied }（松手才发；拖动过程只改本地 pos） */
export function ytSeek(pos: number): Promise<Result<{ applied: boolean }>> {
  return call<{ applied: boolean }>("yt_seek", { pos });
}

/** #11 yt_set_volume { volume }（0–100）→ {} */
export function ytSetVolume(volume: number): Promise<Result<Empty>> {
  return call<Empty>("yt_set_volume", { volume });
}

/** #38 yt_player_geometry { l, t, r, b, host_w, host_h, epoch } → {}（M1.5 内嵌画面：前端量 .po-screen 内缩量后上报；host_w/host_h 传 0 = 隐藏） */
export function ytPlayerGeometry(
  l: number,
  t: number,
  r: number,
  b: number,
  hostW: number,
  hostH: number,
  epoch: number,
): Promise<Result<Empty>> {
  return call<Empty>("yt_player_geometry", { l, t, r, b, host_w: hostW, host_h: hostH, epoch });
}

// ───────────────────────── C · 订阅库（5） ─────────────────────────

/** #12 yt_add_source { url } → { source, added } */
export function ytAddSource(url: string): Promise<Result<AddSourceResult>> {
  return call<AddSourceResult>("yt_add_source", { url });
}

/** #13 yt_refresh_source { id } → { source, new_count } */
export function ytRefreshSource(id: string): Promise<Result<RefreshSourceResult>> {
  return call<RefreshSourceResult>("yt_refresh_source", { id });
}

/** #14 yt_remove_source { id } → {} */
export function ytRemoveSource(id: string): Promise<Result<Empty>> {
  return call<Empty>("yt_remove_source", { id });
}

/** #15 yt_rename_source { id, name } → { source } */
export function ytRenameSource(id: string, name: string): Promise<Result<{ source: Source }>> {
  return call<{ source: Source }>("yt_rename_source", { id, name });
}

/** #16 yt_list_videos { view, src?, query?, filter?, offset?, limit? } → { total, items }（纯本地，0 网络） */
export function ytListVideos(args: ListVideosArgs): Promise<Result<ListVideosResult>> {
  return call<ListVideosResult>("yt_list_videos", { ...args });
}

// ───────────────────────── D · 搜索 / 字幕 / 摘要（3） ─────────────────────────

/** #17 yt_search { q } → { items }（≤20；硬超时 8s → NETWORK） */
export function ytSearch(q: string): Promise<Result<SearchResult>> {
  return call<SearchResult>("yt_search", { q });
}

/** #18 yt_fetch_subs { vid } → { text, lang }（v1.5 摘要抽屉；P01 无入口） */
export function ytFetchSubs(vid: string): Promise<Result<SubtitleResult>> {
  return call<SubtitleResult>("yt_fetch_subs", { vid });
}

/** #19 yt_ai_summarize { vid } → { text }（v1.5；P01 无入口） */
export function ytAiSummarize(vid: string): Promise<Result<SummarizeResult>> {
  return call<SummarizeResult>("yt_ai_summarize", { vid });
}

// ───────────────────────── E · 历史与收藏（6） ─────────────────────────

/** #20 yt_history_add { vid, watched_s, dur? } → {}（同 vid 覆盖） */
export function ytHistoryAdd(vid: string, watched_s: number, dur?: number): Promise<Result<Empty>> {
  return call<Empty>("yt_history_add", { vid, watched_s, dur });
}

/** #21 yt_history_list { offset?, limit? } → { total, items }（按 at desc） */
export function ytHistoryList(args?: { offset?: number; limit?: number }): Promise<Result<HistoryListResult>> {
  return call<HistoryListResult>("yt_history_list", { ...(args ?? {}) });
}

/** #22 yt_history_clear {scope?} → {}；scope = "youtube"|"bili"|"douyin" 只清该平台，"" / 缺省清全部 */
export function ytHistoryClear(scope?: string): Promise<Result<Empty>> {
  return call<Empty>("yt_history_clear", { scope: scope ?? "" });
}

/** #23 yt_fav_add { vid } → { added: true }（幂等） */
export function ytFavAdd(vid: string): Promise<Result<{ added: true }>> {
  return call<{ added: true }>("yt_fav_add", { vid });
}

/** #24 yt_fav_remove { vid } → { removed }（幂等） */
export function ytFavRemove(vid: string): Promise<Result<{ removed: boolean }>> {
  return call<{ removed: boolean }>("yt_fav_remove", { vid });
}

/** #25 yt_fav_list { offset?, limit? } → { total, items }（按 added_at desc） */
export function ytFavList(args?: { offset?: number; limit?: number }): Promise<Result<FavListResult>> {
  return call<FavListResult>("yt_fav_list", { ...(args ?? {}) });
}

// ───────────────────────── F · 增强层与图标（2） ─────────────────────────

/** #26 yt_enhance_get { vid, need? } → { sb, da }（永不报错给 UI） */
export function ytEnhanceGet(vid: string, need?: ("sb" | "da")[]): Promise<Result<EnhanceResult>> {
  return call<EnhanceResult>("yt_enhance_get", { vid, need });
}

/** #27 yt_set_app_icon { id } → { ok, applied } */
export function ytSetAppIcon(id: AppIcon): Promise<Result<SetAppIconResult>> {
  return call<SetAppIconResult>("yt_set_app_icon", { id });
}

// ───────────────────────── G · 账号（8） ─────────────────────────

/** #28 yt_auth_status {} → { logged_in, account }（纯本地，不触网） */
export function ytAuthStatus(): Promise<Result<AuthStatus>> {
  return call<AuthStatus>("yt_auth_status");
}

/** #29 yt_auth_login_start {} → { user_code, verification_url, expires_in, interval } */
export function ytAuthLoginStart(): Promise<Result<AuthLoginStartResult>> {
  return call<AuthLoginStartResult>("yt_auth_login_start");
}

/**
 * #30 yt_auth_login_poll { device_code } → { state, account? }
 * 契约注：v1.2 的 login_start 出参不含 device_code —— 前端把 user_code 原样填入 device_code 传给后端
 * （后端按传入值查内存里的 pending flow；M2.5 若出参补 device_code，这里优先用 user_code 的约定不变）。
 */
export function ytAuthLoginPoll(device_code: string): Promise<Result<AuthPollResult>> {
  return call<AuthPollResult>("yt_auth_login_poll", { device_code });
}

/** #31 yt_auth_cancel {} → {} */
export function ytAuthCancel(): Promise<Result<Empty>> {
  return call<Empty>("yt_auth_cancel");
}

/** #32 yt_auth_logout {} → {} */
export function ytAuthLogout(): Promise<Result<Empty>> {
  return call<Empty>("yt_auth_logout");
}

/** #33 yt_account_import_subs { limit? } → { total, added, skipped } */
export function ytAccountImportSubs(limit?: number): Promise<Result<ImportSubsResult>> {
  return call<ImportSubsResult>("yt_account_import_subs", { limit });
}

/** #34 yt_account_set_like { vid, liked } → { liked } */
export function ytAccountSetLike(vid: string, liked: boolean): Promise<Result<SetLikeResult>> {
  return call<SetLikeResult>("yt_account_set_like", { vid, liked });
}

/** #35 yt_account_add_watch_later { vid } → { added: true } */
export function ytAccountAddWatchLater(vid: string): Promise<Result<AddWatchLaterResult>> {
  return call<AddWatchLaterResult>("yt_account_add_watch_later", { vid });
}

// ───────────────────────── H · 评论（2 · 只读） ─────────────────────────

/** #36 yt_comments_list { vid, cursor?, sort? } → { items, cursor, total? }（≤20 条/页） */
export function ytCommentsList(args: { vid: string; cursor?: string; sort?: CommentSort }): Promise<Result<CommentsListResult>> {
  return call<CommentsListResult>("yt_comments_list", { ...args });
}

/** #37 yt_comments_replies { vid, cid, cursor? } → { items, cursor }（≤20 条/页） */
export function ytCommentsReplies(args: { vid: string; cid: string; cursor?: string }): Promise<Result<CommentsRepliesResult>> {
  return call<CommentsRepliesResult>("yt_comments_replies", { ...args });
}

// ───────────────────────── I · 内容发现（7） ─────────────────────────

/** #39 yt_home_feed { cursor? } → { items, cursor, source }（登录 = 账号个性化推荐；匿名 = 主题墙） */
export function ytHomeFeed(cursor?: string): Promise<Result<HomeFeedResult>> {
  return call<HomeFeedResult>("yt_home_feed", { cursor });
}

/** #46 yt_subs_feed { cursor?, params? } → { items, cursor, channels }（账号订阅动态 FEsubscriptions） */
export function ytSubsFeed(args: { cursor?: string; params?: string } = {}): Promise<Result<SubsFeedResult>> {
  return call<SubsFeedResult>("yt_subs_feed", { ...args });
}

/** #40 yt_search_page { q, sort?, upload?, kind?, cursor? } → { items, cursor } */
export function ytSearchPage(args: { q: string; sort?: string; upload?: string; kind?: string; cursor?: string }): Promise<Result<SearchPageResult>> {
  return call<SearchPageResult>("yt_search_page", { ...args });
}

/** #41 yt_watch_detail { vid } → watch 页详情（标题 / 频道 / 简介 / 点赞 / 相关推荐 / 画质档 / 字幕轨） */
export function ytWatchDetail(vid: string): Promise<Result<WatchDetail>> {
  return call<WatchDetail>("yt_watch_detail", { vid });
}

/** #42 yt_channel_page { cid, cursor? } → 频道页（头部 + 视频网格） */
export function ytChannelPage(cid: string, cursor?: string): Promise<Result<ChannelPageResult>> {
  return call<ChannelPageResult>("yt_channel_page", { cid, cursor });
}

/** #43 yt_captions { vid, lang?, translate? } → { lang, cues, translated }（timedtext json3，毫秒；translate 时译成中文） */
export function ytCaptions(vid: string, lang?: string, translate?: boolean): Promise<Result<CaptionsResult>> {
  return call<CaptionsResult>("yt_captions", { vid, lang, translate });
}

/** #44 yt_set_speed { speed } → { speed }（0.25–4.0） */
export function ytSetSpeed(speed: number): Promise<Result<SpeedResult>> {
  return call<SpeedResult>("yt_set_speed", { speed });
}

/** #45 yt_set_quality { height, pos?, paused? } → { applied, height } */
export function ytSetQuality(height: number, pos?: number, paused?: boolean): Promise<Result<QualityResult>> {
  return call<QualityResult>("yt_set_quality", { height, pos, paused });
}

// ───────────────────────── J · 账号媒体库 / 订阅管理 / 推荐屏蔽（5 · v1.6） ─────────────────────────

/** #47 yt_library_feed { kind, cursor? } → { items, cursor }（账号稍后观看 / 赞过的视频 / 观看记录；需登录） */
export function ytLibraryFeed(args: { kind: LibraryKind; cursor?: string }): Promise<Result<LibraryFeedResult>> {
  return call<LibraryFeedResult>("yt_library_feed", { kind: args.kind, cursor: args.cursor });
}

/** #48 yt_account_remove_watch_later { vid } → { removed: true } */
export function ytAccountRemoveWatchLater(vid: string): Promise<Result<RemoveWatchLaterResult>> {
  return call<RemoveWatchLaterResult>("yt_account_remove_watch_later", { vid });
}

/** #49 yt_set_subscribed { cid, subscribed } → { subscribed } */
export function ytSetSubscribed(cid: string, subscribed: boolean): Promise<Result<SetSubscribedResult>> {
  return call<SetSubscribedResult>("yt_set_subscribed", { cid, subscribed });
}

/** #50 yt_hide_video { vid, hide } → { videos, channels }（本地屏蔽：首页 / 订阅动态不再出现） */
export function ytHideVideo(vid: string, hide: boolean): Promise<Result<HideVideoResult>> {
  return call<HideVideoResult>("yt_hide_video", { vid, hide });
}

/** #51 yt_hide_channel { cid, name?, hide } → { channels }（本地屏蔽整个频道） */
export function ytHideChannel(cid: string, hide: boolean, name?: string): Promise<Result<HideChannelResult>> {
  return call<HideChannelResult>("yt_hide_channel", { cid, name, hide });
}

// ───────────────────────── K · 哔哩哔哩 / 抖音（10 · v1.7） ─────────────────────────

/** #52 yt_resolve_link { text } → { kind, id, url }（分享文案 / 短链 → 规范可播链接；B 站 av 号转 BV） */
export function ytResolveLink(text: string): Promise<Result<ResolveLinkResult>> {
  return call<ResolveLinkResult>("yt_resolve_link", { text });
}

/** #53 yt_bili_feed { fresh_idx? } → { items, next_fresh_idx }（B 站首页推荐；「换一批」递增 fresh_idx） */
export function ytBiliFeed(fresh_idx?: number): Promise<Result<BiliFeedResult>> {
  return call<BiliFeedResult>("yt_bili_feed", { fresh_idx });
}

/** #54 yt_bili_popular { page? } → { items, has_more, page }（B 站热门） */
export function ytBiliPopular(page?: number): Promise<Result<BiliPageResult>> {
  return call<BiliPageResult>("yt_bili_popular", { page });
}

/** #55 yt_bili_ranking { rid? } → { items }（B 站排行；rid=0 全站 / 1 动画 / 4 游戏 / 36 科技 …） */
export function ytBiliRanking(rid?: number): Promise<Result<BiliRankingResult>> {
  return call<BiliRankingResult>("yt_bili_ranking", { rid });
}

/** #56 yt_bili_search { keyword, page?, order? } → { items, has_more, page }（order ∈ ""/click/pubdate/dm/stow/totalrank/scores） */
export function ytBiliSearch(keyword: string, page?: number, order?: string): Promise<Result<BiliPageResult>> {
  return call<BiliPageResult>("yt_bili_search", { keyword, page, order });
}

/** #57 yt_bili_suggest { keyword } → { items }（B 站搜索建议） */
export function ytBiliSuggest(keyword: string): Promise<Result<SuggestResult>> {
  return call<SuggestResult>("yt_bili_suggest", { keyword });
}

/** #58 yt_dy_feed { refresh_index? } → { items, next_refresh_index }（抖音首页推荐流） */
export function ytDyFeed(refresh_index?: number): Promise<Result<DyFeedResult>> {
  return call<DyFeedResult>("yt_dy_feed", { refresh_index });
}

/** #59 yt_dy_related { aweme_id } → { items }（抖音相关推荐；aweme_id 可带 dy: 前缀） */
export function ytDyRelated(aweme_id: string): Promise<Result<DyRelatedResult>> {
  return call<DyRelatedResult>("yt_dy_related", { aweme_id });
}

/** #60 yt_dy_hot {} → { items }（抖音热榜） */
export function ytDyHot(): Promise<Result<DyHotResult>> {
  return call<DyHotResult>("yt_dy_hot");
}

/** #61 yt_dy_suggest { keyword } → { items }（抖音搜索建议；抖音搜索本身需登录，前端只展示建议） */
export function ytDySuggest(keyword: string): Promise<Result<SuggestResult>> {
  return call<SuggestResult>("yt_dy_suggest", { keyword });
}

// ───────────────────────── L · B 站 / 抖音账号（20 · v1.8 · P4） ─────────────────────────

/** #62 yt_bili_auth_status {} → { logged_in, account }（纯本地读盘，不触网） */
export function ytBiliAuthStatus(): Promise<Result<PlatAuthStatus>> {
  return call<PlatAuthStatus>("yt_bili_auth_status");
}

/** #63 yt_bili_qr_generate {} → { qrcode_key, url, size, cells }（cells = 每行 '1'/'0' 的二维码矩阵） */
export function ytBiliQrGenerate(): Promise<Result<BiliQrResult>> {
  return call<BiliQrResult>("yt_bili_qr_generate");
}

/** #64 yt_bili_qr_poll { qrcode_key } → { state, message, account? }（waiting / scanned / confirmed / expired；约 2s 轮询） */
export function ytBiliQrPoll(qrcode_key: string): Promise<Result<BiliQrPollResult>> {
  return call<BiliQrPollResult>("yt_bili_qr_poll", { qrcode_key });
}

/** #65 yt_bili_cookie_login { cookie } → { logged_in, account }（必须含 SESSDATA + bili_jct） */
export function ytBiliCookieLogin(cookie: string): Promise<Result<PlatLoginResult>> {
  return call<PlatLoginResult>("yt_bili_cookie_login", { cookie });
}

/** #66 yt_bili_logout {} → { logged_in: false, account: null } */
export function ytBiliLogout(): Promise<Result<PlatAuthStatus>> {
  return call<PlatAuthStatus>("yt_bili_logout");
}

/** #67 yt_bili_followings { pn? } → { items, total, has_more, page } */
export function ytBiliFollowings(pn?: number): Promise<Result<BiliFollowingsResult>> {
  return call<BiliFollowingsResult>("yt_bili_followings", { pn });
}

/** #68 yt_bili_fav_folders {} → { items: [{ id, name, count }] } */
export function ytBiliFavFolders(): Promise<Result<BiliFavFoldersResult>> {
  return call<BiliFavFoldersResult>("yt_bili_fav_folders");
}

/** #69 yt_bili_fav_videos { media_id, page? } → { items, has_more, page } */
export function ytBiliFavVideos(media_id: number, page?: number): Promise<Result<BiliVideoPageResult>> {
  return call<BiliVideoPageResult>("yt_bili_fav_videos", { media_id, page });
}

/** #70 yt_bili_watch_later {} → { items }（稍后观看，带 progress?） */
export function ytBiliWatchLater(): Promise<Result<BiliWatchLaterResult>> {
  return call<BiliWatchLaterResult>("yt_bili_watch_later");
}

/** #71 yt_bili_history { max?, view_at? } → { items, has_more, cursor: { max, view_at } } */
export function ytBiliHistory(max?: number, view_at?: number): Promise<Result<BiliHistoryResult>> {
  return call<BiliHistoryResult>("yt_bili_history", { max, view_at });
}

/** #72 yt_bili_user_videos { mid, page? } → { items, has_more, page }（UP 主空间投稿） */
export function ytBiliUserVideos(mid: number, page?: number): Promise<Result<BiliVideoPageResult>> {
  return call<BiliVideoPageResult>("yt_bili_user_videos", { mid, page });
}

/** #73 yt_dy_auth_status {} → { logged_in, account }（纯本地读盘） */
export function ytDyAuthStatus(): Promise<Result<PlatAuthStatus>> {
  return call<PlatAuthStatus>("yt_dy_auth_status");
}

/** #74 yt_dy_web_login_start {} → { opened: true }（打开内置登录窗加载 douyin.com） */
export function ytDyWebLoginStart(): Promise<Result<DyWebLoginStartResult>> {
  return call<DyWebLoginStartResult>("yt_dy_web_login_start");
}

/** #75 yt_dy_login_poll {} → { state, message, account? }（waiting / confirmed / closed；约 1.5s 轮询） */
export function ytDyLoginPoll(): Promise<Result<DyLoginPollResult>> {
  return call<DyLoginPollResult>("yt_dy_login_poll");
}

/** #76 yt_dy_cookie_login { cookie } → { logged_in, account }（必须含 sessionid 或 sessionid_ss） */
export function ytDyCookieLogin(cookie: string): Promise<Result<PlatLoginResult>> {
  return call<PlatLoginResult>("yt_dy_cookie_login", { cookie });
}

/** #77 yt_dy_logout {} → { logged_in: false, account: null } */
export function ytDyLogout(): Promise<Result<PlatAuthStatus>> {
  return call<PlatAuthStatus>("yt_dy_logout");
}

/** #78 yt_dy_following { offset? } → { items, has_more, offset } */
export function ytDyFollowing(offset?: number): Promise<Result<DyFollowingResult>> {
  return call<DyFollowingResult>("yt_dy_following", { offset });
}

/** #79 yt_dy_collections { cursor? } → { items, has_more, cursor }（收藏） */
export function ytDyCollections(cursor?: number): Promise<Result<DyFeedPageResult>> {
  return call<DyFeedPageResult>("yt_dy_collections", { cursor });
}

/** #80 yt_dy_watchlater { offset? } → { items, has_more, offset }（稍后看） */
export function ytDyWatchLater(offset?: number): Promise<Result<DyWatchLaterResult>> {
  return call<DyWatchLaterResult>("yt_dy_watchlater", { offset });
}

/** #81 yt_dy_history { cursor? } → { items, has_more, cursor }（观看历史，最新在前） */
export function ytDyHistory(cursor?: number): Promise<Result<DyFeedPageResult>> {
  return call<DyFeedPageResult>("yt_dy_history", { cursor });
}

/** #82 yt_dy_likes { max_cursor? } → { items, has_more, cursor }（抖音「喜欢」列表） */
export function ytDyLikes(max_cursor?: number): Promise<Result<DyLikesResult>> {
  return call<DyLikesResult>("yt_dy_likes", { max_cursor });
}

/** #83 yt_dy_user_videos { sec_uid, max_cursor? } → { items, has_more, cursor, sec_uid }（抖音用户公开投稿） */
export function ytDyUserVideos(sec_uid: string, max_cursor?: number): Promise<Result<DyUserVideosResult>> {
  return call<DyUserVideosResult>("yt_dy_user_videos", { sec_uid, max_cursor });
}

/** #84 yt_plat_watchlater_clear { platform } → { cleared }（B 站 / 抖音账号稍后看全部清理） */
export function ytPlatWatchLaterClear(platform: "bili" | "douyin"): Promise<Result<PlatWatchLaterClearResult>> {
  return call<PlatWatchLaterClearResult>("yt_plat_watchlater_clear", { platform });
}

/** #85 yt_download_start { vid, platform? } → { id, status, title, platform, dir } */
export function ytDownloadStart(vid: string, platform?: "youtube" | "bili" | "douyin"): Promise<Result<DownloadStartResult>> {
  return call<DownloadStartResult>("yt_download_start", { vid, platform });
}

/** #86 yt_download_list {} → { dir, items }（下载任务表，前端轮询 1.5s） */
export function ytDownloadList(): Promise<Result<DownloadListResult>> {
  return call<DownloadListResult>("yt_download_list");
}

/** 调试 / 测试用：把任意异常对象规整成 AppError。 */
export { asError };
