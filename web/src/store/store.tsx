// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · store/store.tsx —— 轻量自写 store（useReducer + Context，不引第三方）
//
//  • state：纯数据（store/state.ts 的 reducer）
//  • actions：全部副作用（IPC 调用、定时器、剪贴板、全屏），不 throw
//  • handlers：7 个 yt-* 事件的唯一消费点（core/events.ts 订阅 → 这里映射成 Msg）
//    （状态机只由事件推进：yt-play-state / yt-time-pos / yt-error；前端不猜）
// ─────────────────────────────────────────────────────────────────────────────

import { createContext, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { subscribeEvents, type YtEventHandlers } from "../core/events";
import { ACTION_PAYLOAD, describeError, errorToastText } from "../core/errors";
import { clamp, nowSec } from "../core/format";
import * as api from "../core/ipc";
import { rememberFeed, rememberVid, lookupVid, isExternalVid } from "../core/vidmeta";
import { wlAdd, wlClear, wlList, wlRemove } from "../core/locallib";
import { plAdd, plClear, plList, plRemove } from "../core/playlist";
import { IS_TAURI } from "../core/ipc";
import { YT_CHIPS } from "../core/chips";
import type {
  Action,
  AppError,
  AppIcon,
  AuthAccount,
  FeedVideo,
  LibraryKind,
  ListVideosArgs,
  PlayStateEvent,
  RefreshSourceResult,
  Result,
  ShellSettings,
  SkipSegment,
  Source,
  TubeSettings,
  Video,
  ViewMode,
} from "../core/types";
import { selectRail, staleForManualRefresh, staleForSilentRefresh, toSource, type SourceView } from "./selectors";
import {
  APP_ICON_LABEL,
  APP_ICONS,
  canonicalLayout,
  DRAWER_IDS,
  initialState,
  isDrawerOpen,
  listModeOf,
  PLATFORM_LABEL,
  platformOfVid,
  reducer,
  SKIN_LABEL,
  storePlatform,
  storeAssistant,
  storeLcolLock,
  storeYtFaces,
  vidInPlatform,
  SKINS,
  synthVideo,
  THEME_LABEL,
  THEMES,
  type AppState,
  type AutoplayPending,
  type BiliTab,
  type DrawerId,
  type DyTab,
  type LcolPin,
  type Msg,
  type Platform,
  type PlatListKey,
  type SettingsTab,
  type StageRow,
  type ToastItem,
  type UiState,
  type ViewKind,
  type WlFilter,
} from "./state";
import { isEofStopped, rowClickIntent, shouldDropStopped, shouldDropTimePos } from "./playGuards";

export interface ToastOpts {
  kind?: ToastItem["kind"];
  actionLabel?: string;
  onAction?: () => void;
  ttl?: number;
}

export type PlayTargetInfo = { vid: string; title?: string | null; channel?: string | null; dur?: number };

export interface Actions {
  /* 启动 / 刷新 */
  boot(): Promise<void>;
  refreshSettings(): Promise<void>;
  refreshStage(over?: { view?: ViewKind; srcId?: string | null; unreadOnly?: boolean; platform?: Platform }): Promise<void>;
  syncLibrary(): Promise<void>;
  refreshCounts(): Promise<void>;
  refreshAuth(): Promise<void>;
  /** 平台账号（B 站 / 抖音）：读本机凭据登录态（与 YouTube auth 完全独立） */
  refreshPlatAuth(): Promise<void>;
  /** 第二栏当前视图 → 平台云列表（仅登录后；YouTube / 未登录时 no-op） */
  platListEnsure(view: "subs" | "favorites" | "watchlater" | "history", force?: boolean, platform?: Platform): Promise<void>;
  platListMore(): Promise<void>;
  /** B 站：打开收藏夹 → 夹内视频 */
  platPickFolder(id: string, name: string): Promise<void>;
  /** B 站 / 抖音：打开关注频道 → 该频道投稿 / 视频 */
  platPickUser(mid: string, name: string): Promise<void>;
  /** 从收藏夹内 / UP 空间 / 抖音频道视频返回上一级 */
  platBack(): Promise<void>;
  /** YouTube 订阅频道头像补抓（首次见到某频道时抓一次，缓存本机） */
  ensureYtFaces(cids: string[]): Promise<void>;

  /* 第二栏（需求 4 / 7 / 11） */
  /** 第二栏锁定开关（锁定时点击第一栏不换清单） */
  toggleLcolLock(): void;
  /** 「本机 list」开关：历史 / 收藏 / 稍后看 看本机记录还是账号云列表 */
  setLocalList(on: boolean): void;
  /** 稍后观看筛选：全部 / 未看完 / 已看完 */
  setWlFilter(f: WlFilter): void;
  /** 刷新第二栏当前清单（本机 / 账号各自对应源） */
  refreshList(view: "history" | "favorites" | "watchlater"): Promise<void>;
  /** 稍后观看「全部清理」（按当前筛选；本机 / 账号各自对应动作） */
  clearWatchLater(): Promise<void>;
  /** YouTube 首页栏目（第二栏 chips）切换 + 刷新 */
  setYtChip(id: string): void;
  refreshYtChip(): void;

  /* 第一栏 · 抖音喜欢 / 下载 / 全局播放清单 */
  openDyLikes(): void;
  loadDyLikes(more?: boolean): Promise<void>;
  openDownloads(): void;
  refreshDownloads(): Promise<void>;
  /** 开始下载（播放页 / 播放清单共用）；平台由 vid 前缀推导 */
  startDownload(vid: string, title?: string | null): Promise<void>;
  openPlaylist(): void;
  /** 加入全局播放清单（同 vid 去重） */
  playlistAdd(e: { vid: string; title?: string | null; channel?: string | null; dur?: number }): void;
  playlistRemove(vid: string): void;
  playlistClear(): void;
  /** 一键播放 / 从某条开始连续播放（vid 缺省 = 第一条） */
  playlistPlay(vid?: string): Promise<void>;
  /** 停止播放清单连续播放队列 */
  playlistStopQueue(): void;
  reprobe(): Promise<void>;

  /* 导航 / 列表 */
  selectView(view: ViewKind, srcId?: string | null): void;
  setUnreadOnly(on: boolean): void;
  setViewMode(mode: ViewMode): void;
  clearHistory(): Promise<void>;

  /* 内容页（MyDouyin 式：首页 / 搜索 / 频道 / 观看页数据） */
  openHome(refresh?: boolean): void;
  /** 当前首页来源的刷新（R 键）：YouTube / B站 / 抖音 各自重载 */
  refreshHome(): void;
  /** 切换顶层平台（左侧切换卡）：保留当前页，切到该平台自己的独立数据（首页 / 搜索切片 / 历史收藏稍后看 / 账号） */
  switchPlatform(platform: Platform): void;
  /* 多平台（IPC v1.7 域 K）：B 站 推荐 / 热门 / 排行 · 抖音 推荐 / 热榜 / 相关推荐 */
  openBili(tab?: BiliTab): void;
  setBiliTab(tab: BiliTab): void;
  /** B 站当前栏目的「换一批 / 下一页 / 重载」：feed → fresh_idx+1；popular → 下一页；ranking → 重拉 */
  biliNext(): Promise<void>;
  biliRid(rid: number): Promise<void>;
  loadBili(mode: "replace" | "more" | "next", over?: { tab?: BiliTab; rid?: number }): Promise<void>;
  openDouyin(tab?: DyTab): void;
  setDyTab(tab: DyTab): void;
  /** 抖音当前栏目的「换一批 / 刷新」：feed → refresh_index 递增；hot → 重拉热榜 */
  dyNext(): Promise<void>;
  loadDyFeed(next?: boolean): Promise<void>;
  loadDyHot(): Promise<void>;
  /** 抖音观看页「换一批相关推荐」（yt_dy_related 后并入 detail.related） */
  loadDyRelated(vid: string): Promise<void>;
  openSubs(): void;
  openHistory(): void;
  openFavorites(): void;
  /** 稍后观看（YouTube 账号 VLWL） */
  openWatchLater(): void;
  openSearch(): void;
  goBack(): void;
  leaveWatch(): void;
  loadHome(append?: boolean): Promise<void>;
  loadHomeMore(): Promise<void>;
  /** 账号订阅动态（需登录）：params 为空 = 全部订阅；params 非空 = 只看该频道 */
  loadSubs(params?: string, channelId?: string): void;
  subsPick(params: string, channelId: string): void;
  subsMore(): Promise<void>;
  /** 首页搜索框提交：11 位 ID / YouTube 链接 → 直接播；频道链接 → 频道页；其它 → 搜索页 */
  submitSearch(q: string): Promise<void>;
  runSearch(q: string, opts?: { sort?: string; upload?: string; kind?: string; platform?: Platform }): Promise<void>;
  searchMore(): Promise<void>;
  setSearchFilter(patch: { sort?: string; upload?: string; kind?: string }): Promise<void>;
  openChannel(cid: string, name?: string | null): void;
  channelMore(): Promise<void>;
  loadWatchDetail(vid: string): Promise<void>;
  setWatchUi(patch: { descOpen?: boolean }): void;
  setSpeed(speed: number): Promise<void>;
  setQuality(height: number): Promise<void>;
  toggleLike(vid: string): Promise<void>;
  addWatchLater(vid: string): Promise<void>;
  /** 从账号「稍后观看」移除（WL ACTION_REMOVE_VIDEO_BY_VIDEO_ID） */
  removeWatchLater(vid: string): Promise<void>;
  /** 订阅 / 取消订阅频道（需登录；未登录引导去登录） */
  toggleSubscribe(cid: string, current?: boolean): Promise<void>;
  /** 账号媒体库（稍后观看 / 赞过的视频 / 观看记录） */
  loadLib(kind: LibraryKind, append?: boolean): Promise<void>;
  libMore(): Promise<void>;
  /** 推荐「不感兴趣」：本地屏蔽该视频（首页 / 订阅动态不再出现；可撤销） */
  hideVideo(vid: string): Promise<void>;
  /** 推荐「不看此频道」：本地屏蔽整个频道（可撤销） */
  hideChannel(cid: string, name?: string): Promise<void>;

  /* 播放 */
  playVideo(t: PlayTargetInfo): Promise<void>;
  playUrl(url: string): Promise<void>;
  playFromClipboard(): Promise<void>;
  togglePause(): Promise<void>;
  seekBy(delta: number): Promise<void>;
  seekAbs(pos: number, optimistic?: boolean): Promise<void>;
  beginScrub(): void;
  scrubTo(pos: number): void;
  endScrub(pos: number): void;
  setVolume(volume: number, persist: boolean): void;
  /** M 键静音切换：volume>0 → 存下当前值并置 0；否则恢复上次音量（默认 80） */
  toggleMute(): void;
  backToList(): void;
  focusPlayer(): void;
  dismissError(): void;
  retryError(): Promise<void>;
  replay(): Promise<void>;
  handleAction(action: Action): void;
  cancelAutoplay(): void;
  undoSkip(from: number): void;
  handleSpace(): boolean;
  seekByKey(delta: number): boolean;

  /* 收藏 */
  toggleFav(vid: string): Promise<void>;

  /* 订阅源 */
  refreshAll(): Promise<void>;
  /** R 键「刷新当前视图」：频道/播放列表 → 刷当前源；全部更新 → 刷全部；历史/收藏 → 重载列表与计数 */
  refreshCurrent(): Promise<void>;
  refreshSource(src: SourceView): Promise<void>;
  addSource(url: string): Promise<{ ok: boolean; text?: string }>;
  removeSource(srcId: string): Promise<void>;
  openRemoveSource(src: SourceView): void;
  openRenameSource(src: SourceView): void;
  /** 失败不弹 toast（改行内 .form-err）：空名 / 超 80 字 / API 失败都回 { ok:false, error }；成功 toast「已重命名」 */
  renameSource(srcId: string, name: string): Promise<{ ok: boolean; error?: string }>;
  openMenu(srcId: string, x: number, y: number): void;
  closeMenu(): void;

  /* 设置 */
  patchShell(patch: Partial<ShellSettings>): Promise<void>;
  patchTube(patch: Partial<TubeSettings>): Promise<boolean>;
  cycleSkin(): void;
  cycleTheme(): void;
  setAppIcon(id: AppIcon): Promise<void>;

  /* 账号 */
  logout(): Promise<void>;
  importSubs(): Promise<void>;
  /** 登录成功收口：刷状态 + toast；订阅库为空时自动导入一次订阅（之后源落 library.json，不再重复导入） */
  afterLogin(name: string): Promise<void>;

  /* 壳层 UI */
  toast(text: string, opts?: ToastOpts): void;
  copyText(text: string, okMsg: string): Promise<void>;
  /** 抽屉唯一关闭出口（Esc / 点遮罩 / 关闭键 全走它；id ∈ DRAWER_IDS） */
  closeDrawer(id: DrawerId): void;
  openSettings(tab?: SettingsTab): void;
  closeSettings(): void;
  setSettingsTab(tab: SettingsTab): void;
  openPalette(): void;
  closePalette(): void;
  togglePalette(): void;
  openAddSource(): void;
  closeAddSource(): void;
  toggleCommentDrawer(open?: boolean): void;
  /** `?` 快捷键浮层（ShortcutsOverlay） */
  openShortcuts(): void;
  closeShortcuts(): void;
  /** 右栏「小助手」收起 / 展开（§26 四栏壳；持久化到 localStorage） */
  toggleAssistant(): void;
  /** 侧栏 inline 过滤框（#q） */
  setRailQuery(q: string): void;
  /** ⌘F：请求聚焦侧栏过滤框（railFocusTick+1；侧栏收起时先展开） */
  focusRailSearch(): void;
  toggleRailCollapsed(): void;
  toggleFullscreen(): Promise<void>;
  setFullscreen(on: boolean): Promise<void>;
  escape(): void;
  askConfirm(opts: { title: string; body?: string; confirmLabel?: string; danger?: boolean; onConfirm: () => void }): void;
  closeDialog(): void;
}

interface Store {
  actions: Actions;
  handlers: YtEventHandlers;
}

/* ════════════════════════════════════════════════════════════════════════════ */

function createStore(dispatch: (msg: Msg) => void, stateRef: { current: AppState }): Store {
  const get = (): AppState => stateRef.current;

  // ── 内部簿记 ──
  const switching = { current: false }; // 切行/停播进行中：忽略旧 vid 的 stopped
  const scrubbing = { current: false }; // 拖动进度条中：忽略 4Hz 的 time-pos 回写
  let booted = false;
  let libSeq = 0;
  let stageSeq = 0;
  let countSeq = 0;
  let toastSeq = 0;
  let homeSeq = 0;
  let subsSeq = 0;
  const searchSeq: Record<Platform, number> = { youtube: 0, bili: 0, douyin: 0 };
  let chanSeq = 0;
  let watchSeq = 0;
  let biliSeq = 0;
  let dySeq = 0;
  let plistSeq = 0;
  let hotSeq = 0;
  let likesSeq = 0;
  let dlSeq = 0;
  /** 播放中「列表实时更新」节流：上次刷新 counts / stage 的时间（ms） */
  let lastListSync = 0;
  /** YouTube 频道头像补抓：已排队 / 已尝试过的 cid（避免重复抓） */
  const faceAsked = new Set<string>();
  /** SponsorBlock：当前 vid 的跳段表 + 已跳过的段（undo 后不再自动跳回同一段） */
  let sbVid = "";
  let sbSegs: SkipSegment[] = [];
  const sbDone = new Set<string>();
  let refreshingAll = false;
  let autoplayTimer: number | null = null;
  /** 最近一次 startPlay 的目标（重播用；play/prepare 会把 state 里的 target 清空，只有 error 才写回） */
  let lastTarget: { vid?: string; url?: string } | null = null;

  /* ────────────── 小工具 ────────────── */

  const toast = (text: string, opts: ToastOpts = {}): void => {
    const id = ++toastSeq;
    const item: ToastItem = { id, text, kind: opts.kind ?? "info" };
    if (opts.actionLabel && opts.onAction) {
      item.actionLabel = opts.actionLabel;
      item.onAction = opts.onAction;
    }
    dispatch({ type: "toast/add", toast: item });
    // 对齐基准（00-core.js:169）：基础时长 4000ms；带动作按钮的 5000ms 保留（撤销 / 去登录要够点）
    const ttl = opts.ttl ?? (opts.actionLabel ? 5000 : 4000);
    window.setTimeout(() => dispatch({ type: "toast/remove", id }), ttl);
  };

  const copyText = async (text: string, okMsg: string): Promise<void> => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        toast(okMsg, { kind: "ok" });
        return;
      }
    } catch {
      /* 权限被拒 → 走 execCommand 兜底 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        toast(okMsg, { kind: "ok" });
        return;
      }
    } catch {
      /* ignore */
    }
    toast(`复制失败，请手动复制：${text}`, { kind: "error", ttl: 6000 });
  };

  /* ────────────── 数据加载 ────────────── */

  const refreshSettings = async (): Promise<void> => {
    const r = await api.ytSettingsGet();
    if (r.ok) dispatch({ type: "hydrate", settings: r.value });
  };

  /** 历史 / 收藏里 library 没有该 vid（B 站 / 抖音）→ 用本机元数据缓存还原标题 / 封面；没有缓存仍给占位。 */
  const historyVideo = (vid: string, dur: number, libVideo?: Video): { video: Video; missing: boolean } => {
    if (libVideo) return { video: libVideo, missing: false };
    const meta = lookupVid(vid);
    if (meta) {
      const v = synthVideo(vid, dur || meta.dur);
      v.title = meta.title || vid;
      v.channel = meta.channel;
      v.thumb = meta.thumb || null;
      return { video: v, missing: false };
    }
    return { video: synthVideo(vid, dur), missing: true };
  };

  /** override：dispatch 之后同步调用时传「新值」（get() 在同一 tick 仍返回旧 state，不能靠它）；
   *  不传则读 get()（启动 / 事件回调等异步场景）。 */
  const loadStage = async (override?: {
    view?: ViewKind;
    srcId?: string | null;
    unreadOnly?: boolean;
    platform?: Platform;
  }): Promise<void> => {
    const cur = get();
    const view = override?.view ?? cur.view;
    const srcId = override?.srcId !== undefined ? override.srcId : cur.srcId;
    const unreadOnly = override?.unreadOnly ?? cur.unreadOnly;
    const platform = override?.platform ?? cur.ui.platform;
    const seq = ++stageSeq;
    dispatch({ type: "stage", rows: cur.stage.rows, total: cur.stage.total, loading: true });

    if (view === "history") {
      // 历史按 vid 一份存 → 取全量后按平台前缀过滤（YouTube 11 位 / bili: / dy:），三平台各看各的
      const r = await api.ytHistoryList({ limit: 1000 });
      if (seq !== stageSeq) return;
      if (!r.ok) {
        dispatch({ type: "stage", rows: [], total: 0, loading: false });
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      const mine = r.value.items.filter((it) => vidInPlatform(it.vid, platform));
      const rows: StageRow[] = mine.map((it) => {
        const hv = historyVideo(it.vid, it.dur, it.video);
        return { video: hv.video, missing: hv.missing || undefined, watched_s: it.watched_s, hist_dur: it.dur, at: it.at };
      });
      dispatch({ type: "stage", rows, total: rows.length, loading: false });
      dispatch({ type: "history", items: mine, total: rows.length });
      return;
    }

    if (view === "favorites") {
      const r = await api.ytFavList({ limit: 1000 });
      if (seq !== stageSeq) return;
      if (!r.ok) {
        dispatch({ type: "stage", rows: [], total: 0, loading: false });
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      const mine = r.value.items.filter((it) => vidInPlatform(it.vid, platform));
      const rows: StageRow[] = mine.map((it) => {
        const hv = historyVideo(it.vid, 0, it.video);
        return { video: hv.video, missing: hv.missing || undefined, at: it.added_at };
      });
      dispatch({ type: "stage", rows, total: rows.length, loading: false });
      dispatch({ type: "favorites", items: mine, total: rows.length });
      return;
    }

    if (view === "watchlater" && platform !== "youtube") {
      // B 站 / 抖音：匿名模式没有账号 → 「稍后看」是本机按平台各自存的列表（core/locallib.ts）
      const rows: StageRow[] = wlList(platform).map((e) => {
        const hv = historyVideo(e.vid, 0, undefined);
        return { video: hv.video, missing: hv.missing || undefined, at: e.at };
      });
      dispatch({ type: "stage", rows, total: rows.length, loading: false });
      return;
    }

    const args: ListVideosArgs =
      view === "channel" || view === "playlist"
        ? { view, src: srcId ?? undefined, limit: 200 }
        : { view: "inbox", filter: unreadOnly ? "unread" : "all", limit: 200 };
    const r = await api.ytListVideos(args);
    if (seq !== stageSeq) return;
    if (!r.ok) {
      dispatch({ type: "stage", rows: [], total: 0, loading: false });
      toast(errorToastText(r.error), { kind: "error" });
      return;
    }
    dispatch({ type: "stage", rows: r.value.items.map((v) => ({ video: v })), total: r.value.total, loading: false });
  };

  const syncLibrary = async (): Promise<void> => {
    const seq = ++libSeq;
    const r = await api.ytListVideos({ view: "inbox", limit: 200 });
    if (seq !== libSeq || !r.ok) return;
    dispatch({ type: "catalog", videos: r.value.items });
    const cur = get();
    const rail = selectRail({ catalog: r.value.items, knownSources: cur.knownSources, playlistTotals: cur.playlistTotals });
    if (rail.playlists.length === 0) return;
    const results = await Promise.all(rail.playlists.map((p) => api.ytListVideos({ view: "playlist", src: p.id, limit: 1 })));
    if (seq !== libSeq) return;
    const totals: Record<string, number> = {};
    results.forEach((res, i) => {
      const p = rail.playlists[i];
      if (p && res.ok) totals[p.id] = res.value.total;
    });
    dispatch({ type: "playlistTotals", totals });
  };

  const refreshCounts = async (): Promise<void> => {
    const seq = ++countSeq;
    // 历史顺手取前 100 条：既拿 total 也给「继续观看」清单（§26 第二栏）还原条目
    const [h, f] = await Promise.all([api.ytHistoryList({ limit: 100 }), api.ytFavList({ limit: 200 })]);
    if (seq !== countSeq) return;
    if (h.ok) dispatch({ type: "history", items: h.value.items, total: h.value.total });
    if (f.ok) dispatch({ type: "favorites", items: f.value.items, total: f.value.total, ids: f.value.items.map((i) => i.vid) });
  };

  const refreshAuth = async (): Promise<void> => {
    const r = await api.ytAuthStatus();
    if (r.ok) dispatch({ type: "auth", auth: { logged_in: r.value.logged_in, account: r.value.account } });
  };

  /** B 站 / 抖音 本机登录态（读 0600 凭据文件，不触网） */
  const refreshPlatAuth = async (): Promise<void> => {
    const [b, d] = await Promise.all([api.ytBiliAuthStatus(), api.ytDyAuthStatus()]);
    if (b.ok) dispatch({ type: "plat/auth", platform: "bili", status: { logged_in: b.value.logged_in, account: b.value.account } });
    if (d.ok) dispatch({ type: "plat/auth", platform: "dy", status: { logged_in: d.value.logged_in, account: d.value.account } });
  };

  const refreshLibraryAndStage = async (): Promise<void> => {
    await Promise.all([syncLibrary(), loadStage(), refreshCounts()]);
  };

  const runPool = async (list: Source[], onEach: (r: Result<RefreshSourceResult>, src: Source) => void): Promise<void> => {
    let idx = 0;
    const worker = async (): Promise<void> => {
      while (idx < list.length) {
        const s = list[idx];
        idx += 1;
        if (!s) break;
        const r = await api.ytRefreshSource(s.id);
        onEach(r, s);
      }
    };
    const n = Math.min(3, Math.max(1, list.length));
    await Promise.all(Array.from({ length: n }, () => worker()));
  };

  /** 第一栏导航时：第三栏有播放任务（覆盖态且播放未结束/未出错）→ 保持播放任务（需求 13） */
  const keepOverlay = (): boolean => {
    const p = get().play;
    return !!p.vid && p.phase !== "idle" && p.phase !== "error" && p.overlay;
  };
  /** 第一栏导航后把被 `view` 消息收起的覆盖态补回来（需求 13） */
  const restoreOverlay = (keep: boolean): void => {
    if (keep) dispatch({ type: "play/overlay", on: true });
  };

  /* ────────────── 播放 ────────────── */

  const cancelAutoplay = (): void => {
    if (autoplayTimer != null) {
      window.clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
    if (get().autoplay) dispatch({ type: "autoplay", pending: null });
  };

  const startPlay = async (
    target: { vid?: string; url?: string },
    info: { title: string | null; channel: string | null; dur: number },
  ): Promise<void> => {
    const cur = get();
    if (autoplayTimer != null) {
      window.clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
    if (cur.autoplay) dispatch({ type: "autoplay", pending: null });
    // 播放清单连续播放队列：播的是队列里的条目 → 对齐 idx；播了队列外的 → 结束连续播放
    if (target.vid && cur.plQueue) {
      const idx = cur.plQueue.vids.indexOf(target.vid);
      if (idx >= 0) {
        if (idx !== cur.plQueue.idx) dispatch({ type: "plq", queue: { vids: cur.plQueue.vids, idx } });
      } else dispatch({ type: "plq", queue: null });
    }
    if (target.vid || target.url) lastTarget = { vid: target.vid, url: target.url };
    const active = cur.play.phase === "resolving" || cur.play.phase === "playing" || cur.play.phase === "paused";
    if (active) {
      // P01 §02：切行前必须先 yt_stop（否则旧流的 time-pos 污染新进度条）
      switching.current = true;
      await api.ytStop();
    }
    dispatch({ type: "play/prepare", vid: target.vid ?? "", title: info.title, channel: info.channel, dur: info.dur });
    const res = await api.ytPlay(target);
    switching.current = false;
    if (!res.ok) {
      dispatch({ type: "play/error", error: res.error, target });
    }
    // ok：后续状态一律由 yt-play-state / yt-error 事件推进（前端不猜）
  };

  const playVideo = async (t: PlayTargetInfo): Promise<void> => {
    const cur = get().play;
    // 点正在播的那一行 = 暂停/继续（P01 §02 踩点②）；
    // 但播放面已关（「返回列表」后 overlay=false）时先重开播放面，不再误触暂停（QA P2-1）
    const intent = rowClickIntent(cur, t.vid);
    if (intent === "reopen-overlay") {
      dispatch({ type: "play/overlay", on: true });
      return;
    }
    if (intent === "toggle-pause") {
      await togglePause();
      return;
    }
    if (intent === "ignore") return;
    if (isExternalVid(t.vid) && t.title) {
      rememberVid({ vid: t.vid, title: t.title ?? "", channel: t.channel ?? "", dur: t.dur ?? 0 });
    }
    await startPlay({ vid: t.vid }, { title: t.title ?? null, channel: t.channel ?? null, dur: t.dur ?? 0 });
  };

  const playUrl = async (url: string): Promise<void> => {
    const clean = url.trim();
    if (!clean) return;
    await startPlay({ url: clean }, { title: clean, channel: null, dur: 0 });
  };

  const playFromClipboard = async (): Promise<void> => {
    cancelAutoplay();
    switching.current = true;
    const r = await api.ytPlayFromClipboard();
    switching.current = false;
    if (r.ok) return; // 起播由事件推进（resolving 事件会把 overlay 打开）
    if (r.error.code === "URL_INVALID") {
      // IPC #7：未命中只 toast，不弹 ErrorPanel
      toast("剪贴板里没有可播放的链接", { kind: "info" });
      return;
    }
    dispatch({ type: "play/error", error: r.error, target: null });
  };

  const togglePause = async (): Promise<void> => {
    const p = get().play;
    if (p.phase === "playing") {
      const r = await api.ytSetPaused(true);
      if (!r.ok) toast(errorToastText(r.error), { kind: "error" });
      return;
    }
    if (p.phase === "paused") {
      const r = await api.ytSetPaused(false);
      if (!r.ok) toast(errorToastText(r.error), { kind: "error" });
      return;
    }
    if (p.phase === "stopped" && p.vid) {
      await playVideo({ vid: p.vid, title: p.title, channel: p.channel, dur: p.durHint });
    }
  };

  const seekAbs = async (pos: number, optimistic = true): Promise<void> => {
    const p = get().play;
    if (p.phase !== "playing" && p.phase !== "paused") return;
    const dur = p.duration || p.durHint || 0;
    const target = dur > 0 ? clamp(pos, 0, dur) : Math.max(0, pos);
    if (optimistic) dispatch({ type: "play/pos", pos: target });
    const r = await api.ytSeek(target);
    if (!r.ok) toast(errorToastText(r.error), { kind: "error" });
  };

  const seekBy = async (delta: number): Promise<void> => {
    const p = get().play;
    if (p.phase !== "playing" && p.phase !== "paused") return;
    await seekAbs(p.pos + delta);
  };

  let lastVol = 80; // M 键静音前记下的音量（恢复用；初值 = 默认音量 80）

  const setVolume = (volume: number, persist: boolean): void => {
    const v = clamp(Math.round(volume), 0, 100);
    dispatch({ type: "settings/tube", patch: { volume: v } });
    if (persist) void api.ytSetVolume(v);
  };

  const toggleMute = (): void => {
    const v = get().settings.tube.volume;
    if (v > 0) {
      lastVol = v;
      setVolume(0, true);
    } else {
      setVolume(lastVol > 0 ? lastVol : 80, true);
    }
  };

  const retryError = async (): Promise<void> => {
    const p = get().play;
    const t = p.target;
    if (!t) {
      dispatch({ type: "play/clearError" });
      return;
    }
    const info = { title: p.title, channel: p.channel, dur: p.durHint };
    dispatch({ type: "play/clearError" });
    if (t.url) await startPlay({ url: t.url }, info);
    else if (t.vid) await startPlay({ vid: t.vid }, info);
  };

  /** 重播当前视频（从头开始）：画面控制条的「重播」键；不受 rowClickIntent 的暂停语义影响。
   *  目标优先用起播时记下的 lastTarget；若当前 vid 与它不一致（如剪贴板起播没走 startPlay），
   *  回落到当前 play.vid，避免「重播」跳到上一条视频。 */
  const replay = async (): Promise<void> => {
    const p = get().play;
    const t = lastTarget;
    let match: { vid?: string; url?: string } | null = null;
    if (t && ((t.vid && t.vid === p.vid) || (t.url && !t.vid))) match = t;
    else if (p.vid) match = { vid: p.vid };
    if (!match) return;
    await startPlay(match, { title: p.title, channel: p.channel, dur: p.durHint });
  };

  /* ────────────── 内容发现（首页 / 搜索 / 频道 / 观看详情） ────────────── */

  const loadHome = async (append = false): Promise<void> => {
    const cur = get();
    if (append && !cur.home.cursor) return;
    const seq = ++homeSeq;
    dispatch({ type: "home/start", append });
    const r = await api.ytHomeFeed(append ? cur.home.cursor : undefined);
    if (seq !== homeSeq) return;
    if (r.ok) {
      rememberFeed(r.value.items);
      dispatch({
        type: "home/ok",
        items: r.value.items,
        cursor: r.value.cursor ?? "",
        source: r.value.source === "account" ? "account" : "topic",
        append,
      });
    } else dispatch({ type: "home/err", error: r.error, append });
  };

  const loadSubs = async (params: string, channelId: string, append: boolean): Promise<void> => {
    const cur = get();
    if (append && !cur.subs.cursor) return;
    const seq = ++subsSeq;
    dispatch({ type: "subs/start", params, channelId, append });
    const args = append ? { cursor: cur.subs.cursor } : params ? { params } : {};
    const r = await api.ytSubsFeed(args);
    if (seq !== subsSeq) return;
    if (r.ok) {
      dispatch({
        type: "subs/ok",
        items: r.value.items,
        cursor: r.value.cursor ?? "",
        channels: r.value.channels ?? [],
        append,
      });
    } else dispatch({ type: "subs/err", error: r.error, append });
  };

  const loadWatchDetail = async (vid: string): Promise<void> => {
    if (!vid) return;
    const w = get().watch;
    if (w.vid === vid && (w.loading || (w.detail && w.detail.vid === vid))) return;
    const seq = ++watchSeq;
    dispatch({ type: "watch/start", vid });
    const r = await api.ytWatchDetail(vid);
    if (seq !== watchSeq) return;
    if (r.ok) {
      if (isExternalVid(r.value.vid)) {
        rememberVid({ vid: r.value.vid, title: r.value.title, channel: r.value.channel, dur: r.value.duration });
        rememberFeed(r.value.related);
      }
      dispatch({ type: "watch/ok", detail: r.value });
    } else dispatch({ type: "watch/err", error: r.error });
  };

  const loadChannel = async (cid: string, append: boolean): Promise<void> => {
    if (!cid) return;
    const cur = get().ytchannel;
    const seq = ++chanSeq;
    dispatch({ type: "channel/start", cid, append });
    const r = await api.ytChannelPage(cid, append ? cur.cursor ?? undefined : undefined);
    if (seq !== chanSeq) return;
    if (r.ok) {
      dispatch({
        type: "channel/ok",
        data: append ? null : r.value,
        items: r.value.items,
        cursor: r.value.cursor,
        append,
      });
    } else {
      dispatch({ type: "channel/err", error: r.error, append });
    }
  };

  /* ────────────── 多平台（B 站 / 抖音 · IPC v1.7 域 K） ────────────── */

  /** B 站：feed = 换一批（freshIdx 已是下一次值）/ popular = 第 1 页或下一页 / ranking = 分区 */
  const loadBili = async (mode: "replace" | "more" | "next", over?: { tab?: BiliTab; rid?: number }): Promise<void> => {
    const b = get().bili;
    const tab = over?.tab ?? b.tab;
    const rid = over?.rid ?? b.rid;
    if (mode === "more") {
      if (tab !== "popular" || !b.hasMore || b.loading || b.loadingMore) return;
      const seq = ++biliSeq;
      dispatch({ type: "bili/start", append: true });
      const r = await api.ytBiliPopular(b.page + 1);
      if (seq !== biliSeq) return;
      if (r.ok) {
        rememberFeed(r.value.items);
        dispatch({ type: "bili/ok", items: r.value.items, append: true, page: r.value.page || b.page + 1, hasMore: r.value.has_more });
      } else dispatch({ type: "bili/err", error: r.error, append: true });
      return;
    }
    const seq = ++biliSeq;
    dispatch({ type: "bili/start", append: false });
    if (tab === "feed") {
      const r = await api.ytBiliFeed(b.freshIdx);
      if (seq !== biliSeq) return;
      if (r.ok) {
        rememberFeed(r.value.items);
        dispatch({ type: "bili/ok", items: r.value.items, append: false, freshIdx: r.value.next_fresh_idx });
      } else dispatch({ type: "bili/err", error: r.error, append: false });
      return;
    }
    if (tab === "popular") {
      const r = await api.ytBiliPopular(1);
      if (seq !== biliSeq) return;
      if (r.ok) {
        rememberFeed(r.value.items);
        dispatch({ type: "bili/ok", items: r.value.items, append: false, page: r.value.page || 1, hasMore: r.value.has_more });
      } else dispatch({ type: "bili/err", error: r.error, append: false });
      return;
    }
    const r = await api.ytBiliRanking(rid);
    if (seq !== biliSeq) return;
    if (r.ok) {
      rememberFeed(r.value.items);
      dispatch({ type: "bili/ok", items: r.value.items, append: false });
    } else dispatch({ type: "bili/err", error: r.error, append: false });
  };

  /** 抖音推荐流：refreshIdx 为下一次要带的 refresh_index（后端回填 next_refresh_index） */
  const loadDyFeed = async (): Promise<void> => {
    const d = get().dy;
    if (d.loading) return;
    const seq = ++dySeq;
    dispatch({ type: "dy/start", append: false });
    const r = await api.ytDyFeed(d.refreshIdx);
    if (seq !== dySeq) return;
    if (r.ok) {
      rememberFeed(r.value.items);
      dispatch({ type: "dy/ok", items: r.value.items, append: false, refreshIdx: r.value.next_refresh_index });
    } else dispatch({ type: "dy/err", error: r.error, append: false });
  };

  const loadDyHot = async (): Promise<void> => {
    const d = get().dy;
    if (d.hotLoading) return;
    const seq = ++hotSeq;
    dispatch({ type: "dy/hot/start" });
    const r = await api.ytDyHot();
    if (seq !== hotSeq) return;
    if (r.ok) dispatch({ type: "dy/hot/ok", items: r.value.items });
    else dispatch({ type: "dy/hot/err", error: r.error });
  };

  const loadDyRelated = async (vid: string): Promise<void> => {
    if (!vid.startsWith("dy:")) return;
    const r = await api.ytDyRelated(vid);
    if (!r.ok) {
      toast(errorToastText(r.error), { kind: "error" });
      return;
    }
    rememberFeed(r.value.items);
    dispatch({ type: "watch/related", vid, items: r.value.items });
  };

  /** 抖音「搜索」：匿名接口不开放关键词搜索（search/item 2483）→ 只拉搜索建议，页面给提示 */
  const loadDySuggest = async (q: string): Promise<void> => {
    const clean = q.trim();
    const seq = ++searchSeq.douyin;
    dispatch({ type: "search/platform", platform: "douyin", q: clean, searched: !!clean });
    if (!clean) return;
    dispatch({ type: "search/suggest/start", q: clean, platform: "douyin" });
    const r = await api.ytDySuggest(clean);
    if (seq !== searchSeq.douyin) return;
    if (r.ok) dispatch({ type: "search/suggest/ok", q: clean, items: r.value.items, platform: "douyin" });
    else dispatch({ type: "search/suggest/err", q: clean, error: r.error, platform: "douyin" });
  };

  /* ────────────── 账号媒体库（VLWL / VLLL / FEhistory） ────────────── */

  const loadLib = async (kind: LibraryKind, append = false): Promise<void> => {
    const cur = get();
    if (append && (!cur.lib.cursor || cur.lib.kind !== kind)) return;
    const seq = ++libSeq;
    dispatch({ type: "lib/start", kind, append });
    const r = await api.ytLibraryFeed({ kind, cursor: append ? cur.lib.cursor : undefined });
    if (seq !== libSeq) return;
    if (r.ok) dispatch({ type: "lib/ok", items: r.value.items, cursor: r.value.cursor ?? "", append });
    else dispatch({ type: "lib/err", error: r.error, append });
  };

  /* ────────────── 平台云列表（B 站 / 抖音 登录后：关注 · 收藏 · 稍后看 · 历史 · 空间投稿） ────────────── */

  const loadPlatList = async (
    key: PlatListKey,
    append = false,
    over?: { folderId?: string; folderName?: string; mid?: string; midName?: string },
  ): Promise<void> => {
    const cur = get().plist;
    if (append) {
      if (cur.key !== key || !cur.hasMore || cur.loading || cur.loadingMore) return;
    } else if (cur.key === key && cur.loading) {
      return;
    }
    const seq = ++plistSeq;
    const page = (append ? cur.page : 0) + 1;
    dispatch({ type: "plist/start", key, append, ...over });
    const fail = (error: AppError): void => {
      if (seq === plistSeq) dispatch({ type: "plist/err", error, append });
    };
    const videos = (items: FeedVideo[], patch: { hasMore: boolean; page?: number; max?: number; viewAt?: number; cursor?: number }): void => {
      if (seq !== plistSeq) return;
      rememberFeed(items);
      dispatch({ type: "plist/ok", append, items, ...patch });
    };

    switch (key) {
      case "bili_followings": {
        const r = await api.ytBiliFollowings(page);
        if (!r.ok) return fail(r.error);
        if (seq !== plistSeq) return;
        dispatch({
          type: "plist/ok",
          append,
          channels: r.value.items.map((x) => ({ id: x.id, name: x.name, sign: x.sign, face: x.face || "" })),
          page: r.value.page,
          total: r.value.total,
          hasMore: r.value.has_more,
        });
        return;
      }
      case "bili_fav_folders": {
        const r = await api.ytBiliFavFolders();
        if (!r.ok) return fail(r.error);
        if (seq !== plistSeq) return;
        dispatch({
          type: "plist/ok",
          append: false,
          folders: r.value.items.map((x) => ({ id: x.id, name: x.name, count: x.count })),
          hasMore: false,
        });
        return;
      }
      case "bili_fav_videos": {
        const id = Number(over?.folderId ?? cur.folderId);
        if (!Number.isFinite(id) || id <= 0) return fail({ code: "URL_INVALID", detail: "media_id missing" });
        const r = await api.ytBiliFavVideos(id, page);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { page: r.value.page || page, hasMore: r.value.has_more });
        return;
      }
      case "bili_watch_later": {
        const r = await api.ytBiliWatchLater();
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { hasMore: false });
        return;
      }
      case "bili_history": {
        const r = await api.ytBiliHistory(append && cur.max > 0 ? cur.max : undefined, append && cur.viewAt > 0 ? cur.viewAt : undefined);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { max: r.value.cursor.max, viewAt: r.value.cursor.view_at, hasMore: r.value.has_more });
        return;
      }
      case "bili_user_videos": {
        const mid = Number(over?.mid ?? cur.mid);
        if (!Number.isFinite(mid) || mid <= 0) return fail({ code: "URL_INVALID", detail: "mid missing" });
        const r = await api.ytBiliUserVideos(mid, page);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { page: r.value.page || page, hasMore: r.value.has_more });
        return;
      }
      case "dy_following": {
        const r = await api.ytDyFollowing(append ? cur.cursor : 0);
        if (!r.ok) return fail(r.error);
        if (seq !== plistSeq) return;
        dispatch({
          type: "plist/ok",
          append,
          channels: r.value.items.map((x) => ({ id: x.id, name: x.name, sign: x.sign, face: x.face || "", handle: x.handle, fans: x.fans })),
          cursor: r.value.offset,
          total: r.value.total ?? 0,
          hasMore: r.value.has_more,
        });
        return;
      }
      case "dy_collections": {
        const r = await api.ytDyCollections(append ? cur.cursor : 0);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { cursor: r.value.cursor, hasMore: r.value.has_more });
        return;
      }
      case "dy_watch_later": {
        const r = await api.ytDyWatchLater(append ? cur.cursor : 0);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { cursor: r.value.offset, hasMore: r.value.has_more });
        return;
      }
      case "dy_history": {
        const r = await api.ytDyHistory(append ? cur.cursor : 0);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { cursor: r.value.cursor, hasMore: r.value.has_more });
        return;
      }
      case "dy_user_videos": {
        const sec = String(over?.mid ?? cur.mid ?? "").trim();
        if (!sec) return fail({ code: "URL_INVALID", detail: "sec_uid missing" });
        const r = await api.ytDyUserVideos(sec, append && cur.cursor > 0 ? cur.cursor : undefined);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { cursor: r.value.cursor, hasMore: r.value.has_more });
        return;
      }
      case "dy_likes": {
        const r = await api.ytDyLikes(append && cur.cursor > 0 ? cur.cursor : undefined);
        if (!r.ok) return fail(r.error);
        videos(r.value.items, { cursor: r.value.cursor, hasMore: r.value.has_more });
        return;
      }
    }
  };

  const platListEnsure = async (
    view: "subs" | "favorites" | "watchlater" | "history",
    force = false,
    platform?: Platform,
  ): Promise<void> => {
    const cur = get();
    const p = platform ?? cur.ui.platform;
    if (p === "youtube") return;
    if (!(p === "bili" ? cur.platAuth.bili : cur.platAuth.dy).logged_in) return;
    const pl = cur.plist;
    const key: PlatListKey =
      p === "bili"
        ? view === "subs"
          ? "bili_followings"
          : view === "favorites"
            ? "bili_fav_folders"
            : view === "watchlater"
              ? "bili_watch_later"
              : "bili_history"
        : view === "subs"
          ? "dy_following"
          : view === "favorites"
            ? "dy_collections"
            : view === "watchlater"
              ? "dy_watch_later"
              : "dy_history";
    // 收藏夹内 / UP 空间内 / 抖音频道视频内保持当前子列表，不自动跳回上一级
    if (key === "bili_fav_folders" && pl.key === "bili_fav_videos" && pl.folderId) return;
    if (key === "bili_followings" && pl.key === "bili_user_videos" && pl.mid) return;
    if (key === "dy_following" && (pl.key === "dy_user_videos" || pl.key === "dy_likes") && pl.mid) return;
    if (pl.key === key && pl.loading) return;
    if (pl.key === key && pl.loaded && !force) return;
    await loadPlatList(key, false);
  };

  const platListMore = async (): Promise<void> => {
    const pl = get().plist;
    if (!pl.key) return;
    await loadPlatList(pl.key, true);
  };

  const platPickFolder = async (id: string, name: string): Promise<void> => {
    actions.leaveWatch(); // 第二栏点击 → 第三栏展示夹内视频
    await loadPlatList("bili_fav_videos", false, { folderId: id, folderName: name });
  };

  const platPickUser = async (mid: string, name: string): Promise<void> => {
    actions.leaveWatch(); // 第二栏点击 → 第三栏展示该频道视频列表
    const p = get().ui.platform;
    if (p === "douyin") await loadPlatList("dy_user_videos", false, { mid, midName: name });
    else await loadPlatList("bili_user_videos", false, { mid, midName: name });
  };

  const platBack = async (): Promise<void> => {
    actions.leaveWatch();
    const pl = get().plist;
    if (pl.key === "bili_fav_videos") await loadPlatList("bili_fav_folders", false);
    else if (pl.key === "bili_user_videos") await loadPlatList("bili_followings", false);
    else if (pl.key === "dy_user_videos") await loadPlatList("dy_following", false);
  };

  /* ────────────── 第二栏工具（需求 4 / 7 / 11）：锁定 · 本机 list · 刷新 · 稍后看筛选/清理 ────────────── */

  const refreshList = async (view: "history" | "favorites" | "watchlater"): Promise<void> => {
    const cur = get();
    const p = cur.ui.platform;
    const logged = p === "youtube" ? cur.auth.logged_in : (p === "bili" ? cur.platAuth.bili : cur.platAuth.dy).logged_in;
    const local = cur.ui.localList || !logged || (view === "watchlater" && p === "youtube");
    if (local) {
      await Promise.all([loadStage({ view, platform: p }), refreshCounts()]);
      return;
    }
    if (p === "youtube") {
      const kind: LibraryKind = view === "history" ? "history" : view === "favorites" ? "liked" : "watch_later";
      await loadLib(kind, false);
      return;
    }
    await platListEnsure(view, true, p);
  };

  /** 稍后观看条目的看完判据：progress ≥ 95 视为已看完；缺省 / 更低 = 未看完 */
  const wlFinished = (pct: number | undefined | null): boolean => (pct ?? 0) >= 95;

  const clearWatchLater = async (): Promise<void> => {
    const cur = get();
    const p = cur.ui.platform;
    const filter = cur.ui.wlFilter;
    const label = PLATFORM_LABEL[p];
    const logged = p === "youtube" ? cur.auth.logged_in : (p === "bili" ? cur.platAuth.bili : cur.platAuth.dy).logged_in;
    const local = cur.ui.localList || !logged || (p === "youtube" && !logged);
    if (local) {
      if (p === "youtube") {
        toast("YouTube 稍后观看在账号里，登录后才能清理", { kind: "error" });
        return;
      }
      const lp = p === "bili" ? "bili" : "douyin";
      actions.askConfirm({
        title: `清空本机 ${label} 稍后看？`,
        body: "将移除本机保存的全部稍后看条目（未看完与已看完一并清空）；账号里的稍后看不受影响。",
        confirmLabel: "全部清理",
        danger: true,
        onConfirm: () => {
          const n = wlClear(lp);
          void loadStage({ view: "watchlater", platform: p });
          toast(n > 0 ? `已清理 ${n} 条` : "稍后看已经是空的", { kind: "ok" });
        },
      });
      return;
    }
    if (p === "youtube") {
      const items = (cur.lib.kind === "watch_later" ? cur.lib.items : []).filter((it) => {
        const fin = wlFinished(it.progress);
        return filter === "all" ? true : filter === "finished" ? fin : !fin;
      });
      if (items.length === 0) {
        toast("当前列表没有可清理的条目");
        return;
      }
      actions.askConfirm({
        title: `清理 ${items.length} 条稍后观看？`,
        body: "将从 YouTube 账号的「稍后观看」里逐条移除当前列表中的这些视频。",
        confirmLabel: "全部清理",
        danger: true,
        onConfirm: () => {
          void (async () => {
            let ok = 0;
            for (const it of items) {
              const r = await api.ytAccountRemoveWatchLater(it.vid);
              if (r.ok) ok += 1;
            }
            await loadLib("watch_later", false);
            toast(ok > 0 ? `已移除 ${ok} 条` : "未能移除任何条目", { kind: ok > 0 ? "ok" : "error" });
          })();
        },
      });
      return;
    }
    // B 站 / 抖音 账号云列表：服务端只有「清空全部」接口（无按条删除）
    actions.askConfirm({
      title: `清空 ${label} 账号稍后看？`,
      body: "将清空账号里的全部稍后看（未看完与已看完一并清空）；此操作会同步到账号。",
      confirmLabel: "全部清理",
      danger: true,
      onConfirm: () => {
        void (async () => {
          const r = await api.ytPlatWatchLaterClear(p === "bili" ? "bili" : "douyin");
          if (!r.ok) {
            toast(errorToastText(r.error), { kind: "error" });
            return;
          }
          await platListEnsure("watchlater", true, p);
          toast("已清空账号稍后看", { kind: "ok" });
        })();
      },
    });
  };

  /* ────────────── YouTube 订阅频道头像补抓（需求 6） ────────────── */

  const ensureYtFaces = async (cids: string[]): Promise<void> => {
    const have = get().ytFaces;
    const todo = cids.filter((id) => id && !have[id] && !faceAsked.has(id));
    if (todo.length === 0) return;
    for (const id of todo) faceAsked.add(id);
    // 并发 2：频道页首屏一次即可拿到头像（browse 结果里 header.avatar）；失败不重试（下次启动再试）
    let idx = 0;
    const worker = async (): Promise<void> => {
      while (idx < todo.length) {
        const id = todo[idx];
        idx += 1;
        if (!id) break;
        const r = await api.ytChannelPage(id);
        if (r.ok && r.value.avatar) {
          const faces = { ...get().ytFaces, [id]: r.value.avatar };
          storeYtFaces(faces);
          dispatch({ type: "ytfaces", faces: { [id]: r.value.avatar } });
        }
      }
    };
    await Promise.all([worker(), worker()]);
  };

  /* ────────────── 抖音喜欢（第一栏 · 喜欢） ────────────── */

  const loadDyLikes = async (more = false): Promise<void> => {
    const cur = get();
    if (!cur.platAuth.dy.logged_in) return;
    const dl = cur.dyLikes;
    if (more) {
      if (!dl.hasMore || dl.loading || dl.loadingMore) return;
    } else if (dl.loading) {
      return;
    }
    const seq = ++likesSeq;
    dispatch({ type: "dylikes/start", append: more });
    const r = await api.ytDyLikes(more ? dl.cursor : undefined);
    if (seq !== likesSeq) return;
    if (r.ok) {
      rememberFeed(r.value.items);
      dispatch({ type: "dylikes/ok", items: r.value.items, cursor: r.value.cursor, hasMore: r.value.has_more, append: more });
    } else dispatch({ type: "dylikes/err", error: r.error, append: more });
  };

  /* ────────────── 下载（第一栏 · 下载 / 播放页） ────────────── */

  const refreshDownloads = async (): Promise<void> => {
    const seq = ++dlSeq;
    dispatch({ type: "downloads/start" });
    const r = await api.ytDownloadList();
    if (seq !== dlSeq) return;
    if (r.ok) dispatch({ type: "downloads/ok", dir: r.value.dir, items: r.value.items });
    else dispatch({ type: "downloads/err", error: r.error });
  };

  const startDownload = async (vid: string, title?: string | null): Promise<void> => {
    if (!vid) return;
    const platform = platformOfVid(vid);
    const r = await api.ytDownloadStart(vid, platform);
    if (!r.ok) {
      toast(errorToastText(r.error), { kind: "error", ttl: 5000 });
      return;
    }
    void refreshDownloads();
    toast(`已开始下载：${title || r.value.title}`, {
      kind: "ok",
      actionLabel: "查看",
      onAction: () => actions.openDownloads(),
    });
  };

  /* ────────────── 全局播放清单（第一栏 · 播放清单 / 播放页） ────────────── */

  const playlistMeta = (vid: string, given?: { title?: string | null; channel?: string | null; dur?: number }): { title: string; channel: string; dur: number; thumb: string } => {
    const m = lookupVid(vid);
    const cur = get();
    const detail = cur.watch.detail && cur.watch.detail.vid === vid ? cur.watch.detail : null;
    const title = (given?.title && given.title !== vid ? given.title : "") || detail?.title || m?.title || cur.play.title || vid;
    const channel = given?.channel || detail?.channel || m?.channel || "";
    const dur = given?.dur || detail?.duration || m?.dur || 0;
    const thumb = m?.thumb || "";
    return { title, channel, dur, thumb };
  };

  const playlistPlay = async (vid?: string): Promise<void> => {
    const items = get().playlist;
    if (items.length === 0) {
      toast("播放清单是空的，先在观看页点「加入播放清单」");
      return;
    }
    let idx = vid ? items.findIndex((e) => e.vid === vid) : 0;
    if (idx < 0) idx = 0;
    const entry = items[idx];
    if (!entry) return;
    dispatch({ type: "plq", queue: { vids: items.map((e) => e.vid), idx } });
    await playVideo({ vid: entry.vid, title: entry.title, channel: entry.channel, dur: entry.dur });
  };

  /* ────────────── SponsorBlock（增强层 yt_enhance_get 拉段 + 到点自动跳过） ────────────── */

  const loadEnhance = async (vid: string): Promise<void> => {
    if (!vid || vid === sbVid) return;
    sbVid = vid;
    sbSegs = [];
    sbDone.clear();
    const r = await api.ytEnhanceGet(vid, ["sb"]);
    if (!r.ok || sbVid !== vid) return;
    const list = (r.value.sb ?? []).filter((x) => x && x.e > x.s && (!x.action || x.action === "skip"));
    sbSegs = list.sort((a, b) => a.s - b.s);
  };

  const clearSkipLater = (ev: { vid: string; category: string; from: number; to: number }): void => {
    window.setTimeout(() => {
      const cur = stateRef.current.skip;
      if (cur && cur.vid === ev.vid && cur.to === ev.to && cur.from === ev.from) dispatch({ type: "skip", ev: null });
    }, 8000);
  };

  const maybeSkip = (vid: string, pos: number): void => {
    if (!sbSegs.length || sbVid !== vid) return;
    const cur = get();
    if (cur.play.vid !== vid || cur.play.phase !== "playing") return;
    for (const seg of sbSegs) {
      if (pos < seg.s || pos >= seg.e) continue;
      const key = `${vid}:${seg.s}:${seg.e}`;
      if (sbDone.has(key)) continue;
      sbDone.add(key);
      const ev = { vid, category: seg.category, from: seg.s, to: seg.e };
      dispatch({ type: "skip", ev });
      clearSkipLater(ev);
      void seekAbs(seg.e, true);
      return;
    }
  };

  /* ────────────── 连播（P01 §02：eof 后停在结尾 3 秒 toast → 自动播下一条） ────────────── */

  const handleEnded = (): void => {
    const cur = get();
    void refreshCounts();
    const scheduleAutoplay = (next: { vid: string; title: string; channel: string; dur: number }): void => {
      const deadline = Date.now() + 3000;
      const pending: AutoplayPending = { ...next, deadline };
      dispatch({ type: "autoplay", pending });
      if (autoplayTimer != null) window.clearTimeout(autoplayTimer);
      autoplayTimer = window.setTimeout(() => {
        autoplayTimer = null;
        const p = stateRef.current.autoplay;
        if (!p || p.deadline !== deadline) return;
        dispatch({ type: "autoplay", pending: null });
        void playVideo({ vid: p.vid, title: p.title, channel: p.channel, dur: p.dur });
      }, 3000);
    };
    // ⓪ 全局播放清单连续播放队列：优先按清单顺序播下一条（不受「自动连播」开关影响）
    if (cur.plQueue) {
      const q = cur.plQueue;
      const nextVid = q.vids[q.idx + 1];
      if (nextVid) {
        const entry = cur.playlist.find((e) => e.vid === nextVid);
        const meta = playlistMeta(nextVid, {
          title: entry?.title,
          channel: entry?.channel,
          dur: entry?.dur,
        });
        dispatch({ type: "plq", queue: { vids: q.vids, idx: q.idx + 1 } });
        scheduleAutoplay({ vid: nextVid, title: meta.title, channel: meta.channel, dur: meta.dur });
        return;
      }
      // 队列播完 → 清掉连续播放标记，继续走普通连播规则
      dispatch({ type: "plq", queue: null });
    }
    if (!cur.settings.tube.autoplay_next) return;
    let next: { vid: string; title: string; channel: string; dur: number } | null = null;
    // ① 相关推荐第一条（观看页真正「接下来播放」）
    const w = cur.watch;
    if (w.vid === cur.play.vid && w.detail) {
      const rel = w.detail.related.find((x) => x.vid !== cur.play.vid);
      if (rel) next = { vid: rel.vid, title: rel.title, channel: rel.channel, dur: rel.dur };
    }
    // ② 回退当前列表的下一行
    if (!next) {
      const rows = cur.stage.rows;
      const idx = rows.findIndex((r) => r.video.vid === cur.play.vid);
      if (idx >= 0) {
        const nextRow = rows.slice(idx + 1).find((r) => !r.missing);
        if (nextRow) {
          const v = nextRow.video;
          next = { vid: v.vid, title: v.title, channel: v.channel, dur: v.dur };
        }
      }
    }
    if (!next) return; // 没有下一条：不续播，回 stopped
    scheduleAutoplay(next);
  };

  /* ────────────── 事件处理（7 个 yt-*） ────────────── */

  const handlers: YtEventHandlers = {
    "yt-play-state": (ev: PlayStateEvent) => {
      const cur = get();
      if (ev.phase === "stopped") {
        // playGuards：旧 vid 的迟到事件 / 切行前清理（switching）→ 丢弃
        if (shouldDropStopped(ev, cur.play.vid, switching.current)) return;
        const ended = isEofStopped(cur.play.phase); // 前端从不主动 stop（除切行前）→ playing 收到 stopped 即 eof
        dispatch({ type: "play/state", ev, ended });
        if (ended) handleEnded();
        else {
          void refreshCounts();
          void loadStage();
        }
        return;
      }
      const wasPlaying = cur.play.phase === "playing";
      dispatch({ type: "play/state", ev });
      if (ev.phase === "playing" && !wasPlaying) {
        // 首帧：后端在 first-frame 置已读并写 history → 静默刷新聚合与列表
        void syncLibrary();
        void loadStage();
        void refreshCounts();
      }
      if ((ev.phase === "playing" || ev.phase === "resolving") && ev.vid) {
        if (ev.title && isExternalVid(ev.vid)) rememberVid({ vid: ev.vid, title: ev.title });
        void loadWatchDetail(ev.vid);
        if (!isExternalVid(ev.vid)) void loadEnhance(ev.vid);
      }
    },

    "yt-time-pos": (ev) => {
      // playGuards：拖动进度条（scrubbing）期间丢弃在途的 4Hz 回写
      if (!shouldDropTimePos(scrubbing.current)) {
        dispatch({ type: "play/timepos", ev });
        maybeSkip(ev.vid, ev.pos);
      }
      // 观看列表实时更新（需求 7）：播放中每 ~6s 静默刷新一次本机历史 / 计数（列表列与历史页直接跟着变）
      const nowMs = Date.now();
      if (nowMs - lastListSync > 6000) {
        lastListSync = nowMs;
        void refreshCounts();
        const cur = get();
        if (cur.ui.page === "list" && (cur.view === "history" || cur.view === "watchlater")) {
          void loadStage({ view: cur.view, platform: cur.ui.platform });
        }
      }
    },

    "yt-error": (ev) => {
      const err: AppError = ev.detail !== undefined ? { code: ev.code, detail: ev.detail } : { code: ev.code };
      dispatch({ type: "play/error", error: err });
      void refreshCounts();
    },

    "yt-source-updated": (ev) => {
      dispatch({ type: "sources", sources: [ev.source] });
      void refreshLibraryAndStage();
    },

    "yt-probe-changed": (ev) => {
      dispatch({ type: "probe", probe: ev });
    },

    "yt-skip": (ev) => {
      dispatch({ type: "skip", ev });
      window.setTimeout(() => {
        if (stateRef.current.skip === ev) dispatch({ type: "skip", ev: null });
      }, 8000);
    },

    "yt-auth-changed": (ev) => {
      if (ev.state === "logged_in" && ev.account) {
        const prev = get().auth.account;
        const account: AuthAccount = { ...ev.account, expires_at: prev?.expires_at ?? 0 };
        dispatch({ type: "auth", auth: { logged_in: true, account } });
      } else if (ev.state === "expired") {
        dispatch({ type: "auth", auth: { logged_in: false, account: null } });
        toast("登录已过期，请重新登录", { kind: "error", ttl: 5000 });
      } else {
        dispatch({ type: "auth", auth: { logged_in: false, account: null } });
      }
    },
  };

  /* ────────────── 全屏 ────────────── */

  const setFullscreen = async (on: boolean): Promise<void> => {
    if (IS_TAURI) {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const w = getCurrentWindow();
        await w.setFullscreen(on);
        let fs = on;
        try {
          fs = await w.isFullscreen();
        } catch {
          /* 读不到就按请求值 */
        }
        dispatch({ type: "ui", patch: { fullscreen: fs } });
      } catch (e) {
        toast(`无法切换全屏：${e instanceof Error ? e.message : String(e)}`, { kind: "error" });
      }
      return;
    }
    try {
      if (on) {
        await document.documentElement.requestFullscreen();
        dispatch({ type: "ui", patch: { fullscreen: true } });
      } else {
        if (document.fullscreenElement) await document.exitFullscreen();
        dispatch({ type: "ui", patch: { fullscreen: false } });
      }
    } catch {
      toast("浏览器拒绝了全屏请求", { kind: "error" });
    }
  };

  /* ────────────── actions 实现 ────────────── */

  /** 壳层视图互斥（契约 §4）：开任意一个 shell view 前先复位其它 view 字段（同刻只允许一个）。 */
  const closedShellViews = (): Partial<UiState> => ({
    settingsTab: null,
    paletteOpen: false,
    addOpen: false,
    commentOpen: false,
    shortcutsOpen: false,
  });

  const actions: Actions = {
    /* 启动：settings 水合 → 并行探活/账号/计数/聚合 → 首屏列表 → 启动静默刷新 */
    boot: async () => {
      if (booted) return;
      booted = true;
      const s = await api.ytSettingsGet();
      if (s.ok) dispatch({ type: "hydrate", settings: s.value });
      else toast(errorToastText(s.error), { kind: "error" });
      void api.ytProbe().then((r) => {
        if (r.ok) dispatch({ type: "probe", probe: r.value });
      });
      void api.ytKernelInfo().then((r) => {
        if (r.ok) dispatch({ type: "kernel", info: r.value });
      });
      void refreshAuth();
      void refreshPlatAuth();
      void refreshCounts();
      void syncLibrary();
      void loadHome();
      await loadStage();
      // 启动静默刷新：只刷「已知 last_refresh 且 > 30min」的源（派生源不猜，等用户手动刷新）
      const rail = selectRail(get());
      const stale = rail.sources.filter((x) => staleForSilentRefresh(x)).map(toSource);
      if (stale.length > 0) {
        void runPool(stale, (r) => {
          if (r.ok) dispatch({ type: "sources", sources: [r.value.source] });
        }).then(() => refreshLibraryAndStage());
      }
    },

    refreshSettings,
    refreshStage: loadStage,
    syncLibrary,
    refreshCounts,
    refreshAuth,
    refreshPlatAuth,
    reprobe: async () => {
      const r = await api.ytProbe();
      if (r.ok) {
        dispatch({ type: "probe", probe: r.value });
        toast("已重新检测引擎与代理", { kind: "ok" });
      } else {
        toast(errorToastText(r.error), { kind: "error" });
      }
    },

    /* 导航 / 列表 */
    selectView: (view, srcId) => {
      dispatch({ type: "view", view, srcId: srcId ?? null });
      // Q-F4：dispatch 后 get() 仍是旧 view/srcId → 必须把新值显式传给 loadStage（否则列表滞后一档）
      void loadStage({ view, srcId: srcId ?? null });
      void refreshCounts();
    },

    setUnreadOnly: (on) => {
      dispatch({ type: "unreadOnly", on });
      void loadStage({ unreadOnly: on });
    },

    /* 内容页（Dock 切页 = 真正的导航；需求 13：第一栏点击时第三栏若有播放任务 → 保持播放任务） */
    openHome: (refresh) => {
      dispatch({ type: "page", page: "home", back: null });
      const cur = get();
      const p = cur.ui.platform;
      if (p === "bili") {
        if (refresh || (!cur.bili.loaded && !cur.bili.loading)) void loadBili("replace");
      } else if (p === "douyin") {
        if (cur.dy.tab === "hot") {
          if (refresh || (!cur.dy.hotLoaded && !cur.dy.hotLoading)) void loadDyHot();
        } else if (refresh || (!cur.dy.loaded && !cur.dy.loading)) void loadDyFeed();
      } else if (refresh || !cur.home.loaded) void loadHome();
    },

    refreshHome: () => {
      const cur = get();
      if (cur.ui.platform === "bili") void loadBili("replace");
      else if (cur.ui.platform === "douyin") {
        if (cur.dy.tab === "hot") void loadDyHot();
        else void loadDyFeed();
      } else void loadHome();
    },

    switchPlatform: (platform) => {
      const cur = get();
      if (cur.ui.platform === platform) return;
      // 需求 13：点击第一栏（平台切换）→ 第三栏有播放任务就继续保持播放任务（不收起观看层）
      storePlatform(platform);
      dispatch({ type: "platform", platform });
      // 当前页按新平台自己的独立数据分派（各平台切片互不串）
      if (cur.ui.page === "home") {
        if (platform === "bili") {
          if (!cur.bili.loaded && !cur.bili.loading) void loadBili("replace");
        } else if (platform === "douyin") {
          if (cur.dy.tab === "hot") {
            if (!cur.dy.hotLoaded && !cur.dy.hotLoading) void loadDyHot();
          } else if (!cur.dy.loaded && !cur.dy.loading) void loadDyFeed();
        } else if (!cur.home.loaded) void loadHome();
      } else if (cur.ui.page === "list") {
        if (cur.view === "history") {
          if (platform === "youtube" && cur.auth.logged_in) void loadLib("history", false);
          void loadStage({ view: "history", platform });
        } else if (cur.view === "favorites") {
          if (platform === "youtube" && cur.auth.logged_in) void loadLib("liked", false);
          void loadStage({ view: "favorites", platform });
        } else if (cur.view === "watchlater") {
          if (platform === "youtube") {
            if (cur.auth.logged_in) void loadLib("watch_later", false);
          } else void loadStage({ view: "watchlater", platform });
        }
        // 订阅页按平台渲染（YouTube 走账号/本地源，B 站/抖音是匿名提示），无需额外加载
      }
      // 搜索页：三平台搜索切片各自保留（state.searches[platform]），切过去直接看上次的关键词与结果
    },

    openBili: (tab) => {
      dispatch({ type: "page", page: "home", back: null });
      storePlatform("bili");
      dispatch({ type: "platform", platform: "bili" });
      const cur = get().bili;
      const target = tab ?? cur.tab;
      if (target !== cur.tab) {
        dispatch({ type: "bili/tab", tab: target });
        void loadBili("replace", { tab: target });
      } else if (!cur.loaded && !cur.loading) {
        void loadBili("replace");
      }
    },

    setBiliTab: (tab) => {
      const cur = get().bili;
      if (cur.tab === tab) return;
      actions.leaveWatch(); // 第二栏栏目行点击 → 第三栏展示对应视频列表
      dispatch({ type: "bili/tab", tab });
      void loadBili("replace", { tab });
    },

    biliNext: () => loadBili("replace"),

    biliRid: (rid) => {
      const cur = get().bili;
      if (cur.tab === "ranking" && cur.rid === rid && cur.loaded) return Promise.resolve();
      actions.leaveWatch();
      dispatch({ type: "bili/tab", tab: "ranking", rid });
      return loadBili("replace", { tab: "ranking", rid });
    },

    loadBili,

    openDouyin: (tab) => {
      dispatch({ type: "page", page: "home", back: null });
      storePlatform("douyin");
      dispatch({ type: "platform", platform: "douyin" });
      const cur = get().dy;
      const target = tab ?? cur.tab;
      if (target !== cur.tab) dispatch({ type: "dy/tab", tab: target });
      if (target === "hot") {
        if (target !== cur.tab || (!cur.hotLoaded && !cur.hotLoading)) void loadDyHot();
      } else if (!cur.loaded && !cur.loading) {
        void loadDyFeed();
      }
    },

    setDyTab: (tab) => {
      const cur = get().dy;
      if (cur.tab === tab) return;
      actions.leaveWatch(); // 第二栏栏目行点击 → 第三栏展示对应视频列表
      dispatch({ type: "dy/tab", tab });
      if (tab === "hot") {
        if (!cur.hotLoaded && !cur.hotLoading) void loadDyHot();
      } else if (!cur.loaded && !cur.loading) {
        void loadDyFeed();
      }
    },

    dyNext: () => {
      const d = get().dy;
      return d.tab === "hot" ? loadDyHot() : loadDyFeed();
    },

    loadDyFeed,
    loadDyHot,
    loadDyRelated,

    openSubs: () => {
      const keep = keepOverlay(); // 需求 13：第一栏点击 → 保持播放任务
      dispatch({ type: "page", page: "list", back: null });
      actions.selectView("inbox");
      restoreOverlay(keep);
      // 仅 YouTube：登录态拉账号订阅动态（FEsubscriptions，所有已订阅频道混排）；B 站/抖音订阅页按账号关注/频道视频渲染
      const cur = get();
      if (cur.ui.platform === "youtube" && cur.auth.logged_in) void loadSubs(cur.subs.params, cur.subs.channelId, false);
      if (cur.ui.platform !== "youtube") void platListEnsure("subs");
    },

    openHistory: () => {
      const keep = keepOverlay();
      dispatch({ type: "page", page: "list", back: null });
      actions.selectView("history");
      restoreOverlay(keep);
      // selectView → loadStage 已按当前平台过滤本机历史；YouTube 登录态另外拉账号观看记录（FEhistory）
      const cur = get();
      if (cur.ui.platform === "youtube" && cur.auth.logged_in) void loadLib("history", false);
      if (cur.ui.platform !== "youtube") void platListEnsure("history");
    },

    openFavorites: () => {
      const keep = keepOverlay();
      dispatch({ type: "page", page: "list", back: null });
      actions.selectView("favorites");
      restoreOverlay(keep);
      // selectView → loadStage 已按当前平台过滤本机收藏；YouTube 登录态另外拉账号赞过的视频（VLLL）
      const cur = get();
      if (cur.ui.platform === "youtube" && cur.auth.logged_in) void loadLib("liked", false);
      if (cur.ui.platform !== "youtube") void platListEnsure("favorites");
    },

    openWatchLater: () => {
      const keep = keepOverlay();
      dispatch({ type: "page", page: "list", back: null });
      actions.selectView("watchlater");
      restoreOverlay(keep);
      // YouTube = 账号稍后观看（VLWL）；B 站/抖音 = 本机按平台独立存（selectView → loadStage 已读取）
      const cur = get();
      if (cur.ui.platform === "youtube" && cur.auth.logged_in) void loadLib("watch_later", false);
      if (cur.ui.platform !== "youtube") void platListEnsure("watchlater");
    },

    /* 第一栏 · 抖音喜欢 / 下载 / 全局播放清单（需求 9 / 10 / 12；需求 13：第一栏点击保持播放任务） */
    openDyLikes: () => {
      dispatch({ type: "page", page: "likes", back: null });
      if (get().ui.platform !== "douyin") {
        storePlatform("douyin");
        dispatch({ type: "platform", platform: "douyin" });
      }
      void loadDyLikes(false);
    },

    loadDyLikes,

    openDownloads: () => {
      dispatch({ type: "page", page: "downloads", back: null });
      void refreshDownloads();
    },

    refreshDownloads,
    startDownload,

    openPlaylist: () => {
      dispatch({ type: "page", page: "playlist", back: null });
    },

    playlistAdd: (e) => {
      if (!e.vid) return;
      const meta = playlistMeta(e.vid, e);
      const items = plAdd({ vid: e.vid, ...meta });
      dispatch({ type: "pl", items });
      toast("已加入播放清单", { kind: "ok", actionLabel: "打开", onAction: () => actions.openPlaylist() });
    },

    playlistRemove: (vid) => {
      const items = plRemove(vid);
      dispatch({ type: "pl", items });
      const q = get().plQueue;
      if (q) {
        const vids = q.vids.filter((v) => v !== vid);
        if (vids.length === 0) dispatch({ type: "plq", queue: null });
        else {
          const cur = q.vids[q.idx] ?? "";
          const idx = Math.max(0, vids.indexOf(cur));
          dispatch({ type: "plq", queue: { vids, idx } });
        }
      }
    },

    playlistClear: () => {
      const n = get().playlist.length;
      if (n === 0) return;
      actions.askConfirm({
        title: "清空播放清单？",
        body: `将移除播放清单里的全部 ${n} 条视频（不会删除任何别的内容）。`,
        confirmLabel: "清空",
        danger: true,
        onConfirm: () => {
          plClear();
          dispatch({ type: "pl", items: plList() });
          dispatch({ type: "plq", queue: null });
          toast("已清空播放清单", { kind: "ok" });
        },
      });
    },

    playlistPlay,
    playlistStopQueue: () => {
      dispatch({ type: "plq", queue: null });
      toast("已停止连续播放");
    },

    /* 第二栏工具（需求 4 / 7 / 11） */
    toggleLcolLock: () => {
      const cur = get();
      const next = !cur.ui.lcolLocked;
      storeLcolLock(next);
      if (next) {
        const pin: LcolPin = {
          mode: listModeOf(cur.ui.page, cur.view),
          platform: cur.ui.platform,
          view: cur.view,
          srcId: cur.srcId,
        };
        dispatch({ type: "ui", patch: { lcolLocked: true, lcolPin: pin } });
        toast("已锁定第二栏清单（点第一栏不再切换）", { kind: "ok" });
      } else {
        dispatch({ type: "ui", patch: { lcolLocked: false, lcolPin: null } });
        toast("已解除第二栏锁定");
      }
    },

    setLocalList: (on) => dispatch({ type: "ui", patch: { localList: on } }),
    setWlFilter: (f) => dispatch({ type: "ui", patch: { wlFilter: f } }),
    refreshList,
    clearWatchLater,
    ensureYtFaces,

    setYtChip: (id) => {
      const cur = get();
      if (cur.ui.ytChip === id && id !== "discover") return;
      actions.leaveWatch(); // 第二栏栏目点击 → 第三栏展示对应视频列表
      dispatch({ type: "ui", patch: { ytChip: id } });
      const logged = get().auth.logged_in;
      if (id === "all") {
        if (!cur.home.loaded && !cur.home.loading) void loadHome();
      } else if (id === "discover") {
        void loadHome();
      } else if (id === "recent") {
        if (logged) void loadSubs(get().subs.params, get().subs.channelId, false);
      } else if (id === "watched") {
        if (logged) void loadLib("history", false);
        void refreshCounts();
      } else {
        const chip = YT_CHIPS.find((c) => c.id === id);
        if (chip?.query) void actions.runSearch(chip.query, { platform: "youtube", kind: chip.kind });
      }
    },

    refreshYtChip: () => {
      const cur = get();
      const chip = cur.ui.ytChip;
      const logged = cur.auth.logged_in;
      if (chip === "recent") {
        if (logged) void loadSubs(cur.subs.params, cur.subs.channelId, false);
        return;
      }
      if (chip === "watched") {
        if (logged) void loadLib("history", false);
        void refreshCounts();
        return;
      }
      if (chip === "all" || chip === "discover") {
        void loadHome();
        return;
      }
      const c = YT_CHIPS.find((x) => x.id === chip);
      if (c?.query) void actions.runSearch(c.query, { platform: "youtube", kind: c.kind });
    },

    openSearch: () => {
      // 需求 15：搜索框只挂在首页——⌘F 不再跳搜索页，而是回首页并聚焦首页搜索框（searchTick 信号）
      actions.leaveWatch();
      const cur = get();
      if (cur.ui.page !== "home") dispatch({ type: "page", page: "home", back: null });
      dispatch({ type: "ui", patch: { searchTick: cur.ui.searchTick + 1 } });
    },

    /** 收起观看覆盖层（不暂停播放；内容页会显示迷你播放条） */
    leaveWatch: () => {
      const cur = get();
      if (cur.play.overlay) dispatch({ type: "play/overlay", on: false });
      if (cur.ui.commentOpen) dispatch({ type: "ui", patch: { commentOpen: false } });
    },

    goBack: () => {
      const cur = get();
      if (cur.play.overlay) {
        actions.backToList();
        return;
      }
      if (cur.ui.backPage) {
        dispatch({ type: "page", page: cur.ui.backPage, back: null });
        return;
      }
      if (cur.ui.page !== "home") dispatch({ type: "page", page: "home", back: null });
    },

    loadHome,
    loadHomeMore: () => loadHome(true),

    loadSubs: (params, channelId) => {
      void loadSubs(params ?? "", channelId ?? "", false);
    },
    subsPick: (params, channelId) => {
      if (get().subs.params === params && get().subs.loaded) return;
      actions.leaveWatch(); // 第二栏频道行点击 → 第三栏展示该频道视频
      void loadSubs(params, channelId, false);
    },
    subsMore: () => loadSubs(get().subs.params, get().subs.channelId, true),

    submitSearch: async (q) => {
      const text = q.trim();
      if (!text) return;
      const cur = get();
      if (cur.ui.page !== "search") dispatch({ type: "page", page: "search", back: cur.ui.page });
      if (/^[A-Za-z0-9_-]{11}$/.test(text)) {
        await playVideo({ vid: text });
        return;
      }
      if (/youtube\.com|youtu\.be/i.test(text)) {
        const p = await api.ytParseUrl(text);
        if (p.ok) {
          const k = p.value.kind;
          if ((k === "video" || k === "shorts" || k === "live") && p.value.id) {
            await playVideo({ vid: p.value.id });
            return;
          }
          if (k === "channel" && p.value.id) {
            actions.openChannel(p.value.id);
            return;
          }
        }
      }
      // B 站 / 抖音 链接与分享文案（b23.tv、bilibili.com/video/BV…、v.douyin.com、av 号…）→ yt_resolve_link 触网解析
      if (/bilibili\.com|b23\.tv|bili2233\.cn|douyin\.com|iesdouyin\.com|(^|[^A-Za-z0-9])BV[0-9A-Za-z]{10}\b|(^|[^A-Za-z0-9])av\d+/i.test(text)) {
        const r = await api.ytResolveLink(text);
        if (r.ok && r.value.id) {
          await playVideo({ vid: r.value.id });
          return;
        }
        if (!r.ok) {
          toast(errorToastText(r.error), { kind: "error", ttl: 5000 });
          return;
        }
      }
      actions.leaveWatch();
      const platform = cur.ui.platform;
      if (platform === "bili") {
        await actions.runSearch(text, { platform: "bili" });
        return;
      }
      if (platform === "douyin") {
        await loadDySuggest(text);
        return;
      }
      await actions.runSearch(text, { platform: "youtube" });
    },

    runSearch: async (q, opts) => {
      const clean = q.trim();
      const platform: Platform = opts?.platform ?? get().ui.platform;
      if (!clean) {
        dispatch({ type: "search/platform", platform, q: "", searched: false });
        return;
      }
      if (platform === "douyin") {
        await loadDySuggest(clean);
        return;
      }
      const prev = get().searches[platform];
      const sort = opts?.sort ?? prev.sort;
      const upload = opts?.upload ?? (platform === "youtube" ? prev.upload : "");
      const kind = opts?.kind ?? (platform === "youtube" ? prev.kind : "");
      const seq = ++searchSeq[platform];
      dispatch({ type: "search/start", q: clean, sort, upload, kind, platform });
      if (platform === "bili") {
        const r = await api.ytBiliSearch(clean, 1, sort || undefined);
        if (seq !== searchSeq.bili) return;
        if (r.ok) {
          rememberFeed(r.value.items);
          dispatch({
            type: "search/ok",
            items: r.value.items,
            cursor: null,
            append: false,
            page: r.value.page || 1,
            hasMore: r.value.has_more,
            platform: "bili",
          });
        } else dispatch({ type: "search/err", error: r.error, append: false, platform: "bili" });
        return;
      }
      const r = await api.ytSearchPage({
        q: clean,
        sort: sort || undefined,
        upload: upload || undefined,
        kind: kind || undefined,
      });
      if (seq !== searchSeq.youtube) return;
      if (r.ok) {
        rememberFeed(r.value.items);
        dispatch({ type: "search/ok", items: r.value.items, cursor: r.value.cursor, append: false, platform: "youtube" });
      } else dispatch({ type: "search/err", error: r.error, append: false, platform: "youtube" });
    },

    searchMore: async () => {
      const active = get().ui.platform;
      const s = get().searches[active];
      if (!s.q || s.loading || s.loadingMore) return;
      if (active === "douyin") return;
      if (active === "bili") {
        if (!s.hasMore) return;
        const seq = ++searchSeq.bili;
        dispatch({ type: "search/more", platform: "bili" });
        const r = await api.ytBiliSearch(s.q, s.page + 1, s.sort || undefined);
        if (seq !== searchSeq.bili) return;
        if (r.ok) {
          rememberFeed(r.value.items);
          dispatch({
            type: "search/ok",
            items: r.value.items,
            cursor: null,
            append: true,
            page: r.value.page || s.page + 1,
            hasMore: r.value.has_more,
            platform: "bili",
          });
        } else dispatch({ type: "search/err", error: r.error, append: true, platform: "bili" });
        return;
      }
      if (!s.cursor) return;
      const seq = ++searchSeq.youtube;
      dispatch({ type: "search/more", platform: "youtube" });
      const r = await api.ytSearchPage({
        q: s.q,
        sort: s.sort || undefined,
        upload: s.upload || undefined,
        kind: s.kind || undefined,
        cursor: s.cursor,
      });
      if (seq !== searchSeq.youtube) return;
      if (r.ok) {
        rememberFeed(r.value.items);
        dispatch({ type: "search/ok", items: r.value.items, cursor: r.value.cursor, append: true, platform: "youtube" });
      } else dispatch({ type: "search/err", error: r.error, append: true, platform: "youtube" });
    },

    setSearchFilter: async (patch) => {
      const platform = get().ui.platform;
      const cur = get().searches[platform];
      const next = { ...cur, ...patch };
      dispatch({ type: "search/ui", patch, platform });
      if (next.q) await actions.runSearch(next.q, { sort: next.sort, upload: next.upload, kind: next.kind, platform });
    },

    openChannel: (cid, _name) => {
      if (!cid) return;
      actions.leaveWatch();
      const cur = get();
      const back = cur.ui.page === "ytchannel" ? cur.ui.backPage : cur.ui.page;
      dispatch({ type: "page", page: "ytchannel", back });
      void loadChannel(cid, false);
    },

    channelMore: async () => {
      const c = get().ytchannel;
      if (!c.cid || !c.cursor || c.loading || c.loadingMore) return;
      await loadChannel(c.cid, true);
    },

    loadWatchDetail,

    setWatchUi: (patch) => dispatch({ type: "watch/ui", patch }),

    setSpeed: async (speed) => {
      const v = Math.min(4, Math.max(0.25, Math.round(speed * 100) / 100));
      const r = await api.ytSetSpeed(v);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "watch/ui", patch: { speed: typeof r.value.speed === "number" ? r.value.speed : v } });
    },

    setQuality: async (height) => {
      const p = get().play;
      const h = height > 0 ? height : 0;
      const r = await api.ytSetQuality(h, p.pos > 0 ? p.pos : undefined, p.phase === "paused" ? true : undefined);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "watch/ui", patch: { quality: h } });
      toast(h > 0 ? `画质：${h}p` : "画质：自动", { kind: "ok" });
    },

    toggleLike: async (vid) => {
      if (!get().auth.logged_in) {
        toast("需要先登录 YouTube 账号", { kind: "error", actionLabel: "去登录", onAction: () => actions.openSettings("account") });
        return;
      }
      const liked = get().watch.liked;
      const r = await api.ytAccountSetLike(vid, !liked);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "watch/ui", patch: { liked: !liked } });
      toast(!liked ? "已点赞" : "已取消点赞", { kind: "ok" });
    },

    addWatchLater: async (vid) => {
      // B 站 / 抖音：匿名模式无账号 → 稍后看落在本机、按平台各自独立（locallib）
      const lp = isExternalVid(vid) ? (vid.startsWith("bili:") ? "bili" : "douyin") : null;
      if (lp) {
        wlAdd(lp, vid);
        if (get().watch.vid === vid) dispatch({ type: "watch/ui", patch: { addedWL: true } });
        toast(`已加入本机「稍后看」（${PLATFORM_LABEL[lp]}）`, { kind: "ok" });
        if (get().view === "watchlater" && get().ui.platform === lp) void loadStage();
        return;
      }
      if (!get().auth.logged_in) {
        toast("需要先登录 YouTube 账号", { kind: "error", actionLabel: "去登录", onAction: () => actions.openSettings("account") });
        return;
      }
      const r = await api.ytAccountAddWatchLater(vid);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      if (get().watch.vid === vid) dispatch({ type: "watch/ui", patch: { addedWL: true } });
      toast("已加入「稍后观看」（YouTube）", { kind: "ok" });
      if (get().lib.kind === "watch_later") void loadLib("watch_later", false);
    },

    removeWatchLater: async (vid) => {
      if (isExternalVid(vid)) {
        wlRemove(vid);
        if (get().watch.vid === vid) dispatch({ type: "watch/ui", patch: { addedWL: false } });
        toast("已从本机「稍后看」移除", { kind: "ok" });
        if (get().view === "watchlater") void loadStage();
        return;
      }
      const r = await api.ytAccountRemoveWatchLater(vid);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "lib/remove", vid });
      if (get().watch.vid === vid) dispatch({ type: "watch/ui", patch: { addedWL: false } });
      toast("已从「稍后观看」移除", { kind: "ok" });
    },

    toggleSubscribe: async (cid, current) => {
      if (!cid) return;
      if (!get().auth.logged_in) {
        toast("需要先登录 YouTube 账号", { kind: "error", actionLabel: "去登录", onAction: () => actions.openSettings("account") });
        return;
      }
      const cur = get();
      const isCur = cur.watch.detail?.channel_id === cid ? cur.watch.subscribed : cur.ytchannel.cid === cid ? cur.ytchannel.subscribed : !!current;
      const next = !isCur;
      const r = await api.ytSetSubscribed(cid, next);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      const applied = typeof r.value.subscribed === "boolean" ? r.value.subscribed : next;
      const after = get();
      if (after.watch.detail?.channel_id === cid) dispatch({ type: "watch/ui", patch: { subscribed: applied } });
      if (after.ytchannel.cid === cid) dispatch({ type: "channel/sub", subscribed: applied });
      toast(applied ? "已订阅该频道" : "已取消订阅", { kind: "ok" });
    },

    loadLib,
    libMore: async () => {
      const l = get().lib;
      if (!l.kind) return;
      await loadLib(l.kind, true);
    },

    /* 平台账号（B 站 / 抖音 · P4）：第二栏云列表 */
    platListEnsure,
    platListMore,
    platPickFolder,
    platPickUser,
    platBack,

    hideVideo: async (vid) => {
      const r = await api.ytHideVideo(vid, true);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "feed/hide", vid });
      toast("已标记「不感兴趣」，以后不再推荐", {
        kind: "ok",
        actionLabel: "撤销",
        onAction: () => {
          void api.ytHideVideo(vid, false).then((x) => {
            if (x.ok) toast("已撤销「不感兴趣」", { kind: "ok" });
          });
        },
      });
    },

    hideChannel: async (cid, name) => {
      if (!cid && !name) return;
      const r = await api.ytHideChannel(cid, true, name);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "feed/hide", cid, name });
      const label = name ? `「${name}」` : "该频道";
      toast(`已屏蔽${label}，以后不再推荐`, {
        kind: "ok",
        actionLabel: "撤销",
        onAction: () => {
          void api.ytHideChannel(cid, false, name).then((x) => {
            if (x.ok) toast("已取消屏蔽频道", { kind: "ok" });
          });
        },
      });
    },

    setViewMode: (mode) => {
      if (get().settings.tube.ui.view_mode === mode) return;
      void actions.patchTube({ ui: { view_mode: mode } });
    },

    clearHistory: async () => {
      const scope = get().ui.platform;
      const label = PLATFORM_LABEL[scope];
      actions.askConfirm({
        title: `清空${label}观看历史？`,
        body: `只清空本机里 ${label} 的观看记录，其它平台（YouTube / B站 / 抖音）的历史各自独立、不受影响；订阅库、收藏与「继续观看」进度不受影响。`,
        confirmLabel: "清空历史",
        danger: true,
        onConfirm: () => {
          void (async () => {
            const r = await api.ytHistoryClear(scope);
            if (!r.ok) {
              toast(errorToastText(r.error), { kind: "error" });
              return;
            }
            dispatch({ type: "history", items: [], total: 0 });
            if (get().view === "history") void loadStage();
            toast(`已清空 ${label} 观看历史`, { kind: "ok" });
          })();
        },
      });
    },

    /* 播放 */
    playVideo,
    playUrl,
    playFromClipboard,
    togglePause,

    seekBy,

    seekAbs,

    beginScrub: () => {
      scrubbing.current = true;
    },

    scrubTo: (pos) => {
      dispatch({ type: "play/pos", pos });
    },

    endScrub: (pos) => {
      scrubbing.current = false;
      void seekAbs(pos);
    },

    setVolume,
    toggleMute,

    backToList: () => {
      dispatch({ type: "play/overlay", on: false });
      if (get().ui.commentOpen) dispatch({ type: "ui", patch: { commentOpen: false } });
    },

    /** nowbar 左（缩略图 + 标题）：未在覆盖态 → 展开覆盖态；已在覆盖态 → 全屏切换（P01 #16） */
    focusPlayer: () => {
      const p = get().play;
      if (!p.vid || p.phase === "idle" || p.phase === "error") return;
      if (!p.overlay) {
        dispatch({ type: "play/overlay", on: true });
        return;
      }
      void actions.toggleFullscreen();
    },

    dismissError: () => {
      dispatch({ type: "play/clearError" });
    },

    retryError,
    replay,

    handleAction: (action) => {
      switch (action) {
        case "open_settings":
          actions.openSettings();
          break;
        case "retry":
          void retryError();
          break;
        case "back":
          dispatch({ type: "play/clearError" });
          break;
        case "login":
          actions.openSettings("account");
          break;
        case "copy_install_cmd":
        case "copy_upgrade_cmd":
        case "copy_log_path": {
          const pl = ACTION_PAYLOAD[action];
          if (pl) void copyText(pl.text, pl.toast);
          break;
        }
        default:
          break;
      }
    },

    cancelAutoplay,

    undoSkip: (from) => {
      const ev = get().skip;
      if (ev) sbDone.add(`${ev.vid}:${ev.from}:${ev.to}`);
      dispatch({ type: "skip", ev: null });
      dispatch({ type: "play/pos", pos: from });
      void api.ytSeek(from);
      toast("已恢复到跳过前的位置");
    },

    handleSpace: () => {
      const p = get().play;
      if (p.phase === "playing" || p.phase === "paused") {
        void togglePause();
        return true;
      }
      if (p.phase === "stopped" && p.vid) {
        void playVideo({ vid: p.vid, title: p.title, channel: p.channel, dur: p.durHint });
        return true;
      }
      return false;
    },

    seekByKey: (delta) => {
      const p = get().play;
      if (p.phase !== "playing" && p.phase !== "paused") return false;
      void seekBy(delta);
      return true;
    },

    /* 收藏 */
    toggleFav: async (vid) => {
      const on = get().favIds.includes(vid);
      if (on) {
        const r = await api.ytFavRemove(vid);
        if (!r.ok) {
          toast(errorToastText(r.error), { kind: "error" });
          return;
        }
        dispatch({ type: "fav/toggle", vid, on: false });
        toast("已取消收藏");
        if (get().view === "favorites") void loadStage();
      } else {
        const r = await api.ytFavAdd(vid);
        if (!r.ok) {
          toast(errorToastText(r.error), { kind: "error" });
          return;
        }
        dispatch({ type: "fav/toggle", vid, on: true });
        toast("已加入收藏", { kind: "ok" });
      }
    },

    /* 订阅源 */
    refreshAll: async () => {
      if (refreshingAll) return;
      const rail = selectRail(get());
      const stale = rail.sources.filter((s) => staleForManualRefresh(s)).map(toSource);
      if (stale.length === 0) {
        toast("所有源都在 30 分钟内刷新过");
        return;
      }
      refreshingAll = true;
      dispatch({ type: "ui", patch: { refreshing: true } });
      let newCount = 0;
      let failed = 0;
      await runPool(stale, (r) => {
        if (r.ok) {
          newCount += r.value.new_count;
          dispatch({ type: "sources", sources: [r.value.source] });
        } else {
          failed += 1;
        }
      });
      refreshingAll = false;
      dispatch({ type: "ui", patch: { refreshing: false } });
      await refreshLibraryAndStage();
      if (failed > 0) toast(`已刷新 · ${newCount} 个新视频 · ${failed} 个源刷新失败`, { kind: "error", ttl: 5000 });
      else toast(`已刷新 · ${newCount} 个新视频`, { kind: "ok" });
    },

    refreshCurrent: async () => {
      const cur = get();
      if (cur.view === "channel" || cur.view === "playlist") {
        const rail = selectRail(cur);
        const src = cur.srcId ? rail.sources.find((s) => s.id === cur.srcId) : undefined;
        if (src) {
          await actions.refreshSource(src);
          return;
        }
      }
      if (cur.view === "inbox") {
        await actions.refreshAll();
        return;
      }
      // 历史 / 收藏没有远端可刷：重载列表与计数
      await Promise.all([actions.refreshStage(), actions.refreshCounts()]);
    },

    refreshSource: async (src) => {
      const r = await api.ytRefreshSource(src.id);
      if (r.ok) {
        dispatch({ type: "sources", sources: [r.value.source] });
        await refreshLibraryAndStage();
        toast(`已刷新「${r.value.source.name}」· ${r.value.new_count} 个新视频`, { kind: "ok" });
      } else {
        dispatch({ type: "sources", sources: [{ ...toSource(src), last_error: r.error.code }] });
        toast(`刷新「${src.name}」失败：${errorToastText(r.error)}`, { kind: "error", ttl: 5000 });
      }
    },

    addSource: async (url) => {
      const r = await api.ytAddSource(url);
      if (!r.ok) return { ok: false, text: describeError(r.error) };
      dispatch({ type: "sources", sources: [r.value.source] });
      await refreshLibraryAndStage();
      if (r.value.added > 0) toast(`已添加「${r.value.source.name}」· ${r.value.added} 个视频`, { kind: "ok" });
      else toast(`「${r.value.source.name}」已经在订阅里了`);
      return { ok: true };
    },

    removeSource: async (srcId) => {
      const r = await api.ytRemoveSource(srcId);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "source/remove", id: srcId });
      if (get().srcId === srcId) {
        dispatch({ type: "view", view: "inbox", srcId: null });
      }
      await refreshLibraryAndStage();
      toast("已删除订阅源（历史与收藏保留）", { kind: "ok" });
    },

    openRemoveSource: (src) => {
      actions.askConfirm({
        title: `删除订阅源「${src.name}」？`,
        body: "该源的视频会从列表移除；历史与收藏里的记录会保留。",
        confirmLabel: "删除",
        danger: true,
        onConfirm: () => {
          void actions.removeSource(src.id);
        },
      });
    },

    openRenameSource: (src) => {
      dispatch({ type: "dialog", dialog: { kind: "rename", srcId: src.id, initial: src.name } });
    },

    // Q-F1：校验失败与 API 失败都不再 toast —— 回 { ok:false, error }，由 Dialogs 的行内 .form-err 显示
    renameSource: async (srcId, name) => {
      const clean = name.trim();
      if (!clean) return { ok: false, error: "名字不能为空" };
      if (Array.from(clean).length > 80) return { ok: false, error: "名字最长 80 个字符" };
      const r = await api.ytRenameSource(srcId, clean);
      if (!r.ok) return { ok: false, error: errorToastText(r.error) };
      dispatch({ type: "sources", sources: [r.value.source] });
      await refreshLibraryAndStage();
      toast("已重命名", { kind: "ok" });
      return { ok: true };
    },

    openMenu: (srcId, x, y) => dispatch({ type: "menu", menu: { srcId, x, y } }),
    closeMenu: () => dispatch({ type: "menu", menu: null }),

    /* 设置 */
    patchShell: async (patch) => {
      dispatch({ type: "settings/shell", patch });
      const r = await api.ytSettingsSet("shell", patch);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        void refreshSettings();
        return;
      }
      if (r.value.rejected.length > 0) toast(`部分设置被拒绝：${r.value.rejected.join(", ")}`, { kind: "error" });
      dispatch({ type: "settings/shell", patch: r.value.section as Partial<ShellSettings> });
    },

    patchTube: async (patch) => {
      dispatch({ type: "settings/tube", patch });
      const r = await api.ytSettingsSet("tube", patch);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        void refreshSettings();
        return false;
      }
      if (r.value.rejected.length > 0) toast(`部分设置被拒绝：${r.value.rejected.join(", ")}`, { kind: "error" });
      dispatch({ type: "settings/tube", patch: r.value.section as Partial<TubeSettings> });
      return true;
    },

    cycleSkin: () => {
      const cur = get().settings.shell.skin;
      const next = SKINS[(Math.max(0, SKINS.indexOf(cur)) + 1) % SKINS.length] ?? "default";
      void actions.patchShell({ skin: next });
      toast(`皮肤：${SKIN_LABEL[next]}`);
    },

    cycleTheme: () => {
      const cur = get().settings.shell.theme;
      const next = THEMES[(Math.max(0, THEMES.indexOf(cur)) + 1) % THEMES.length] ?? "system";
      void actions.patchShell({ theme: next });
      toast(`明暗：${THEME_LABEL[next]}`);
    },

    setAppIcon: async (id) => {
      if (!APP_ICONS.includes(id)) return;
      const r = await api.ytSetAppIcon(id);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      dispatch({ type: "settings/shell", patch: { app_icon: id } });
      if (r.value.applied) toast(`应用图标：${APP_ICON_LABEL[id]}`, { kind: "ok" });
      else toast("已保存图标偏好；系统未能立即应用（重启后生效）", { kind: "info", ttl: 4500 });
    },

    /* 账号 */
    logout: async () => {
      const r = await api.ytAuthLogout();
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      await refreshAuth();
      toast("已断开账号", { kind: "ok" });
    },

    importSubs: async () => {
      if (!get().auth.logged_in) {
        toast("需要先登录 YouTube 账号", { kind: "error" });
        return;
      }
      const r = await api.ytAccountImportSubs(200); // 拉全部订阅（源库上限 200），不再卡在 50 个
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error", ttl: 5000 });
        return;
      }
      await refreshLibraryAndStage();
      toast(`已导入 ${r.value.added} 个频道${r.value.skipped > 0 ? `，跳过 ${r.value.skipped} 个` : ""}`, { kind: "ok" });
    },

    afterLogin: async (name) => {
      await refreshAuth();
      toast(`已登录：${name}`, { kind: "ok" });
      // 首次登录 + 订阅库为空 → 自动导入订阅（一次）。之后订阅源落在 library.json，重开应用直接可用，不必再导入。
      if (selectRail(get()).sources.length === 0) {
        await actions.importSubs();
      }
    },

    /* 壳层 UI */
    toast,
    copyText,

    // 抽屉唯一关闭出口（契约 §4）：Esc / 点遮罩 / 关闭键全走它；DOM 复位由下面的投影 effect 统一做
    closeDrawer: (id) => {
      switch (id) {
        case "dialog":
          dispatch({ type: "dialog", dialog: null });
          break;
        case "menu":
          dispatch({ type: "menu", menu: null });
          break;
        case "palette":
          dispatch({ type: "ui", patch: { paletteOpen: false } });
          break;
        case "addSource":
          dispatch({ type: "ui", patch: { addOpen: false } });
          break;
        case "settings":
          dispatch({ type: "ui", patch: { settingsTab: null } });
          break;
        case "comment":
          dispatch({ type: "ui", patch: { commentOpen: false } });
          break;
      }
    },

    openSettings: (tab) => {
      // 开设置先关其它 shell view（含 `?` 浮层）
      dispatch({ type: "ui", patch: { ...closedShellViews(), settingsTab: tab ?? "appearance" } });
      // 设置页打开 → yt_probe 亮四灯（失败只让灯变红，不阻塞设置）
      void api.ytProbe().then((r) => {
        if (r.ok) dispatch({ type: "probe", probe: r.value });
      });
    },

    closeSettings: () => actions.closeDrawer("settings"),

    setSettingsTab: (tab) => dispatch({ type: "ui", patch: { settingsTab: tab } }),

    openPalette: () => dispatch({ type: "ui", patch: { ...closedShellViews(), paletteOpen: true } }),
    closePalette: () => actions.closeDrawer("palette"),
    togglePalette: () => {
      if (get().ui.paletteOpen) actions.closeDrawer("palette");
      else dispatch({ type: "ui", patch: { ...closedShellViews(), paletteOpen: true } });
    },

    openAddSource: () => dispatch({ type: "ui", patch: { ...closedShellViews(), addOpen: true } }),
    closeAddSource: () => actions.closeDrawer("addSource"),

    toggleCommentDrawer: (open) => {
      const p = get().play;
      if (!p.vid) return;
      const cur = get().ui.commentOpen;
      const next = open ?? !cur;
      if (next && p.phase !== "playing" && p.phase !== "paused" && p.phase !== "stopped") return;
      dispatch({ type: "ui", patch: next ? { ...closedShellViews(), commentOpen: true } : { commentOpen: false } });
    },

    openShortcuts: () => {
      const cur = get();
      if (cur.dialog || cur.menu) return; // 确认框 / 右键菜单置顶，不抢
      dispatch({ type: "ui", patch: { ...closedShellViews(), shortcutsOpen: true } });
    },
    closeShortcuts: () => dispatch({ type: "ui", patch: { shortcutsOpen: false } }),

    toggleAssistant: () => {
      const next = !get().ui.asstCollapsed;
      storeAssistant(next);
      dispatch({ type: "ui", patch: { asstCollapsed: next } });
    },

    setRailQuery: (q) => dispatch({ type: "ui", patch: { railQuery: q } }),

    focusRailSearch: () => {
      const ui = get().ui;
      // 收起态先展开，再发聚焦信号（railFocusTick+1）
      dispatch({
        type: "ui",
        patch: { railCollapsed: false, railFocusTick: ui.railFocusTick + 1 },
      });
    },

    toggleRailCollapsed: () => dispatch({ type: "ui", patch: { railCollapsed: !get().ui.railCollapsed } }),

    toggleFullscreen: async () => {
      await setFullscreen(!get().ui.fullscreen);
    },

    setFullscreen,

    escape: () => {
      const cur = get();
      // 任何 shell view（抽屉清单 + `?` 浮层）开着 → 交给 reducer 按 DRAWER_IDS 顺序逐层关；否则先退全屏
      const overlayUiOpen = DRAWER_IDS.some((id) => isDrawerOpen(cur, id)) || cur.ui.shortcutsOpen;
      if (!overlayUiOpen && cur.ui.fullscreen) {
        void setFullscreen(false);
        return;
      }
      if (!overlayUiOpen && !cur.play.overlay && cur.play.phase !== "error" && cur.ui.page !== "home") {
        actions.goBack();
        return;
      }
      dispatch({ type: "escape" });
    },

    askConfirm: (opts) => {
      dispatch({
        type: "dialog",
        dialog: {
          kind: "confirm",
          title: opts.title,
          body: opts.body,
          confirmLabel: opts.confirmLabel ?? "确定",
          danger: opts.danger,
          onConfirm: opts.onConfirm,
        },
      });
    },

    closeDialog: () => dispatch({ type: "dialog", dialog: null }),
  };

  return { actions, handlers };
}

