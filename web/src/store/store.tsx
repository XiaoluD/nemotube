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
import { IS_TAURI } from "../core/ipc";
import type {
  Action,
  AppError,
  AppIcon,
  AuthAccount,
  ListVideosArgs,
  PlayStateEvent,
  RefreshSourceResult,
  Result,
  ShellSettings,
  Source,
  TubeSettings,
  ViewMode,
} from "../core/types";
import { selectRail, staleForManualRefresh, staleForSilentRefresh, toSource, type SourceView } from "./selectors";
import {
  APP_ICON_LABEL,
  APP_ICONS,
  initialState,
  reducer,
  SKIN_LABEL,
  SKINS,
  synthVideo,
  THEME_LABEL,
  THEMES,
  type AppState,
  type AutoplayPending,
  type Msg,
  type SettingsTab,
  type StageRow,
  type ToastItem,
  type ViewKind,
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
  refreshStage(): Promise<void>;
  syncLibrary(): Promise<void>;
  refreshCounts(): Promise<void>;
  refreshAuth(): Promise<void>;
  reprobe(): Promise<void>;

  /* 导航 / 列表 */
  selectView(view: ViewKind, srcId?: string | null): void;
  setUnreadOnly(on: boolean): void;
  setViewMode(mode: ViewMode): void;
  clearHistory(): Promise<void>;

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
  backToList(): void;
  focusPlayer(): void;
  dismissError(): void;
  retryError(): Promise<void>;
  handleAction(action: Action): void;
  cancelAutoplay(): void;
  undoSkip(from: number): void;
  handleSpace(): boolean;
  seekByKey(delta: number): boolean;

  /* 收藏 */
  toggleFav(vid: string): Promise<void>;

  /* 订阅源 */
  refreshAll(): Promise<void>;
  refreshSource(src: SourceView): Promise<void>;
  addSource(url: string): Promise<{ ok: boolean; text?: string }>;
  removeSource(srcId: string): Promise<void>;
  openRemoveSource(src: SourceView): void;
  openRenameSource(src: SourceView): void;
  renameSource(srcId: string, name: string): Promise<boolean>;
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

  /* 壳层 UI */
  toast(text: string, opts?: ToastOpts): void;
  copyText(text: string, okMsg: string): Promise<void>;
  openSettings(tab?: SettingsTab): void;
  closeSettings(): void;
  setSettingsTab(tab: SettingsTab): void;
  openPalette(): void;
  closePalette(): void;
  togglePalette(): void;
  openAddSource(): void;
  closeAddSource(): void;
  toggleCommentDrawer(open?: boolean): void;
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
  let refreshingAll = false;
  let autoplayTimer: number | null = null;

  /* ────────────── 小工具 ────────────── */

  const toast = (text: string, opts: ToastOpts = {}): void => {
    const id = ++toastSeq;
    const item: ToastItem = { id, text, kind: opts.kind ?? "info" };
    if (opts.actionLabel && opts.onAction) {
      item.actionLabel = opts.actionLabel;
      item.onAction = opts.onAction;
    }
    dispatch({ type: "toast/add", toast: item });
    const ttl = opts.ttl ?? (opts.actionLabel ? 5000 : 3000);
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

  const loadStage = async (): Promise<void> => {
    const cur = get();
    const seq = ++stageSeq;
    dispatch({ type: "stage", rows: cur.stage.rows, total: cur.stage.total, loading: true });

    if (cur.view === "history") {
      const r = await api.ytHistoryList({ limit: 100 });
      if (seq !== stageSeq) return;
      if (!r.ok) {
        dispatch({ type: "stage", rows: [], total: 0, loading: false });
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      const rows: StageRow[] = r.value.items.map((it) => {
        const row: StageRow = { video: it.video ?? synthVideo(it.vid, it.dur), watched_s: it.watched_s, hist_dur: it.dur, at: it.at };
        if (!it.video) row.missing = true;
        return row;
      });
      dispatch({ type: "stage", rows, total: r.value.total, loading: false });
      dispatch({ type: "history", items: r.value.items, total: r.value.total });
      return;
    }

    if (cur.view === "favorites") {
      const r = await api.ytFavList({ limit: 200 });
      if (seq !== stageSeq) return;
      if (!r.ok) {
        dispatch({ type: "stage", rows: [], total: 0, loading: false });
        toast(errorToastText(r.error), { kind: "error" });
        return;
      }
      const rows: StageRow[] = r.value.items.map((it) => {
        const row: StageRow = { video: it.video ?? synthVideo(it.vid, 0), at: it.added_at };
        if (!it.video) row.missing = true;
        return row;
      });
      dispatch({ type: "stage", rows, total: r.value.total, loading: false });
      dispatch({ type: "favorites", items: r.value.items, total: r.value.total });
      return;
    }

    const args: ListVideosArgs =
      cur.view === "channel" || cur.view === "playlist"
        ? { view: cur.view, src: cur.srcId ?? undefined, limit: 200 }
        : { view: "inbox", filter: cur.unreadOnly ? "unread" : "all", limit: 200 };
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
    const [h, f] = await Promise.all([api.ytHistoryList({ limit: 1 }), api.ytFavList({ limit: 200 })]);
    if (seq !== countSeq) return;
    if (h.ok) dispatch({ type: "history", total: h.value.total });
    if (f.ok) dispatch({ type: "favorites", items: f.value.items, total: f.value.total, ids: f.value.items.map((i) => i.vid) });
  };

  const refreshAuth = async (): Promise<void> => {
    const r = await api.ytAuthStatus();
    if (r.ok) dispatch({ type: "auth", auth: { logged_in: r.value.logged_in, account: r.value.account } });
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

  const setVolume = (volume: number, persist: boolean): void => {
    const v = clamp(Math.round(volume), 0, 100);
    dispatch({ type: "settings/tube", patch: { volume: v } });
    if (persist) void api.ytSetVolume(v);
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

  /* ────────────── 连播（P01 §02：eof 后停在结尾 3 秒 toast → 自动播下一条） ────────────── */

  const handleEnded = (): void => {
    const cur = get();
    void refreshCounts();
    if (!cur.settings.tube.autoplay_next) return;
    const rows = cur.stage.rows;
    const idx = rows.findIndex((r) => r.video.vid === cur.play.vid);
    if (idx < 0) return; // 不在当前列表里（搜索/粘贴起播）：不续播
    const nextRow = rows.slice(idx + 1).find((r) => !r.missing);
    if (!nextRow) return; // 已是最后一行：不续播，回 stopped
    const v = nextRow.video;
    const deadline = Date.now() + 3000;
    const pending: AutoplayPending = { vid: v.vid, title: v.title, channel: v.channel, dur: v.dur, deadline };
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
    },

    "yt-time-pos": (ev) => {
      // playGuards：拖动进度条（scrubbing）期间丢弃在途的 4Hz 回写
      if (!shouldDropTimePos(scrubbing.current)) dispatch({ type: "play/timepos", ev });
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
      void refreshCounts();
      void syncLibrary();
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
      void loadStage();
      void refreshCounts();
    },

    setUnreadOnly: (on) => {
      dispatch({ type: "unreadOnly", on });
      void loadStage();
    },

    setViewMode: (mode) => {
      if (get().settings.tube.ui.view_mode === mode) return;
      void actions.patchTube({ ui: { view_mode: mode } });
    },

    clearHistory: async () => {
      actions.askConfirm({
        title: "清空全部观看历史？",
        body: "只清空本机历史记录；订阅库、收藏与「继续观看」进度不受影响。",
        confirmLabel: "清空历史",
        danger: true,
        onConfirm: () => {
          void (async () => {
            const r = await api.ytHistoryClear();
            if (!r.ok) {
              toast(errorToastText(r.error), { kind: "error" });
              return;
            }
            dispatch({ type: "history", items: [], total: 0 });
            if (get().view === "history") void loadStage();
            toast("已清空观看历史", { kind: "ok" });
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
      dispatch({ type: "skip", ev: null });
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

    renameSource: async (srcId, name) => {
      const clean = name.trim();
      if (!clean) {
        toast("名字不能为空", { kind: "error" });
        return false;
      }
      if (Array.from(clean).length > 80) {
        toast("名字最长 80 个字符", { kind: "error" });
        return false;
      }
      const r = await api.ytRenameSource(srcId, clean);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error" });
        return false;
      }
      dispatch({ type: "sources", sources: [r.value.source] });
      await refreshLibraryAndStage();
      toast("已重命名", { kind: "ok" });
      return true;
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
      const r = await api.ytAccountImportSubs(50);
      if (!r.ok) {
        toast(errorToastText(r.error), { kind: "error", ttl: 5000 });
        return;
      }
      await refreshLibraryAndStage();
      toast(`已导入 ${r.value.added} 个频道${r.value.skipped > 0 ? `，跳过 ${r.value.skipped} 个` : ""}`, { kind: "ok" });
    },

    /* 壳层 UI */
    toast,
    copyText,

    openSettings: (tab) => {
      dispatch({ type: "ui", patch: { settingsTab: tab ?? "appearance", paletteOpen: false, addOpen: false } });
      // 设置页打开 → yt_probe 亮四灯（失败只让灯变红，不阻塞设置）
      void api.ytProbe().then((r) => {
        if (r.ok) dispatch({ type: "probe", probe: r.value });
      });
    },

    closeSettings: () => dispatch({ type: "ui", patch: { settingsTab: null } }),

    setSettingsTab: (tab) => dispatch({ type: "ui", patch: { settingsTab: tab } }),

    openPalette: () => dispatch({ type: "ui", patch: { paletteOpen: true, addOpen: false } }),
    closePalette: () => dispatch({ type: "ui", patch: { paletteOpen: false } }),
    togglePalette: () => dispatch({ type: "ui", patch: { paletteOpen: !get().ui.paletteOpen } }),

    openAddSource: () => dispatch({ type: "ui", patch: { addOpen: true, paletteOpen: false } }),
    closeAddSource: () => dispatch({ type: "ui", patch: { addOpen: false } }),

    toggleCommentDrawer: (open) => {
      const p = get().play;
      if (!p.vid) return;
      const cur = get().ui.commentOpen;
      const next = open ?? !cur;
      if (next && p.phase !== "playing" && p.phase !== "paused" && p.phase !== "stopped") return;
      dispatch({ type: "ui", patch: { commentOpen: next } });
    },

    toggleFullscreen: async () => {
      await setFullscreen(!get().ui.fullscreen);
    },

    setFullscreen,

    escape: () => {
      const cur = get();
      const overlayUiOpen =
        !!cur.dialog || !!cur.menu || cur.ui.paletteOpen || cur.ui.addOpen || !!cur.ui.settingsTab || cur.ui.commentOpen;
      if (!overlayUiOpen && cur.ui.fullscreen) {
        void setFullscreen(false);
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

  // ② 皮肤 / 明暗：挂在 <html> 的 data-skin / data-theme 上（system → 跟随 prefers-color-scheme）
  useEffect(() => {
    const root = document.documentElement;
    const skin = state.settings.shell.skin;
    const mode = state.settings.shell.theme;
    root.dataset.skin = skin;
    root.dataset.themeMode = mode;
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
  }, [state.settings.shell.skin, state.settings.shell.theme]);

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
