// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/types.ts
//
// 与 docs/DATA-MODEL.md v1.2 和 docs/IPC.md v1.7（61 命令 / 7 事件 / 12 错误码）
// 逐字镜像：字段名一律 snake_case，不转 camel。改这里 = 改契约（四处同改，见 IPC.md 头部）。
// ─────────────────────────────────────────────────────────────────────────────

/* ══════════════ 通用封装 ══════════════ */

/** IPC 统一返回：不 throw。 */
export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

/** Rust 侧出参为 `{}` 的命令。 */
export type Empty = Record<string, never>;

/** 12 条封闭错误码（IPC.md §4.1）。 */
export type ErrorCode =
  | "URL_INVALID"
  | "YTDLP_MISSING"
  | "YTDLP_FAIL_BOT"
  | "YTDLP_FAIL_UNAVAILABLE"
  | "YTDLP_FAIL_UNKNOWN"
  | "PROXY_UNREACHABLE"
  | "NETWORK"
  | "MPV_NO_FIRST_FRAME"
  | "MPV_UNAVAILABLE"
  | "AI_NOT_CONFIGURED"
  | "AUTH_REQUIRED"
  | "AUTH_FAILED";

/** 动作枚举（IPC.md §4.1 末尾）。 */
export type Action =
  | "open_settings"
  | "copy_install_cmd"
  | "copy_upgrade_cmd"
  | "copy_log_path"
  | "retry"
  | "back"
  | "login";

/** Rust 只回 {code, detail?}；中文文案与动作一律由 core/errors.ts 生成。 */
export interface AppError {
  code: ErrorCode;
  detail?: string;
}

/* ══════════════ settings.json v1（DATA-MODEL §2） ══════════════ */

export type Skin = "default" | "graphite" | "paper" | "celadon" | "indigo";
export type Theme = "light" | "dark" | "system";
/** 契约 §6：布局轴 canonical 值域（上游 'native' 已改名 'classic'；不补 'tv'）。旧值 'native' 只在 hydrate 归一时映射 */
export type LayoutMode = "classic" | "focus" | "cinema";
export type AppIcon = "pipe-n" | "fast-forward" | "collide" | "bookmark";
export type Engine = "ytdlp" | "direct";
export type ViewMode = "list" | "grid";
export type SettingsSection = "shell" | "tube";

/** shell 段（壳层所有）。 */
export interface ShellSettings {
  skin: Skin;
  theme: Theme;
  layout: LayoutMode;
  app_icon: AppIcon;
}

export interface AccountSettings {
  account_id: string;
  name: string;
  avatar: string;
  sync_subs: boolean;
  sync_history: boolean;
}

export interface UiSettings {
  view_mode: ViewMode;
}

export interface AiSettings {
  base_url: string;
  model: string;
  api_key_ref: string;
}

export interface SponsorblockSettings {
  enabled: boolean;
  privacy_hash: boolean;
  categories: string[];
}

export interface DeArrowSettings {
  enabled: boolean;
  titles: boolean;
  thumbs: boolean;
}

export interface EnhanceSettings {
  sponsorblock: SponsorblockSettings;
  dearrow: DeArrowSettings;
}

/** tube 段（视频域所有）。 */
export interface TubeSettings {
  proxy: string;
  ytdlp_path: string;
  max_height: number;
  volume: number;
  autoplay_next: boolean;
  auto_sub: boolean;
  sub_lang: string;
  engine: Engine;
  account: AccountSettings;
  ui: UiSettings;
  ai: AiSettings;
  enhance: EnhanceSettings;
}

export interface Settings {
  schema_version: number;
  shell: ShellSettings;
  tube: TubeSettings;
}

/* ══════════════ library.json v1（DATA-MODEL §3） ══════════════ */

export type SourceKind = "channel" | "playlist";

export interface Source {
  /** 主键 src_<ULID>；改名不变 */
  id: string;
  kind: SourceKind;
  /** 规范化后的频道 / 列表 URL */
  url: string;
  /** 频道名 / 列表名（≤80 字符） */
  name: string;
  /** thumbs/av_<source_id>.jpg；失败 → null（前端首字占位） */
  avatar: string | null;
  added_at: number;
  /** 上次成功刷新；null = 从未成功 */
  last_refresh: number | null;
  /** 最近一次刷新失败的错误码；成功即清 null */
  last_error: string | null;
}

