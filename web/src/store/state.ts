// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · store/state.ts —— AppState 形状、默认值、纯 reducer（不含副作用）
// 副作用（IPC 调用 / 定时器 / 剪贴板）全部在 store.tsx 的 actions 里。
// ─────────────────────────────────────────────────────────────────────────────

import { clamp, nowSec } from "../core/format";
import { wlHas } from "../core/locallib";
import { plList, type PlEntry } from "../core/playlist";
import type {
  AccountSettings,
  AiSettings,
  AppError,
  AuthAccount,
  DownloadTask,
  EnhanceSettings,
  FavItem,
  HistoryItem,
  LayoutMode,
  MediaInfo,
  PlayStateEvent as PlayEv,
  ProbeResult,
  KernelInfo,
  Settings,
  ShellSettings,
  Skin,
  Source,
  Theme,
  TimePosEvent,
  TubeSettings,
  Video,
  ViewMode,
  AppIcon,
  SkipEvent,
  ChannelPageResult,
  DyHotItem,
  FeedVideo,
  LibraryKind,
  PlatAccount,
  SubsChannel,
  WatchDetail,
} from "../core/types";

/* ══════════════ 枚举标签 ══════════════ */

export const SKINS: Skin[] = ["default", "graphite", "paper", "celadon", "indigo"];
/* 皮肤命名对齐基准（UI 文案：默认 / 石墨 / 宣纸 / 青瓷 / 靛蓝；能力仍 5 档） */
export const SKIN_LABEL: Record<Skin, string> = {
  default: "默认",
  graphite: "石墨",
  paper: "宣纸",
  celadon: "青瓷",
  indigo: "靛蓝",
};
export const THEMES: Theme[] = ["light", "dark", "system"];
export const THEME_LABEL: Record<Theme, string> = { light: "浅色", dark: "深色", system: "跟随系统" };
export const APP_ICONS: AppIcon[] = ["pipe-n", "fast-forward", "collide", "bookmark"];
export const APP_ICON_LABEL: Record<AppIcon, string> = {
  "pipe-n": "Pipe N",
  "fast-forward": "快进",
  collide: "碰撞",
  bookmark: "书签",
};

/* ══════════════ 默认设置（DATA-MODEL §2 逐字段） ══════════════ */

/* ══════════════ 布局轴（契约 §6 · 对齐基准 `data-layout` 值域） ══════════════
 * 值域 classic / focus / cinema（上游 'native' 已改名 'classic'；不补 'tv' —— 基准 tv 背后是十尺交互，
 * NemoTube 没有对应物）。归一化只落 hydrate 一处（normalizeSettings）：读旧值 'native'（或任何非法值）
 * 一律写回 'classic'；产物 state 只含 canonical 值，不留运行时映射层。M1.5 恒 classic、不开 UI 开关。 */
export const LAYOUTS: LayoutMode[] = ["classic", "focus", "cinema"];
export function canonicalLayout(raw: unknown): LayoutMode {
  return raw === "focus" || raw === "cinema" ? raw : "classic";
}

export function defaultShell(): ShellSettings {
  return { skin: "default", theme: "system", layout: "classic", app_icon: "pipe-n" };
}
export function defaultAccount(): AccountSettings {
  return { account_id: "", name: "", avatar: "", sync_subs: false, sync_history: false };
}
export function defaultTube(): TubeSettings {
  return {
    proxy: "",
    ytdlp_path: "",
    max_height: 1080,
    volume: 80,
    autoplay_next: true,
    auto_sub: false,
    sub_lang: "zh-Hans,zh,en",
    engine: "ytdlp",
    account: defaultAccount(),
    ui: { view_mode: "list" },
    ai: { base_url: "", model: "", api_key_ref: "keychain" } satisfies AiSettings,
    enhance: {
      sponsorblock: {
        enabled: true,
        privacy_hash: true,
        categories: ["sponsor", "selfpromo", "interaction", "intro", "outro", "music_offtopic"],
      },
      dearrow: { enabled: true, titles: true, thumbs: true },
    } satisfies EnhanceSettings,
  };
}
export function defaultSettings(): Settings {
  return { schema_version: 1, shell: defaultShell(), tube: defaultTube() };
}

/** 把后端返回的 settings 与默认值合并（缺字段补默认；未知键不丢，但 TS 侧忽略）。
 *  **hydrate 归一只在这一处**：旧 settings.json 的 `shell.layout = 'native'`（或任何非 canonical 值）
 *  归一成 `'classic'` 写回产物 —— 下面 reducer 的 hydrate / settings/shell 都经这里，state 里不出现 'native'。 */
export function normalizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== "object") return d;
  const rawShell = (raw.shell ?? {}) as Partial<ShellSettings>;
  const shell: ShellSettings = { ...d.shell, ...rawShell, layout: canonicalLayout(rawShell.layout) };
  const rawTube = (raw.tube ?? {}) as Partial<TubeSettings>;
  const tube: TubeSettings = {
    ...d.tube,
    ...rawTube,
    account: { ...d.tube.account, ...(rawTube.account ?? {}) },
    ui: { ...d.tube.ui, ...(rawTube.ui ?? {}) },
    ai: { ...d.tube.ai, ...(rawTube.ai ?? {}) },
    enhance: {
      sponsorblock: { ...d.tube.enhance.sponsorblock, ...(rawTube.enhance?.sponsorblock ?? {}) },
      dearrow: { ...d.tube.enhance.dearrow, ...(rawTube.enhance?.dearrow ?? {}) },
    },
  };
  return { schema_version: typeof raw.schema_version === "number" ? raw.schema_version : d.schema_version, shell, tube };
}

/* ══════════════ 视图 / 播放 / UI 形状 ══════════════ */

export type ViewKind = "inbox" | "history" | "favorites" | "watchlater" | "channel" | "playlist";
/** 内容页路由（MyDouyin 式内容客户端）：首页 / 列表（订阅·历史·收藏，走 view）/ 搜索 / YouTube 频道页 /
 *  抖音喜欢 / 下载任务 / 全局播放清单。
 *  观看页不在这里：它由 play.overlay 驱动（覆盖在内容页之上，返回即可回到原页面与滚动位置）。 */
export type Page = "home" | "list" | "search" | "ytchannel" | "likes" | "downloads" | "playlist";

/** 平台（v1.7 顶层模型）：YouTube / B站 / 抖音 同级、各带独立用户体系（订阅 · 搜索 · 历史 · 收藏 · 稍后看）。
 *  左侧「切换卡」改 ui.platform；首页 / 搜索 / 列表（历史收藏稍后看订阅）/ 账号都按当前平台分派。 */
export type Platform = "youtube" | "bili" | "douyin";
export const PLATFORMS: Platform[] = ["youtube", "bili", "douyin"];
export const PLATFORM_LABEL: Record<Platform, string> = { youtube: "YouTube", bili: "B站", douyin: "抖音" };

/** vid → 所属平台：`bili:BV…` → bili；`dy:…` → douyin；其余 11 位 → youtube。 */
export function platformOfVid(vid: string): Platform {
  if (vid.startsWith("bili:")) return "bili";
  if (vid.startsWith("dy:")) return "douyin";
  return "youtube";
}
/** 该 vid 是否属于某平台（历史 / 收藏 / 稍后看 按平台隔离的判据）。 */
export function vidInPlatform(vid: string, p: Platform): boolean {
  return platformOfVid(vid) === p;
}

/** 记住上次停留的平台（localStorage `nemotube.platform.v1`；读写异常静默回退 youtube）。 */
const PLATFORM_KEY = "nemotube.platform.v1";
export function loadStoredPlatform(): Platform {
  try {
    if (typeof localStorage === "undefined") return "youtube";
    const v = localStorage.getItem(PLATFORM_KEY);
    return v === "bili" || v === "douyin" || v === "youtube" ? v : "youtube";
  } catch {
    return "youtube";
  }
}
export function storePlatform(p: Platform): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(PLATFORM_KEY, p);
  } catch {
    /* 隐私模式 / 配额满：忽略 */
  }
}