/* ══════════════════════════════ React 绑定 ══════════════════════════════ */

interface StoreValue {
  state: AppState;
  actions: Actions;
}

const StoreCtx = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const storeRef = useRef<Store | null>(null);
  if (storeRef.current === null) storeRef.current = createStore(dispatch, stateRef);
  const store = storeRef.current;

  // ① 订阅 7 个 yt-* 事件（唯一订阅点）＋ 启动水合
  useEffect(() => {
    const off = subscribeEvents(store.handlers);
    void store.actions.boot();
    return off;
  }, [store]);

  // ② 主题三轴 + 壳层视图态：全仓唯一写 dataset.* / body 类名的地方（组件里禁止写 dataset / classList）
  //    · data-skin / data-theme（解析后的 light|dark）/ data-theme-mode / data-layout（恒为 canonical 值）
  //    · body.settings-view：设置视图的唯一 CSS 开关（契约 §4；与基准 17-settings-ui.js:225-262 同名）
  useEffect(() => {
    const root = document.documentElement;
    const skin = state.settings.shell.skin;
    const mode = state.settings.shell.theme;
    root.dataset.skin = skin;
    root.dataset.themeMode = mode;
    root.dataset.layout = canonicalLayout(state.settings.shell.layout);
    document.body.classList.toggle("settings-view", state.ui.settingsTab !== null);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = (): void => {
      const dark = mode === "dark" || (mode === "system" && mq.matches);
      root.dataset.theme = dark ? "dark" : "light";
      root.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    if (mode !== "system") return;
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [state.settings.shell.skin, state.settings.shell.theme, state.settings.shell.layout, state.ui.settingsTab]);

  // ③ 浏览器全屏状态同步（Tauri 里由 setFullscreen 主动 dispatch）
  useEffect(() => {
    if (IS_TAURI) return;
    const onFs = (): void => dispatch({ type: "ui", patch: { fullscreen: !!document.fullscreenElement } });
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // ④ 「现在」每 30 秒推进一次：驱动「2 小时前 / 3 天前」这类相对时间文案
  useEffect(() => {
    const id = window.setInterval(() => dispatch({ type: "tick", now: nowSec() }), 30000);
    return () => window.clearInterval(id);
  }, []);

  const value = useMemo<StoreValue>(() => ({ state, actions: store.actions }), [state, store]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(StoreCtx);
  if (!v) throw new Error("useStore 必须在 <StoreProvider> 内使用");
  return v;
}

/** 只要 actions（组件不需要订阅 state 时用，避免无谓重渲染）。 */
export function useActions(): Actions {
  return useStore().actions;
}
