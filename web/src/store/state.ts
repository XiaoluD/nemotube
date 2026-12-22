// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · store/state.ts —— AppState 形状、默认值、纯 reducer（不含副作用）
// 副作用（IPC 调用 / 定时器 / 剪贴板）全部在 store.tsx 的 actions 里。
// ─────────────────────────────────────────────────────────────────────────────

import { clamp, nowSec } from "../core/format";
import type {
  AccountSettings,
  AiSettings,
  AppError,
  AuthAccount,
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

export type ViewKind = "inbox" | "history" | "favorites" | "channel" | "playlist";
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
    },
    toasts: [],
    skip: null,
    autoplay: null,
    dialog: null,
    menu: null,
    nowTick: nowSec(),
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
  | { type: "escape" };

/* ══════════════ 小工具 ══════════════ */

function mergeSources(list: Source[], add: Source[]): Source[] {
  if (add.length === 0) return list;
  const map = new Map<string, Source>();
  for (const s of list) map.set(s.id, s);
  for (const s of add) map.set(s.id, s);
  return Array.from(map.values());
}

function applyPlayState(state: AppState, ev: PlayEv, ended: boolean): AppState {
  const p = state.play;

  if (ev.phase === "stopped") {
    // 旧 vid 的迟到 stopped（切行竞态）一律丢弃
    if (ev.vid !== p.vid) return state;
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
      overlay: true,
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

    case "auth":
      return { ...state, auth: msg.auth };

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
      return { ...state, play, ui: { ...state.ui, commentOpen: false } };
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

    default:
      return state;
  }
}