/** 右侧「小助手」栏默认折叠（v2：未设置 = 折叠；'0' = 展开。旧键 v1 作废 → 老用户也回到「默认折叠」）。 */
const ASST_KEY = "nemotube.assistant.v2";
export function loadStoredAssistant(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(ASST_KEY) !== "0";
  } catch {
    return true;
  }
}
export function storeAssistant(collapsed: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(ASST_KEY, collapsed ? "1" : "0");
  } catch {
    /* 隐私模式 / 配额满：忽略 */
  }
}

/** 第二栏「锁定」图标（需求 4）：锁定后点击第一栏 / 切平台不换第二栏清单（清单被钉在当前模式/平台）。
 *  持久化 localStorage `nemotube.lcol.lock.v1`。 */
const LCOL_LOCK_KEY = "nemotube.lcol.lock.v1";
export function loadStoredLcolLock(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(LCOL_LOCK_KEY) === "1";
  } catch {
    return false;
  }
}
export function storeLcolLock(on: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(LCOL_LOCK_KEY, on ? "1" : "0");
  } catch {
    /* 隐私模式 / 配额满：忽略 */
  }
}

/** 第二栏清单模式（锁定钉住用） */
export type ListColMode = "continue" | "history" | "favorites" | "watchlater" | "subs" | "channel";
/** 第二栏锁定快照：锁定时钉住的清单模式 / 平台 / 视图 / 源 */
export interface LcolPin {
  mode: ListColMode;
  platform: Platform;
  view: ViewKind;
  srcId: string | null;
}

/** 稍后观看筛选（需求 11）：全部 / 未看完 / 已看完 */
export type WlFilter = "all" | "unfinished" | "finished";

/** 第二栏清单模式（纯函数：ListCol 与锁定快照共用同一份推导） */
export function listModeOf(page: Page, view: ViewKind): ListColMode {
  if (page === "home" || page === "search" || page === "likes" || page === "downloads" || page === "playlist") return "continue";
  if (page === "ytchannel") return "channel";
  if (view === "history") return "history";
  if (view === "favorites") return "favorites";
  if (view === "watchlater") return "watchlater";
  return "subs";
}

/** YouTube 订阅频道头像缓存（订阅 tab 本身不带头像 → 首次见到某频道时用 yt_channel_page 补抓一次，缓存本机） */
const FACE_KEY = "nemotube.ytface.v1";
export function loadStoredYtFaces(): Record<string, string> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(FACE_KEY);
    if (!raw) return {};
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && val) out[k] = val;
    }
    return out;
  } catch {
    return {};
  }
}
export function storeYtFaces(faces: Record<string, string>): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(FACE_KEY, JSON.stringify(faces));
  } catch {
    /* 隐私模式 / 配额满：忽略 */
  }
}

/** B 站首页栏目：推荐（换一批）/ 热门（分页）/ 排行（分区 rid）。 */
export type BiliTab = "feed" | "popular" | "ranking";
/** 抖音首页栏目：推荐流（换一批）/ 热榜。 */
export type DyTab = "feed" | "hot";