export interface Video {
  /** 11 位 ID，主键 */
  vid: string;
  /** 所属源 id */
  src: string;
  title: string;
  channel: string;
  /** 时长秒；0 = 未知 */
  dur: number;
  /** 发布时间（UTC 秒）；0 = 未知（沉底） */
  pub: number;
  thumb: string | null;
  live: boolean;
  /** 播放列表内序号（频道源恒 0） */
  index: number;
  /** 观看数；null = 清单没给 → 整段隐藏 */
  view_count: number | null;
  /** 入库后从未起播成功；first-frame 才置 false */
  unread: boolean;
  /** 刷新时清单里消失 → true 不删除 */
  gone: boolean;
}

/* ══════════════ history.json / favorites.json v1（DATA-MODEL §4 §5） ══════════════ */

export interface HistoryItem {
  vid: string;
  watched_s: number;
  dur: number;
  at: number;
  /** 从 library 关联；library 没有该 vid 时缺省 */
  video?: Video;
}

export interface FavItem {
  vid: string;
  added_at: number;
  /** 从 library 关联；缺省时只显示 vid + 占位 */
  video?: Video;
}

/* ══════════════ A · 探活与设置 ══════════════ */

export interface ProbeResult {
  ytdlp: { ok: boolean; path: string; version: string };
  mpv: { ok: boolean };
  kernel: { version: string; contract: string };
  proxy: { ok: boolean; ms: number };
}

export interface KernelInfo {
  version: string;
  contract: string;
  ops: number;
  events: number;
}

export interface SettingsSetResult {
  section: Record<string, unknown>;
  rejected: string[];
}

/* ══════════════ B · URL 与播放 ══════════════ */

export type UrlKind = "video" | "shorts" | "live" | "channel" | "playlist" | "unknown";

export interface ParsedUrl {
  kind: UrlKind;
  id: string | null;
  url: string | null;
}

/* ══════════════ C · 订阅库 ══════════════ */

export type VideoView = "inbox" | "channel" | "playlist" | "all";
export type VideoFilter = "all" | "unread";

export interface ListVideosArgs {
  view: VideoView;
  src?: string;
  query?: string;
  filter?: VideoFilter;
  offset?: number;
  limit?: number;
}

export interface ListVideosResult {
  total: number;
  items: Video[];
}

export interface AddSourceResult {
  source: Source;
  added: number;
}

export interface RefreshSourceResult {
  source: Source;
  new_count: number;
}

/* ══════════════ D · 搜索 / 字幕 / 摘要 ══════════════ */

export interface SearchResult {
  items: Video[];
}

export interface SubtitleResult {
  text: string;
  lang: string;
}

export interface SummarizeResult {
  text: string;
}

/* ══════════════ E · 历史与收藏 ══════════════ */

export interface HistoryListResult {
  total: number;
  items: HistoryItem[];
}

export interface FavListResult {
  total: number;
  items: FavItem[];
}

/* ══════════════ F · 增强层与图标 ══════════════ */

export interface SkipSegment {
  category: string;
  s: number;
  e: number;
  uuid: string;
  action: string;
}

export interface DeArrowTitle {
  text: string;
  locked: boolean;
}

export interface DeArrowThumb {
  url: string;
  orig: number;
}

export interface EnhanceResult {
  sb: SkipSegment[];
  da: { titles: DeArrowTitle[]; thumbs: DeArrowThumb[] };
}

export interface SetAppIconResult {
  ok: boolean;
  applied: boolean;
}

/* ══════════════ G · 账号（TV OAuth · 标准档） ══════════════ */

export interface AccountBrief {
  account_id: string;
  name: string;
  avatar: string;
}

export interface AuthAccount extends AccountBrief {
  /** access token 到期 UTC 秒 */
  expires_at: number;
}

export interface AuthStatus {
  logged_in: boolean;
  account: AuthAccount | null;
}

export interface AuthLoginStartResult {
  /** 8 位，如 K4P-9QX2（展示原样） */
  user_code: string;
  verification_url: string;
  expires_in: number;
  interval: number;
}

export type AuthPollState = "pending" | "slow_down" | "success" | "expired" | "failed";

export interface AuthPollResult {
  state: AuthPollState;
  account?: AccountBrief;
}

export interface ImportSubsResult {
  total: number;
  added: number;
  skipped: number;
}

export interface SetLikeResult {
  liked: boolean;
}

export interface AddWatchLaterResult {
  added: true;
}

/* ══════════════ H · 评论（只读） ══════════════ */

export interface Comment {
  cid: string;
  author: string;
  author_id?: string;
  avatar?: string;
  /** 纯文本（不渲染 HTML；换行保留） */
  text: string;
  likes: number;
  pinned: boolean;
  hearted: boolean;
  /** UTC 秒；解析不出给 0 */
  published_at: number;
  /** 顶层评论 ≤3 条；回复项恒 [] */
  replies_preview: Comment[];
}

export type CommentSort = "top" | "new";

export interface CommentsListResult {
  items: Comment[];
  cursor: string | null;
  /** 原样字符串（如 "2,464,084 条评论"），可能缺省 */
  total?: string;
  /** B 站匿名每页最多 3 条且无翻页；全量多于当前条数时为 true（v1.7） */
  limited?: boolean;
}

export interface CommentsRepliesResult {
  items: Comment[];
  cursor: string | null;
}


/* ══════════════ 内容发现（InnerTube 直连 · 首页 / 搜索 / 详情 / 频道 / 字幕） ══════════════ */

/** 首页 / 搜索 / 相关推荐 / 频道页共用的视频条目（后端 `feed::feed_items`） */
export interface FeedVideo {
  vid: string;
  title: string;
  channel: string;
  channel_id: string;
  /** 时长秒；0 = 直播或未知 */
  dur: number;
  live: boolean;
  /** 原样英文文本（"1,234 views" / "2 days ago"），缺省为空串 */
  views_text: string;
  published_text: string;
  /** 角标文本（"New" / "Live" / "4K" …），缺省为空串 */
  badge: string;
  /** 0–100：观看进度（账号观看记录 FEhistory 的 tile 百分比；其它来源恒 0） */
  progress?: number;
  /** B 站 / 抖音条目自带封面 URL（缺省 = YouTube，走 ntimg://localhost/v/<vid>） */
  thumb?: string;
}

export interface HomeFeedResult {
  items: FeedVideo[];
  /** 下一页 token；空串 = 没有更多（匿名主题墙恒为空串） */
  cursor: string;
  /** account = 登录态个性化推荐；topic = 匿名主题墙 */
  source: "account" | "topic";
}

/** 订阅页频道 tab（TV 订阅页每个频道一个 tab；params 传回 ytSubsFeed 即筛该频道） */
export interface SubsChannel {
  id: string;
  name: string;
  params: string;
}

export interface SubsFeedResult {
  items: FeedVideo[];
  cursor: string;
  /** 只在第一页（cursor 为空）返回 */
  channels: SubsChannel[];
}

export interface SearchPageResult {
  items: FeedVideo[];
  cursor: string | null;
}

export interface CaptionTrack {
  lang: string;
  name: string;
}

export interface WatchDetail {
  vid: string;
  title: string;
  channel: string;
  channel_id: string;
  handle: string;
  subs_text: string;
  avatar: string;
  views_text: string;
  published_text: string;
  description: string;
  likes: number | null;
  likes_text: string;
  duration: number;
  heights: number[];
  captions: CaptionTrack[];
  related: FeedVideo[];
  /** 是否已订阅该频道（TV `subscribeButtonRenderer.subscribed`；未登录恒 false） */
  subscribed: boolean;
  /** 是否已点赞（TV `likeButtonRenderer.likeStatus == "LIKE"`；未登录恒 false） */
  liked: boolean;
  /** 来源（v1.7；缺省 = youtube） */
  source?: "youtube" | "bili" | "douyin";
  /** 规范网页地址（B 站 / 抖音；缺省走 YouTube watch?v=） */
  web_url?: string;
  /** 统计串（抖音：`N 评论 · N 收藏 · N 分享`；缺省为空串） */
  stats_text?: string;
  /** 标签（B 站；缺省为空） */
  tags?: string[];
}

export interface ChannelPageResult {
  id: string;
  name: string;
  handle: string;
  avatar: string;
  banner: string;
  subs_text: string;
  videos_text: string;
  description: string;
  items: FeedVideo[];
  cursor: string | null;
  /** 当前账号是否已订阅该频道（首屏且有登录态才读；匿名 / 续页缺省 false） */
  subscribed?: boolean;
}

export interface CaptionCue {
  /** 起始毫秒 */
  t: number;
  /** 时长毫秒 */
  d: number;
  text: string;
}

export interface CaptionsResult {
  lang: string;
  cues: CaptionCue[];
  /** translate=true 且至少有一句被译成中文时为 true */
  translated?: boolean;
}