export interface BiliSlice {
  tab: BiliTab;
  items: FeedVideo[];
  /** 下一次「换一批」要带的 fresh_idx（后端 next_fresh_idx 回填；初始 1） */
  freshIdx: number;
  /** 热门当前页（1 起） */
  page: number;
  hasMore: boolean;
  /** 排行分区：0 全站 / 1 动画 / 4 游戏 / 36 知识 … */
  rid: number;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyBili(): BiliSlice {
  return { tab: "feed", items: [], freshIdx: 1, page: 0, hasMore: false, rid: 0, loading: false, loadingMore: false, loaded: false, error: null };
}

export interface DySlice {
  tab: DyTab;
  items: FeedVideo[];
  /** 下一次换一批要带的 refresh_index（后端 next_refresh_index 回填；初始 1） */
  refreshIdx: number;
  hot: DyHotItem[];
  hotLoaded: boolean;
  hotLoading: boolean;
  hotError: AppError | null;
  loading: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyDy(): DySlice {
  return { tab: "feed", items: [], refreshIdx: 1, hot: [], hotLoaded: false, hotLoading: false, hotError: null, loading: false, loaded: false, error: null };
}

/* ══════════════ 平台账号（B 站 / 抖音 · v1.8 · P4 登录能力） ══════════════ */

/** 单个平台的账号登录态（只存摘要，cookie 永远不进前端状态） */
export interface PlatAuthState {
  logged_in: boolean;
  account: PlatAccount | null;
}

export function emptyPlatAuth(): PlatAuthState {
  return { logged_in: false, account: null };
}

/** B 站 / 抖音 登录后的云列表键：同一时刻第二栏只展示一份 */
export type PlatListKey =
  | "bili_followings"
  | "bili_fav_folders"
  | "bili_fav_videos"
  | "bili_watch_later"
  | "bili_history"
  | "bili_user_videos"
  | "dy_following"
  | "dy_collections"
  | "dy_watch_later"
  | "dy_history"
  | "dy_user_videos"
  | "dy_likes";

/** 关注 / 空间条目（B 站 following 与抖音 following 归一成频道行） */
export interface PlatChannel {
  id: string;
  name: string;
  sign: string;
  /** 频道头像 URL（v1.9：关注列表抓取头像；空串 = 无头像，回落首字色块） */
  face?: string;
  /** 抖音号（B 站恒空） */
  handle?: string;
  fans?: number;
}

/** 抖音「喜欢」切片（第一栏 · 喜欢）：yt_dy_likes 分页 */
export interface DyLikesSlice {
  items: FeedVideo[];
  cursor: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyDyLikes(): DyLikesSlice {
  return { items: [], cursor: 0, hasMore: false, loading: false, loadingMore: false, loaded: false, error: null };
}

/** 下载任务切片（第一栏 · 下载）：yt_download_list 轮询快照 */
export interface DownloadsSlice {
  dir: string;
  items: DownloadTask[];
  loading: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyDownloads(): DownloadsSlice {
  return { dir: "", items: [], loading: false, loaded: false, error: null };
}

/** B 站收藏夹（文件夹）条目 */
export interface PlatFolder {
  id: string;
  name: string;
  count: number;
}

/** 平台云列表切片：关注 / 收藏夹（文件夹 → 夹内视频）/ 稍后看 / 历史 / UP 空间投稿 */
export interface PlatListSlice {
  key: PlatListKey | "";
  items: FeedVideo[];
  channels: PlatChannel[];
  folders: PlatFolder[];
  /** 当前打开的收藏夹（返回上一级用） */
  folderId: string;
  folderName: string;
  /** 当前打开的空间 UP（mid / 名称） */
  mid: string;
  midName: string;
  /** 分页游标：B 站 fav_videos / user_videos = page；B 站 history = max + view_at；抖音 = offset / cursor */
  page: number;
  max: number;
  viewAt: number;
  cursor: number;
  /** 账号侧总数（B 站 / 抖音 关注列表接口给的 total；0 = 未知） */
  total: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyPlatList(): PlatListSlice {
  return {
    key: "",
    items: [],
    channels: [],
    folders: [],
    folderId: "",
    folderName: "",
    mid: "",
    midName: "",
    page: 0,
    max: 0,
    viewAt: 0,
    cursor: 0,
    total: 0,
    hasMore: false,
    loading: false,
    loadingMore: false,
    loaded: false,
    error: null,
  };
}

export interface HomeSlice {
  items: FeedVideo[];
  /** 下一页 token；空串 = 没有更多 */
  cursor: string;
  /** "" 未加载 / "account" 登录态个性化推荐 / "topic" 匿名主题墙 */
  source: "" | "account" | "topic";
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

/** 订阅页（账号订阅动态）：所有已订阅频道的最新上传混排 + 频道 tab 筛选 */
export interface SubsSlice {
  items: FeedVideo[];
  cursor: string;
  channels: SubsChannel[];
  /** 当前选中的频道 tab（params；"" = 全部） */
  params: string;
  channelId: string;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyHome(): HomeSlice {
  return { items: [], cursor: "", source: "", loading: false, loadingMore: false, loaded: false, error: null };
}

export function emptySubs(): SubsSlice {
  return { items: [], cursor: "", channels: [], params: "", channelId: "", loading: false, loadingMore: false, loaded: false, error: null };
}

/** 账号媒体库（稍后观看 / 赞过的视频 / 观看记录）：当前 kind 的列表 */
export interface LibSlice {
  kind: LibraryKind | "";
  items: FeedVideo[];
  cursor: string;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: AppError | null;
}

export function emptyLib(kind: LibraryKind | "" = ""): LibSlice {
  return { kind, items: [], cursor: "", loading: false, loadingMore: false, loaded: false, error: null };
}

export interface SearchSlice {
  /** 来源固定 = 所在平台键（state.searches[youtube|bili|douyin]）；各平台关键词 / 结果 / 排序互相独立 */
  q: string;
  /** YouTube：relevance/views/date/rating；B 站：order（""/click/pubdate/dm/stow/totalrank/scores） */
  sort: string;
  upload: string;
  kind: string;
  items: FeedVideo[];
  /** YouTube 下一页 token */
  cursor: string | null;
  /** B 站当前页（1 起） */
  page: number;
  /** B 站是否还有下一页 */
  hasMore: boolean;
  /** 抖音：搜索建议词（匿名不开放关键词搜索） */
  suggest: string[];
  suggestLoading: boolean;
  suggestErr: AppError | null;
  loading: boolean;
  loadingMore: boolean;
  error: AppError | null;
  searched: boolean;
}

export function emptySearch(): SearchSlice {
  return {
    q: "",
    sort: "",
    upload: "",
    kind: "",
    items: [],
    cursor: null,
    page: 0,
    hasMore: false,
    suggest: [],
    suggestLoading: false,
    suggestErr: null,
    loading: false,
    loadingMore: false,
    error: null,
    searched: false,
  };
}

export interface ChannelSlice {
  cid: string;
  data: ChannelPageResult | null;
  items: FeedVideo[];
  cursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: AppError | null;
  /** 当前账号是否已订阅该频道（来自 yt_channel_page.subscribed） */
  subscribed: boolean;
}

export interface WatchSlice {
  vid: string | null;
  detail: WatchDetail | null;
  loading: boolean;
  error: AppError | null;
  descOpen: boolean;
  speed: number;
  /** 0 = 自动（跟随设置 max_height / 最高档）；否则为选中的高度档（如 720） */
  quality: number;
  liked: boolean;
  /** 是否已订阅该视频频道（来自 yt_watch_detail.subscribed） */
  subscribed: boolean;
  /** 本次观看是否已加入「稍后观看」 */
  addedWL: boolean;
}
export type UiPhase = "idle" | "resolving" | "playing" | "paused" | "stopped" | "error";
/** 设置页分页（'shortcuts' = 设置 › 快捷键，读 components/shortcuts.ts） */
export type SettingsTab = "appearance" | "playback" | "shortcuts" | "network" | "account" | "about";

/* ══════════════ 抽屉清单（契约 §4 · 单一关闭出口） ══════════════
 * 编译期常量、不进 state；**数组顺序 = Esc 关闭优先级**（首个命中即关）。
 * 新增成员不补映射 → isDrawerOpen / closeDrawerField 的 switch 直接 TS 报错。
 * play.overlay / error / 退全屏 留 Esc 链尾，不进本清单（基准同样排除）。
 * shortcutsOpen 是 `?` 浮层，排在清单之后、overlay 之前，同样不做 DrawerId。 */
export const DRAWER_IDS = ["dialog", "menu", "palette", "addSource", "settings", "comment"] as const;
export type DrawerId = (typeof DRAWER_IDS)[number];

/** 列表里的一行（inbox/channel/playlist 只有 video；history/favorites 带附加字段）。 */
export interface StageRow {
  video: Video;
  /** history/favorites 里 library 已无此 vid（只显示 vid + 占位） */
  missing?: boolean;
  watched_s?: number;
  hist_dur?: number;
  at?: number;
}

export interface PlayInfo {
  phase: UiPhase;
  vid: string | null;
  title: string | null;
  channel: string | null;
  /** 列表缓存时长（仅提示；真实时长以 media.duration 为准） */
  durHint: number;
  pos: number;
  duration: number;
  media: MediaInfo | null;
  first_frame_ms?: number;
  error: AppError | null;
  /** 覆盖态：stage 被播放面覆盖（返回列表后保留滚动位置） */
  overlay: boolean;
  /** 重试目标（yt_play 入参） */
  target: { vid?: string; url?: string } | null;
}

export function idlePlay(): PlayInfo {
  return {
    phase: "idle",
    vid: null,
    title: null,
    channel: null,
    durHint: 0,
    pos: 0,
    duration: 0,
    media: null,
    error: null,
    overlay: false,
    target: null,
  };
}

export interface ToastItem {
  id: number;
  text: string;
  kind: "info" | "ok" | "error";
  actionLabel?: string;
  onAction?: () => void;
}

export interface AutoplayPending {
  vid: string;
  title: string;
  channel: string;
  dur: number;
  /** Date.now() 毫秒；到点自动播 */
  deadline: number;
}

export interface ConfirmDialog {
  kind: "confirm";
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}
export interface RenameDialog {
  kind: "rename";
  srcId: string;
  initial: string;
}
export type DialogState = ConfirmDialog | RenameDialog;

export interface SourceMenuState {
  srcId: string;
  x: number;
  y: number;
}

export interface UiState {
  /** 非 null = 设置弹层打开，值为当前分页（投影 effect 据此写 body.settings-view） */
  settingsTab: SettingsTab | null;
  paletteOpen: boolean;
  addOpen: boolean;
  commentOpen: boolean;
  /** `?` 快捷键浮层（ShortcutsOverlay；类名 .kbd-help-scrim，不属 DRAWER_IDS） */
  shortcutsOpen: boolean;
  /** 壳层窗口全屏（F / nowbar 全屏按钮 / 再点 nowbar 左侧） */
  fullscreen: boolean;
  /** 刷新全部订阅进行中（stage 头图标旋转；期间重复点忽略） */
  refreshing: boolean;
  /** 侧栏 inline 过滤框（#q）当前输入：非空时过滤 rail 源列表与舞台列表行 */
  railQuery: string;
  /** ⌘F 聚焦侧栏过滤框：每次 +1 当信号用（>0 才触发 focus，避免首屏抢焦） */
  railFocusTick: number;
  /** 侧栏收起（rail-head 图钉键；收起 = 宽 0） */
  railCollapsed: boolean;
  /** 当前内容页（首页 / 列表 / 搜索 / 频道） */
  page: Page;
  /** 当前平台（左侧切换卡）：首页 / 搜索 / 订阅 / 历史 / 收藏 / 稍后看 / 账号 全部按它分派 */
  platform: Platform;
  /** 右栏「小助手」收起（§26 四栏壳：true = 44px 竖条，false = 展开；默认折叠 · 需求 3） */
  asstCollapsed: boolean;
  /** 第二栏锁定开关 + 锁定快照（需求 4：锁定后点第一栏 / 切平台不换第二栏清单） */
  lcolLocked: boolean;
  lcolPin: LcolPin | null;
  /** 历史 / 收藏 / 稍后看：「本机 list」开关（true = 看本机记录，false = 账号云列表） */
  localList: boolean;
  /** 稍后观看筛选：全部 / 未看完 / 已看完 */
  wlFilter: WlFilter;
  /** YouTube 首页栏目（第二栏 chips）：all / podcast / gaming / music / mix / live / travel / football / recent / watched / discover */
  ytChip: string;
  /** 返回栈（一层）：从首页进搜索 / 频道页时记下来处 */
  backPage: Page | null;
  /** ⌘F / 打开搜索页：每次 +1 当信号用（顶栏搜索框 focus） */
  searchTick: number;
}

/** DRAWER_IDS 里的某一项当前是否开着（Esc / hideAll / anyOpen 共用同一份判据）。 */
export function isDrawerOpen(state: AppState, id: DrawerId): boolean {
  switch (id) {
    case "dialog":
      return state.dialog !== null;
    case "menu":
      return state.menu !== null;
    case "palette":
      return state.ui.paletteOpen;
    case "addSource":
      return state.ui.addOpen;
    case "settings":
      return state.ui.settingsTab !== null;
    case "comment":
      return state.ui.commentOpen;
  }
}

/** 关掉某一个抽屉（Esc 与 ui patch、actions.closeDrawer 共用同一份清法；没开则原样返回）。 */
export function closeDrawerField(state: AppState, id: DrawerId): AppState {
  if (!isDrawerOpen(state, id)) return state;
  switch (id) {
    case "dialog":
      return { ...state, dialog: null };
    case "menu":
      return { ...state, menu: null };
    case "palette":
      return { ...state, ui: { ...state.ui, paletteOpen: false } };
    case "addSource":
      return { ...state, ui: { ...state.ui, addOpen: false } };
    case "settings":
      return { ...state, ui: { ...state.ui, settingsTab: null } };
    case "comment":
      return { ...state, ui: { ...state.ui, commentOpen: false } };
  }
}

export interface AppState {
  settings: Settings;
  probe: ProbeResult | null;
  kernelInfo: KernelInfo | null;
  auth: { logged_in: boolean; account: AuthAccount | null };
  /** 真实 Source 覆盖层（来自 add/refresh/rename 返回与 yt-source-updated） */
  knownSources: Source[];
  /** 聚合用目录：yt_list_videos({view:"inbox", limit:200}) 的结果 */
  catalog: Video[];
  playlistTotals: Record<string, number>;
  favIds: string[];
  favItems: FavItem[];
  favTotal: number;
  historyItems: HistoryItem[];
  historyTotal: number;
  stage: { rows: StageRow[]; total: number; loading: boolean };
  view: ViewKind;
  srcId: string | null;
  unreadOnly: boolean;
  play: PlayInfo;
  ui: UiState;
  toasts: ToastItem[];
  skip: SkipEvent | null;
  autoplay: AutoplayPending | null;
  dialog: DialogState | null;
  menu: SourceMenuState | null;
  /** 「现在」（UTC 秒）：每 30 秒推进一次，驱动「2 小时前」这类相对时间文案 */
  nowTick: number;
  home: HomeSlice;
  subs: SubsSlice;
  /** 三平台各自独立的搜索切片（切平台不丢结果、不串关键词） */
  searches: Record<Platform, SearchSlice>;
  ytchannel: ChannelSlice;
  watch: WatchSlice;
  lib: LibSlice;
  bili: BiliSlice;
  dy: DySlice;
  /** B 站 / 抖音 账号登录态（各自独立用户体系；凭据在本机 0600 文件） */
  platAuth: Record<"bili" | "dy", PlatAuthState>;
  /** 平台云列表（仅登录后使用；同一时刻只展示一份） */
  plist: PlatListSlice;
  /** 抖音「喜欢」（第一栏 · 喜欢） */
  dyLikes: DyLikesSlice;
  /** 下载任务（第一栏 · 下载） */
  downloads: DownloadsSlice;
  /** 全局播放清单（本机 localStorage 同步） */
  playlist: PlEntry[];
  /** 播放清单连续播放队列：vids = 播放顺序；idx = 当前/即将播的下标；null = 未启用连续播放 */
  plQueue: { vids: string[]; idx: number } | null;
  /** YouTube 频道头像缓存（channel_id → avatar URL；订阅清单 / 频道页共用） */
  ytFaces: Record<string, string>;
}

/** 只改某一个平台的搜索切片（其余平台原样保留）。 */
function setSearch(state: AppState, p: Platform, fn: (s: SearchSlice) => SearchSlice): AppState {
  return { ...state, searches: { ...state.searches, [p]: fn(state.searches[p]) } };
}

export function initialState(): AppState {
  return {
    settings: defaultSettings(),
    probe: null,
    kernelInfo: null,
    auth: { logged_in: false, account: null },
    knownSources: [],
    catalog: [],
    playlistTotals: {},
    favIds: [],
    favItems: [],
    favTotal: 0,
    historyItems: [],
    historyTotal: 0,
    stage: { rows: [], total: 0, loading: true },
    view: "inbox",
    srcId: null,
    unreadOnly: false,
    play: idlePlay(),
    ui: {
      settingsTab: null,
      paletteOpen: false,
      addOpen: false,
      commentOpen: false,
      shortcutsOpen: false,
      fullscreen: false,
      refreshing: false,
      railQuery: "",
      railFocusTick: 0,
      railCollapsed: false,
      page: "home",
      platform: loadStoredPlatform(),
      asstCollapsed: loadStoredAssistant(),
      lcolLocked: loadStoredLcolLock(),
      lcolPin: null,
      localList: false,
      wlFilter: "all",
      ytChip: "all",
      backPage: null,
      searchTick: 0,
    },
    toasts: [],
    skip: null,
    autoplay: null,
    dialog: null,
    menu: null,
    nowTick: nowSec(),
    home: emptyHome(),
    subs: emptySubs(),
    searches: { youtube: emptySearch(), bili: emptySearch(), douyin: emptySearch() },
    ytchannel: { cid: "", data: null, items: [], cursor: null, loading: false, loadingMore: false, error: null, subscribed: false },
    watch: { vid: null, detail: null, loading: false, error: null, descOpen: false, speed: 1, quality: 0, liked: false, subscribed: false, addedWL: false },
    lib: emptyLib(),
    bili: emptyBili(),
    dy: emptyDy(),
    platAuth: { bili: emptyPlatAuth(), dy: emptyPlatAuth() },
    plist: emptyPlatList(),
    dyLikes: emptyDyLikes(),
    downloads: emptyDownloads(),
    playlist: plList(),
    plQueue: null,
    ytFaces: loadStoredYtFaces(),
  };
}

/** history/favorites 里 library 缺 video 时的占位（gone=true 标记）。 */
export function synthVideo(vid: string, dur: number): Video {
  return {
    vid,
    src: "",
    title: vid,
    channel: "",
    dur: dur > 0 ? dur : 0,
    pub: 0,
    thumb: null,
    live: false,
    index: 0,
    view_count: null,
    unread: false,
    gone: true,
  };
}

/* ══════════════ Msg ══════════════ */

export type Msg =
  | { type: "hydrate"; settings: Settings }
  | { type: "settings/shell"; patch: Partial<ShellSettings> }
  | { type: "settings/tube"; patch: Partial<TubeSettings> }
  | { type: "probe"; probe: ProbeResult }
  | { type: "kernel"; info: KernelInfo }
  | { type: "auth"; auth: { logged_in: boolean; account: AuthAccount | null } }
  | { type: "sources"; sources: Source[] }
  | { type: "source/remove"; id: string }
  | { type: "catalog"; videos: Video[] }
  | { type: "playlistTotals"; totals: Record<string, number> }
  | { type: "favorites"; items?: FavItem[]; total: number; ids?: string[] }
  | { type: "fav/toggle"; vid: string; on: boolean }
  | { type: "history"; items?: HistoryItem[]; total: number }
  | { type: "stage"; rows: StageRow[]; total: number; loading?: boolean }
  | { type: "view"; view: ViewKind; srcId: string | null }
  | { type: "unreadOnly"; on: boolean }
  | { type: "play/prepare"; vid: string; title: string | null; channel: string | null; dur: number }
  | { type: "play/state"; ev: PlayEv; ended?: boolean }
  | { type: "play/timepos"; ev: TimePosEvent }
  | { type: "play/pos"; pos: number }
  | { type: "play/error"; error: AppError; target?: { vid?: string; url?: string } | null }
  | { type: "play/clearError" }
  | { type: "play/overlay"; on: boolean }
  | { type: "ui"; patch: Partial<UiState> }
  | { type: "toast/add"; toast: ToastItem }
  | { type: "toast/remove"; id: number }
  | { type: "skip"; ev: SkipEvent | null }
  | { type: "autoplay"; pending: AutoplayPending | null }
  | { type: "dialog"; dialog: DialogState | null }
  | { type: "menu"; menu: SourceMenuState | null }
  | { type: "tick"; now: number }
  | { type: "escape" }
  | { type: "page"; page: Page; back: Page | null }
  | { type: "home/start"; append: boolean }
  | { type: "home/ok"; items: FeedVideo[]; cursor: string; source: "account" | "topic"; append: boolean }
  | { type: "home/err"; error: AppError; append: boolean }
  | { type: "subs/start"; params: string; channelId: string; append: boolean }
  | { type: "subs/ok"; items: FeedVideo[]; cursor: string; channels: SubsChannel[]; append: boolean }
  | { type: "subs/err"; error: AppError; append: boolean }
  | { type: "platform"; platform: Platform }
  | { type: "search/start"; q: string; sort: string; upload: string; kind: string; platform?: Platform }
  /** 重置某个平台的搜索切片（清空结果 / 建议，保留或显式传入关键词）；platform 缺省 = 当前平台 */
  | { type: "search/platform"; platform?: Platform; q?: string; searched?: boolean }
  | { type: "search/more"; platform?: Platform }
  | { type: "search/ok"; items: FeedVideo[]; cursor: string | null; append: boolean; page?: number; hasMore?: boolean; platform?: Platform }
  | { type: "search/err"; error: AppError; append: boolean; platform?: Platform }
  | { type: "search/ui"; patch: Partial<Pick<SearchSlice, "sort" | "upload" | "kind">>; platform?: Platform }
  | { type: "search/suggest/start"; q: string; platform?: Platform }
  | { type: "search/suggest/ok"; q: string; items: string[]; platform?: Platform }
  | { type: "search/suggest/err"; q: string; error: AppError; platform?: Platform }
  | { type: "bili/tab"; tab: BiliTab; rid?: number }
  | { type: "bili/start"; append: boolean }
  | { type: "bili/ok"; items: FeedVideo[]; append: boolean; freshIdx?: number; page?: number; hasMore?: boolean }
  | { type: "bili/err"; error: AppError; append: boolean }
  | { type: "dy/tab"; tab: DyTab }
  | { type: "dy/start"; append: boolean }
  | { type: "dy/ok"; items: FeedVideo[]; append: boolean; refreshIdx?: number }
  | { type: "dy/err"; error: AppError; append: boolean }
  | { type: "dy/hot/start" }
  | { type: "dy/hot/ok"; items: DyHotItem[] }
  | { type: "dy/hot/err"; error: AppError }
  | { type: "watch/related"; vid: string; items: FeedVideo[] }
  | { type: "channel/start"; cid: string; append: boolean }
  | { type: "channel/ok"; data: ChannelPageResult | null; items: FeedVideo[]; cursor: string | null; append: boolean }
  | { type: "channel/err"; error: AppError; append: boolean }
  | { type: "watch/start"; vid: string }
  | { type: "watch/ok"; detail: WatchDetail }
  | { type: "watch/err"; error: AppError }
  | { type: "watch/ui"; patch: Partial<Pick<WatchSlice, "descOpen" | "speed" | "quality" | "liked" | "subscribed" | "addedWL">> }
  | { type: "channel/sub"; subscribed: boolean }
  | { type: "lib/start"; kind: LibraryKind; append: boolean }
  | { type: "lib/ok"; items: FeedVideo[]; cursor: string; append: boolean }
  | { type: "lib/err"; error: AppError; append: boolean }
  | { type: "lib/remove"; vid: string }
  | { type: "plat/auth"; platform: "bili" | "dy"; status: PlatAuthState }
  | {
      type: "plist/start";
      key: PlatListKey;
      append: boolean;
      folderId?: string;
      folderName?: string;
      mid?: string;
      midName?: string;
    }
  | {
      type: "plist/ok";
      append: boolean;
      items?: FeedVideo[];
      channels?: PlatChannel[];
      folders?: PlatFolder[];
      page?: number;
      max?: number;
      viewAt?: number;
      cursor?: number;
      total?: number;
      hasMore: boolean;
    }
  | { type: "plist/err"; error: AppError; append: boolean }
  | { type: "plist/reset" }
  | { type: "dylikes/start"; append: boolean }
  | { type: "dylikes/ok"; items: FeedVideo[]; cursor: number; hasMore: boolean; append: boolean }
  | { type: "dylikes/err"; error: AppError; append: boolean }
  | { type: "dylikes/reset" }
  | { type: "downloads/start" }
  | { type: "downloads/ok"; dir: string; items: DownloadTask[] }
  | { type: "downloads/err"; error: AppError }
  | { type: "pl"; items: PlEntry[] }
  | { type: "plq"; queue: { vids: string[]; idx: number } | null }
  | { type: "ytfaces"; faces: Record<string, string> }
  | { type: "feed/hide"; vid?: string; cid?: string; name?: string };

/* ══════════════ 小工具 ══════════════ */

function mergeSources(list: Source[], add: Source[]): Source[] {
  if (add.length === 0) return list;
  const map = new Map<string, Source>();
  for (const s of list) map.set(s.id, s);
  for (const s of add) map.set(s.id, s);
  return Array.from(map.values());
}

function mergeFeed(base: FeedVideo[], add: FeedVideo[]): FeedVideo[] {
  if (base.length === 0) return add;
  const seen = new Set(base.map((i) => i.vid));
  const out = [...base];
  for (const it of add) {
    if (!seen.has(it.vid)) {
      seen.add(it.vid);
      out.push(it);
    }
  }
  return out;
}

function applyPlayState(state: AppState, ev: PlayEv, ended: boolean): AppState {
  const p = state.play;

  if (ev.phase === "stopped") {
    // 旧 vid 的迟到 stopped（切行竞态）一律丢弃
    if (ev.vid !== p.vid) return state;
    // 失败链路：宿主先发 yt-error 再补一条 stopped（EOF 之外）——错误态保留，错误面板不得被冲掉
    if (p.phase === "error" && !ended) return state;
    const duration = ev.media?.duration ?? p.duration;
    const rawPos = typeof ev.pos === "number" ? ev.pos : p.pos;
    const pos = ended ? (duration > 0 ? Math.max(rawPos, duration) : rawPos) : rawPos;
    const play: PlayInfo = {
      ...p,
      phase: "stopped",
      pos,
      duration,
      media: ev.media ?? p.media,
      // eof：保留覆盖态（由连播 toast 接管或用户手动返回）；主动停止：回列表
      overlay: ended ? p.overlay : false,
    };
    return { ...state, play };
  }

  if (ev.phase === "resolving") {
    const same = ev.vid === p.vid;
    const play: PlayInfo = {
      ...p,
      phase: "resolving",
      vid: ev.vid || p.vid,
      title: ev.title ?? p.title,
      channel: same ? p.channel : null,
      pos: same ? p.pos : 0,
      duration: same ? p.duration : 0,
      media: same ? p.media : null,
      durHint: same ? p.durHint : 0,
      first_frame_ms: same ? p.first_frame_ms : undefined,
      error: null,
      // 同一 vid 的再次 resolving（直连失败回退 ytdlp 会重发一次）不得把用户已收起的播放面重新顶开
      overlay: same ? p.overlay : true,
    };
    return { ...state, play, ui: same ? state.ui : { ...state.ui, commentOpen: false } };
  }

  if (ev.phase === "playing") {
    const same = ev.vid === p.vid;
    const duration = ev.media?.duration ?? (same ? p.duration : 0);
    const reopen = !same || p.phase === "idle" || p.phase === "stopped";
    const play: PlayInfo = {
      ...p,
      phase: "playing",
      vid: ev.vid || p.vid,
      title: ev.title ?? p.title,
      channel: same ? p.channel : null,
      pos: typeof ev.pos === "number" ? ev.pos : same ? p.pos : 0,
      duration,
      media: ev.media ?? (same ? p.media : null),
      durHint: same ? p.durHint : 0,
      first_frame_ms: ev.first_frame_ms ?? (same ? p.first_frame_ms : undefined),
      error: null,
      overlay: reopen ? true : p.overlay,
    };
    return { ...state, play, ui: same ? state.ui : { ...state.ui, commentOpen: false } };
  }

  // paused：只接受当前 vid 的暂停事件
  if (ev.vid && p.vid && ev.vid !== p.vid) return state;
  const play: PlayInfo = {
    ...p,
    phase: "paused",
    pos: typeof ev.pos === "number" ? ev.pos : p.pos,
  };
  return { ...state, play };
}

/* ══════════════ Reducer ══════════════ */

export function reducer(state: AppState, msg: Msg): AppState {
  switch (msg.type) {
    case "hydrate":
      // hydrate 归一（唯一入口）：旧 settings.json 的 layout:'native' → 'classic' 在这里写回（见 normalizeSettings）
      return { ...state, settings: normalizeSettings(msg.settings) };

    case "settings/shell": {
      // 乐观 patch 与后端回包都走这里：layout 也过 canonicalLayout（产物 state 不含 'native'）
      const patch: Partial<ShellSettings> = { ...msg.patch };
      if ("layout" in patch) patch.layout = canonicalLayout(patch.layout);
      return { ...state, settings: { ...state.settings, shell: { ...state.settings.shell, ...patch } } };
    }

    case "settings/tube": {
      // patch 浅合并一层：ui 子对象是整对象替换，这里只接受 view_mode（DATA-MODEL §2）
      const patch: Partial<TubeSettings> = { ...msg.patch };
      if ("ui" in patch) {
        const vm: ViewMode | undefined = patch.ui?.view_mode;
        if (vm === "list" || vm === "grid") patch.ui = { view_mode: vm };
        else delete patch.ui;
      }
      return { ...state, settings: { ...state.settings, tube: { ...state.settings.tube, ...patch } } };
    }

    case "probe":
      return { ...state, probe: msg.probe };

    case "kernel":
      return { ...state, kernelInfo: msg.info };

    case "auth": {
      const flip = state.auth.logged_in !== msg.auth.logged_in;
      return {
        ...state,
        auth: msg.auth,
        // 登录态变了：首页推荐（匿名主题墙 ↔ 账号个性化）与账号订阅动态都要重拉
        home: flip ? emptyHome() : state.home,
        subs: flip ? emptySubs() : state.subs,
        lib: flip ? emptyLib() : state.lib,
      };
    }

    case "sources":
      return { ...state, knownSources: mergeSources(state.knownSources, msg.sources) };

    case "source/remove":
      return { ...state, knownSources: state.knownSources.filter((s) => s.id !== msg.id) };

    case "catalog":
      return { ...state, catalog: msg.videos };

    case "playlistTotals":
      return { ...state, playlistTotals: { ...state.playlistTotals, ...msg.totals } };

    case "favorites": {
      const items = msg.items ?? state.favItems;
      const ids = msg.ids ?? items.map((i) => i.vid);
      return { ...state, favItems: items, favTotal: msg.total, favIds: ids };
    }

    case "fav/toggle": {
      const has = state.favIds.includes(msg.vid);
      if (msg.on === has) return state;
      const favIds = msg.on ? [msg.vid, ...state.favIds] : state.favIds.filter((v) => v !== msg.vid);
      const favTotal = Math.max(0, state.favTotal + (msg.on ? 1 : -1));
      return { ...state, favIds, favTotal };
    }

    case "history":
      return { ...state, historyItems: msg.items ?? state.historyItems, historyTotal: msg.total };

    case "stage":
      return {
        ...state,
        stage: { rows: msg.rows, total: msg.total, loading: msg.loading ?? state.stage.loading },
      };

    case "view":
      return {
        ...state,
        view: msg.view,
        srcId: msg.srcId,
        play: { ...state.play, overlay: false },
        ui: { ...state.ui, commentOpen: false },
      };

    case "unreadOnly":
      return { ...state, unreadOnly: msg.on };

    case "play/prepare": {
      const play: PlayInfo = {
        ...state.play,
        phase: "resolving",
        vid: msg.vid || state.play.vid,
        title: msg.title,
        channel: msg.channel,
        durHint: msg.dur,
        pos: 0,
        duration: 0,
        media: null,
        first_frame_ms: undefined,
        error: null,
        overlay: true,
        target: null,
      };
      const sameVid = msg.vid && msg.vid === state.watch.vid;
      const watch: WatchSlice = {
        ...state.watch,
        vid: msg.vid || state.watch.vid,
        detail: sameVid ? state.watch.detail : null,
        loading: sameVid ? state.watch.loading : false,
        error: null,
        descOpen: sameVid ? state.watch.descOpen : false,
        liked: false,
        subscribed: sameVid ? state.watch.subscribed : false,
        addedWL: sameVid ? state.watch.addedWL : wlHas(msg.vid),
      };
      return { ...state, play, watch, ui: { ...state.ui, commentOpen: false } };
    }

    case "play/state":
      return applyPlayState(state, msg.ev, !!msg.ended);

    case "play/timepos": {
      const p = state.play;
      if (msg.ev.vid !== p.vid) return state;
      const duration = msg.ev.duration > 0 ? msg.ev.duration : p.duration;
      const pos = duration > 0 ? clamp(msg.ev.pos, 0, duration) : Math.max(0, msg.ev.pos);
      if (pos === p.pos && duration === p.duration) return state;
      return { ...state, play: { ...p, pos, duration } };
    }

    case "play/pos":
      return { ...state, play: { ...state.play, pos: Math.max(0, msg.pos) } };

    case "play/error": {
      const p = state.play;
      const target = msg.target ?? (p.vid ? { vid: p.vid } : p.target);
      return {
        ...state,
        play: { ...p, phase: "error", error: msg.error, overlay: false, target },
      };
    }

    case "play/clearError":
      if (state.play.phase !== "error") return state;
      return { ...state, play: idlePlay(), ui: { ...state.ui, commentOpen: false } };

    case "play/overlay":
      return { ...state, play: { ...state.play, overlay: msg.on } };

    case "ui": {
      let next: AppState = { ...state, ui: { ...state.ui, ...msg.patch } };
      // 关抽屉的 patch 也走 closeDrawerField（与 Esc / actions.closeDrawer 同一份清法）
      if (msg.patch.paletteOpen === false) next = closeDrawerField(next, "palette");
      if (msg.patch.addOpen === false) next = closeDrawerField(next, "addSource");
      if (msg.patch.settingsTab === null) next = closeDrawerField(next, "settings");
      if (msg.patch.commentOpen === false) next = closeDrawerField(next, "comment");
      return next;
    }

    case "toast/add":
      return { ...state, toasts: [...state.toasts.slice(-3), msg.toast] };

    case "toast/remove":
      return { ...state, toasts: state.toasts.filter((t) => t.id !== msg.id) };

    case "skip":
      return { ...state, skip: msg.ev };

    case "autoplay":
      return { ...state, autoplay: msg.pending };

    case "dialog":
      return { ...state, dialog: msg.dialog };

    case "menu":
      return { ...state, menu: msg.menu };

    case "tick":
      return { ...state, nowTick: msg.now };

    case "escape": {
      // 优先级 = DRAWER_IDS 数组顺序（dialog → menu → palette → addSource → settings → comment），
      // 再 `?` 快捷键浮层 → 覆盖态 → ErrorPanel（play.overlay / error 不进 DRAWER_IDS，留链尾）
      for (const id of DRAWER_IDS) {
        if (isDrawerOpen(state, id)) return closeDrawerField(state, id);
      }
      if (state.ui.shortcutsOpen) return { ...state, ui: { ...state.ui, shortcutsOpen: false } };
      if (state.play.overlay) return { ...state, play: { ...state.play, overlay: false } };
      if (state.play.phase === "error") return { ...state, play: idlePlay() };
      return state;
    }

    case "page":
      return { ...state, ui: { ...state.ui, page: msg.page, backPage: msg.back } };

    case "home/start":
      return {
        ...state,
        home: { ...state.home, loading: !msg.append, loadingMore: msg.append, error: null },
      };

    case "home/ok":
      return {
        ...state,
        home: {
          ...state.home,
          items: msg.append ? mergeFeed(state.home.items, msg.items) : msg.items,
          cursor: msg.cursor,
          source: msg.source,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };

    case "home/err":
      return {
        ...state,
        home: {
          ...state.home,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: msg.error,
        },
      };

    case "subs/start":
      return {
        ...state,
        subs: {
          ...state.subs,
          params: msg.append ? state.subs.params : msg.params,
          channelId: msg.append ? state.subs.channelId : msg.channelId,
          loading: !msg.append,
          loadingMore: msg.append,
          error: null,
        },
      };

    case "subs/ok":
      return {
        ...state,
        subs: {
          ...state.subs,
          items: msg.append ? mergeFeed(state.subs.items, msg.items) : msg.items,
          cursor: msg.cursor,
          channels: msg.channels.length > 0 ? msg.channels : state.subs.channels,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };

    case "subs/err":
      return {
        ...state,
        subs: { ...state.subs, loading: false, loadingMore: false, loaded: true, error: msg.error },
      };

    case "platform": {
      // 抖音限定页（喜欢）切到别的平台时回到首页，避免页面内容与平台错位
      const page = state.ui.page === "likes" && msg.platform !== "douyin" ? "home" : state.ui.page;
      return { ...state, ui: { ...state.ui, platform: msg.platform, page } };
    }

    case "search/start": {
      const p = msg.platform ?? state.ui.platform;
      const s = state.searches[p];
      return setSearch(state, p, () => ({
        ...s,
        q: msg.q,
        sort: msg.sort,
        upload: msg.upload,
        kind: msg.kind,
        items: [],
        cursor: null,
        page: 0,
        hasMore: false,
        suggest: [],
        suggestLoading: false,
        suggestErr: null,
        loading: true,
        loadingMore: false,
        error: null,
        searched: true,
      }));
    }

    case "search/platform": {
      // 重置该平台切片：清空结果 / 建议，只保留（或显式传入的）关键词
      const p = msg.platform ?? state.ui.platform;
      const next = emptySearch();
      next.q = msg.q ?? "";
      next.searched = !!msg.searched;
      return { ...state, searches: { ...state.searches, [p]: next } };
    }

    case "search/more": {
      const p = msg.platform ?? state.ui.platform;
      return setSearch(state, p, (s) => ({ ...s, loadingMore: true, error: null }));
    }

    case "search/ok": {
      const p = msg.platform ?? state.ui.platform;
      return setSearch(state, p, (s) => ({
        ...s,
        items: msg.append ? mergeFeed(s.items, msg.items) : msg.items,
        cursor: msg.cursor,
        page: msg.page ?? s.page,
        hasMore: msg.hasMore ?? s.hasMore,
        loading: false,
        loadingMore: false,
        error: null,
      }));
    }

    case "search/err": {
      const p = msg.platform ?? state.ui.platform;
      return setSearch(state, p, (s) => ({ ...s, loading: false, loadingMore: false, error: msg.error }));
    }

    case "search/ui": {
      const p = msg.platform ?? state.ui.platform;
      return setSearch(state, p, (s) => ({ ...s, ...msg.patch }));
    }

    case "search/suggest/start": {
      const p = msg.platform ?? state.ui.platform;
      return setSearch(state, p, (s) => ({ ...s, suggestLoading: true, suggestErr: null }));
    }

    case "search/suggest/ok": {
      const p = msg.platform ?? state.ui.platform;
      if (msg.q !== state.searches[p].q) return state; // 旧关键词的迟到响应
      return setSearch(state, p, (s) => ({ ...s, suggest: msg.items, suggestLoading: false, suggestErr: null }));
    }

    case "search/suggest/err": {
      const p = msg.platform ?? state.ui.platform;
      if (msg.q !== state.searches[p].q) return state;
      return setSearch(state, p, (s) => ({ ...s, suggest: [], suggestLoading: false, suggestErr: msg.error }));
    }

    case "bili/tab": {
      const b = state.bili;
      return {
        ...state,
        bili: {
          ...emptyBili(),
          tab: msg.tab,
          rid: msg.rid ?? b.rid,
          freshIdx: b.freshIdx,
        },
      };
    }

    case "bili/start":
      return {
        ...state,
        bili: { ...state.bili, loading: !msg.append, loadingMore: msg.append, error: null },
      };

    case "bili/ok": {
      const b = state.bili;
      return {
        ...state,
        bili: {
          ...b,
          items: msg.append ? mergeFeed(b.items, msg.items) : msg.items,
          freshIdx: msg.freshIdx ?? b.freshIdx,
          page: msg.page ?? b.page,
          hasMore: msg.hasMore ?? b.hasMore,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };
    }

    case "bili/err":
      return {
        ...state,
        bili: { ...state.bili, loading: false, loadingMore: false, loaded: true, error: msg.error },
      };

    case "dy/tab":
      return { ...state, dy: { ...state.dy, tab: msg.tab, error: null } };

    case "dy/start":
      return { ...state, dy: { ...state.dy, loading: !msg.append, error: null } };

    case "dy/ok": {
      const d = state.dy;
      return {
        ...state,
        dy: {
          ...d,
          items: msg.append ? mergeFeed(d.items, msg.items) : msg.items,
          refreshIdx: msg.refreshIdx ?? d.refreshIdx,
          loading: false,
          loaded: true,
          error: null,
        },
      };
    }

    case "dy/err":
      return { ...state, dy: { ...state.dy, loading: false, loaded: true, error: msg.error } };

    case "dy/hot/start":
      return { ...state, dy: { ...state.dy, hotLoading: true, hotError: null } };

    case "dy/hot/ok":
      return {
        ...state,
        dy: { ...state.dy, hot: msg.items, hotLoaded: true, hotLoading: false, hotError: null },
      };

    case "dy/hot/err":
      return { ...state, dy: { ...state.dy, hotLoading: false, hotError: msg.error } };

    case "channel/start": {
      const c = state.ytchannel;
      if (msg.append) return { ...state, ytchannel: { ...c, loadingMore: true, error: null } };
      return { ...state, ytchannel: { cid: msg.cid, data: null, items: [], cursor: null, loading: true, loadingMore: false, error: null, subscribed: false } };
    }

    case "channel/ok": {
      const c = state.ytchannel;
      const items = msg.append ? mergeFeed(c.items, msg.items) : msg.items;
      return {
        ...state,
        ytchannel: {
          ...c,
          data: msg.data ?? c.data,
          items,
          cursor: msg.cursor,
          loading: false,
          loadingMore: false,
          error: null,
          subscribed: msg.data ? !!msg.data.subscribed : c.subscribed,
        },
      };
    }

    case "channel/err":
      return { ...state, ytchannel: { ...state.ytchannel, loading: false, loadingMore: false, error: msg.error } };

    case "watch/start": {
      const w = state.watch;
      const sameVid = w.vid === msg.vid;
      return {
        ...state,
        watch: {
          ...w,
          vid: msg.vid,
          detail: sameVid ? w.detail : null,
          loading: !sameVid || !w.detail,
          error: null,
          descOpen: sameVid ? w.descOpen : false,
          liked: false,
          subscribed: sameVid ? w.subscribed : false,
          addedWL: sameVid ? w.addedWL : wlHas(msg.vid),
        },
      };
    }

    case "watch/ok": {
      const w = state.watch;
      if (w.vid && w.vid !== msg.detail.vid) return state; // 旧 vid 迟到响应
      return {
        ...state,
        watch: {
          ...w,
          vid: msg.detail.vid,
          detail: msg.detail,
          loading: false,
          error: null,
          liked: !!msg.detail.liked,
          subscribed: !!msg.detail.subscribed,
        },
      };
    }

    case "watch/err":
      return { ...state, watch: { ...state.watch, loading: false, error: msg.error } };

    case "watch/ui":
      return { ...state, watch: { ...state.watch, ...msg.patch } };

    case "watch/related": {
      const w = state.watch;
      if (!w.detail || w.detail.vid !== msg.vid) return state;
      const rel = msg.items.filter((x) => x.vid !== msg.vid);
      return {
        ...state,
        watch: { ...w, detail: { ...w.detail, related: mergeFeed(w.detail.related, rel) } },
      };
    }

    case "channel/sub":
      if (state.ytchannel.subscribed === msg.subscribed) return state;
      return { ...state, ytchannel: { ...state.ytchannel, subscribed: msg.subscribed } };

    case "lib/start":
      return {
        ...state,
        lib: {
          ...(msg.append ? state.lib : emptyLib(msg.kind)),
          kind: msg.kind,
          loading: !msg.append,
          loadingMore: msg.append,
          error: null,
        },
      };

    case "lib/ok": {
      const l = state.lib;
      return {
        ...state,
        lib: {
          ...l,
          items: msg.append ? mergeFeed(l.items, msg.items) : msg.items,
          cursor: msg.cursor,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };
    }

    case "lib/err":
      return { ...state, lib: { ...state.lib, loading: false, loadingMore: false, loaded: true, error: msg.error } };

    case "lib/remove":
      return { ...state, lib: { ...state.lib, items: state.lib.items.filter((i) => i.vid !== msg.vid) } };

    case "plat/auth": {
      const next = { ...state, platAuth: { ...state.platAuth, [msg.platform]: msg.status } };
      // 登出 → 该平台已加载的云列表作废（避免别处还展示旧账号的清单）
      const pfx = msg.platform === "bili" ? "bili_" : "dy_";
      const extra: Partial<AppState> = {};
      if (!msg.status.logged_in && state.plist.key.startsWith(pfx)) extra.plist = emptyPlatList();
      if (!msg.status.logged_in && msg.platform === "dy") extra.dyLikes = emptyDyLikes();
      return { ...next, ...extra };
    }

    case "plist/start": {
      const cur = state.plist;
      const append = msg.append && cur.key === msg.key;
      const base = append ? cur : emptyPlatList();
      return {
        ...state,
        plist: {
          ...base,
          key: msg.key,
          folderId: msg.folderId ?? (append ? cur.folderId : ""),
          folderName: msg.folderName ?? (append ? cur.folderName : ""),
          mid: msg.mid ?? (append ? cur.mid : ""),
          midName: msg.midName ?? (append ? cur.midName : ""),
          loading: !append,
          loadingMore: append,
          loaded: append ? base.loaded : false,
          error: null,
        },
      };
    }

    case "plist/ok": {
      const l = state.plist;
      return {
        ...state,
        plist: {
          ...l,
          items: msg.append ? mergeFeed(l.items, msg.items ?? []) : (msg.items ?? l.items),
          // 关注列表翻页：追加频道时按 id 合并去重（不能替换 —— 否则第二页会把第一页顶掉，列表永远只有一页）
          channels:
            msg.channels !== undefined
              ? msg.append
                ? [
                    ...l.channels,
                    ...msg.channels.filter((c) => !l.channels.some((x) => x.id === c.id)),
                  ]
                : msg.channels
              : msg.append
                ? l.channels
                : [],
          folders: msg.folders !== undefined ? msg.folders : l.folders,
          page: msg.page ?? l.page,
          max: msg.max ?? l.max,
          viewAt: msg.viewAt ?? l.viewAt,
          cursor: msg.cursor ?? l.cursor,
          total: msg.total ?? (msg.append ? l.total : 0),
          hasMore: msg.hasMore,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };
    }

    case "plist/err":
      return {
        ...state,
        plist: { ...state.plist, loading: false, loadingMore: false, loaded: !msg.append ? true : state.plist.loaded, error: msg.error },
      };

    case "plist/reset":
      return { ...state, plist: emptyPlatList() };

    case "dylikes/start":
      return {
        ...state,
        dyLikes: {
          ...(msg.append ? state.dyLikes : emptyDyLikes()),
          loading: !msg.append,
          loadingMore: msg.append,
          error: null,
        },
      };

    case "dylikes/ok": {
      const l = state.dyLikes;
      return {
        ...state,
        dyLikes: {
          ...l,
          items: msg.append ? mergeFeed(l.items, msg.items) : msg.items,
          cursor: msg.cursor,
          hasMore: msg.hasMore,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      };
    }

    case "dylikes/err":
      return {
        ...state,
        dyLikes: { ...state.dyLikes, loading: false, loadingMore: false, loaded: true, error: msg.error },
      };

    case "dylikes/reset":
      return { ...state, dyLikes: emptyDyLikes() };

    case "downloads/start":
      return { ...state, downloads: { ...state.downloads, loading: true, error: null } };

    case "downloads/ok":
      return { ...state, downloads: { dir: msg.dir, items: msg.items, loading: false, loaded: true, error: null } };

    case "downloads/err":
      return { ...state, downloads: { ...state.downloads, loading: false, loaded: true, error: msg.error } };

    case "pl":
      return { ...state, playlist: msg.items };

    case "plq":
      return { ...state, plQueue: msg.queue };

    case "ytfaces":
      return { ...state, ytFaces: { ...state.ytFaces, ...msg.faces } };

    case "feed/hide": {
      const drop = (list: FeedVideo[]): FeedVideo[] =>
        list.filter(
          (i) =>
            !(
              (msg.vid && i.vid === msg.vid) ||
              (msg.cid && i.channel_id === msg.cid) ||
              (msg.name && i.channel === msg.name)
            ),
        );
      return {
        ...state,
        home: { ...state.home, items: drop(state.home.items) },
        subs: { ...state.subs, items: drop(state.subs.items) },
        searches: {
          youtube: { ...state.searches.youtube, items: drop(state.searches.youtube.items) },
          bili: { ...state.searches.bili, items: drop(state.searches.bili.items) },
          douyin: { ...state.searches.douyin, items: drop(state.searches.douyin.items) },
        },
      };
    }

    default:
      return state;
  }
}