/* ══════════════ J · 账号媒体库 / 订阅管理 / 推荐屏蔽（v1.6） ══════════════ */

/** yt_library_feed 的 kind：稍后观看 VLWL / 赞过的视频 VLLL / 观看记录 FEhistory */
export type LibraryKind = "watch_later" | "liked" | "history";

export interface LibraryFeedResult {
  items: FeedVideo[];
  /** 下一页 token；空串 = 没有更多 */
  cursor: string;
}

export interface RemoveWatchLaterResult {
  removed: true;
}

export interface SetSubscribedResult {
  subscribed: boolean;
}

export interface HiddenChannel {
  id: string;
  name: string;
}

/** yt_hide_video 出参：当前全部本地屏蔽清单 */
export interface HideVideoResult {
  videos: string[];
  channels: HiddenChannel[];
}

/** yt_hide_channel 出参 */
export interface HideChannelResult {
  channels: HiddenChannel[];
}

export interface SpeedResult {
  speed: number;
}

export interface QualityResult {
  applied: boolean;
  height: number;
}

/* ══════════════ K · 哔哩哔哩 / 抖音（10 · v1.7） ══════════════ */

/** yt_resolve_link 出参：分享文案 / 短链 → 规范链接（kind 同 UrlKind 语义，B 站/抖音只出 video） */
export interface ResolveLinkResult {
  kind: string;
  id: string | null;
  url: string | null;
}

/** yt_bili_feed 出参 */
export interface BiliFeedResult {
  items: FeedVideo[];
  /** 下一次「换一批」的 fresh_idx */
  next_fresh_idx: number;
}

/** yt_bili_popular / yt_bili_search 共用出参 */
export interface BiliPageResult {
  items: FeedVideo[];
  has_more: boolean;
  page: number;
}

/** yt_bili_ranking 出参（rid=0 全站 / 1 动画 / 4 游戏 / 36 科技 …，最多 100 条） */
export interface BiliRankingResult {
  items: FeedVideo[];
}

/** yt_bili_suggest / yt_dy_suggest 共用出参 */
export interface SuggestResult {
  items: string[];
}

/** yt_dy_feed 出参 */
export interface DyFeedResult {
  items: FeedVideo[];
  next_refresh_index: number;
}

/** yt_dy_related 出参 */
export interface DyRelatedResult {
  items: FeedVideo[];
}

export interface DyHotItem {
  rank: number;
  word: string;
  hot_value: number;
  hot_text: string;
  label: number;
  view_count: number;
  sentence_id: string;
}

/** yt_dy_hot 出参（抖音热榜） */
export interface DyHotResult {
  items: DyHotItem[];
}

/* ══════════════ 平台账号（B 站 / 抖音 · v1.8 · P4 登录能力） ══════════════ */

/**
 * 平台账号摘要（只回摘要，绝不回 cookie）：
 *  B 站：`{ id, name, face, level, vip_label, vip_status, vip_type }`
 *  抖音：`{ id, name, face, sign, handle, fans, following, works }`
 */
export interface PlatAccount {
  id: string;
  name: string;
  face: string;
  /** B 站：等级（0–6） */
  level?: number;
  /** B 站：会员标签文案（"年度大会员" / "大会员" / ""） */
  vip_label?: string;
  vip_status?: number;
  vip_type?: number;
  /** 抖音：签名 */
  sign?: string;
  /** 抖音：抖音号（unique_id，缺省 short_id） */
  handle?: string;
  /** 抖音：粉丝数 */
  fans?: number;
  /** 抖音：关注数 */
  following?: number;
  /** 抖音：作品数 */
  works?: number;
}

/** yt_bili_auth_status / yt_dy_auth_status 出参 */
export interface PlatAuthStatus {
  logged_in: boolean;
  account: PlatAccount | null;
}

/** yt_bili_cookie_login / yt_dy_cookie_login 出参 */
export interface PlatLoginResult {
  logged_in: boolean;
  account: PlatAccount | null;
}

/** yt_bili_qr_generate 出参：`cells` = 每行 '1'/'0' 的二维码模块矩阵（size×size，纯 Rust 生成） */
export interface BiliQrResult {
  qrcode_key: string;
  url: string;
  size: number;
  cells: string[];
}

export type BiliQrState = "waiting" | "scanned" | "confirmed" | "expired";

/** yt_bili_qr_poll 出参 */
export interface BiliQrPollResult {
  state: BiliQrState;
  message: string;
  account?: PlatAccount;
}

/** B 站关注列表条目 */
export interface BiliFollowingItem {
  id: string;
  name: string;
  face: string;
  sign: string;
}

/** yt_bili_followings 出参 */
export interface BiliFollowingsResult {
  items: BiliFollowingItem[];
  total: number;
  has_more: boolean;
  page: number;
}

/** B 站收藏夹（文件夹）条目 */
export interface BiliFavFolderItem {
  id: string;
  name: string;
  count: number;
}

/** yt_bili_fav_folders 出参 */
export interface BiliFavFoldersResult {
  items: BiliFavFolderItem[];
}

/** yt_bili_fav_videos / yt_bili_user_videos 共用出参 */
export interface BiliVideoPageResult {
  items: FeedVideo[];
  has_more: boolean;
  page: number;
}

/** yt_bili_watch_later 出参（条目带 progress?） */
export interface BiliWatchLaterResult {
  items: FeedVideo[];
}

/** B 站历史条目：FeedVideo + watched_at（UTC 秒） */
export interface BiliHistoryItem extends FeedVideo {
  watched_at?: number;
}

/** yt_bili_history 出参 */
export interface BiliHistoryResult {
  items: BiliHistoryItem[];
  has_more: boolean;
  cursor: { max: number; view_at: number };
}

/** yt_dy_web_login_start 出参 */
export interface DyWebLoginStartResult {
  opened: boolean;
}

export type DyLoginState = "waiting" | "confirmed" | "closed";

/** yt_dy_login_poll 出参 */
export interface DyLoginPollResult {
  state: DyLoginState;
  message: string;
  account?: PlatAccount;
}

/** 抖音关注条目 */
export interface DyFollowingItem {
  id: string;
  name: string;
  face: string;
  sign: string;
  handle: string;
  fans: number;
}

/** yt_dy_following 出参 */
export interface DyFollowingResult {
  items: DyFollowingItem[];
  has_more: boolean;
  offset: number;
  /** 账号侧关注总数（接口 total；缺省 0 = 未知） */
  total?: number;
}

/** yt_dy_collections / yt_dy_history 共用出参 */
export interface DyFeedPageResult {
  items: FeedVideo[];
  has_more: boolean;
  cursor: number;
}

/** yt_dy_watchlater 出参 */
export interface DyWatchLaterResult {
  items: FeedVideo[];
  has_more: boolean;
  offset: number;
}

/** yt_dy_likes 出参（抖音「喜欢」列表；同收藏分页形状） */
export type DyLikesResult = DyFeedPageResult;

/** yt_dy_user_videos 出参（某抖音用户公开投稿） */
export interface DyUserVideosResult {
  items: FeedVideo[];
  has_more: boolean;
  cursor: number;
  sec_uid: string;
}

/** yt_plat_watchlater_clear 出参（B 站 cleared=true；抖音 cleared=删除条数） */
export interface PlatWatchLaterClearResult {
  cleared: number | boolean;
}

/** yt_download_start 出参 */
export interface DownloadStartResult {
  id: string;
  status: string;
  title: string;
  platform: string;
  dir: string;
}

/** 下载任务（yt_download_list items） */
export interface DownloadTask {
  id: string;
  vid: string;
  platform: string;
  title: string;
  status: "running" | "done" | "error";
  /** 0–100；-1 = 未知总大小 */
  percent: number;
  speed: string;
  file: string;
  error: AppError | null;
}

/** yt_download_list 出参 */
export interface DownloadListResult {
  dir: string;
  items: DownloadTask[];
}

/* ══════════════ 事件载荷（IPC.md §5 · 7 个 yt-* 事件） ══════════════ */

export type PlayPhase = "resolving" | "playing" | "paused" | "stopped";

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  vcodec: string;
  acodec: string;
}

export interface PlayStateEvent {
  phase: PlayPhase;
  vid: string;
  title?: string;
  first_frame_ms?: number;
  pos?: number;
  media?: MediaInfo;
}

export interface TimePosEvent {
  vid: string;
  pos: number;
  duration: number;
}

export interface YtErrorEvent {
  code: ErrorCode;
  detail?: string;
  action?: Action;
}

export interface SourceUpdatedEvent {
  source: Source;
  new_count: number;
}

export interface SkipEvent {
  vid: string;
  category: string;
  from: number;
  to: number;
}

export type AuthChangedState = "logged_out" | "logged_in" | "expired";

export interface AuthChangedEvent {
  state: AuthChangedState;
  account?: AccountBrief;
}
