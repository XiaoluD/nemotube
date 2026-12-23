// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/mock.ts —— 非 Tauri 环境（浏览器 npm run dev 预览）的内存后端
//
// 仅在 `'__TAURI_INTERNALS__' in window === false` 时由 ipc.ts 调用；Tauri 里绝不启用。
// 形状 / 命令名 / 事件载荷与 IPC.md v1.8 完全一致：81 条命令 + 7 个 yt-* 事件。
// 状态只存在内存里（刷新页面即重置），便于稳定验收。
// 演示钩子：URL 带 `&fail=bot|unavailable|network|noframe|proxy|unknown` 可触发对应错误码；
//           vid 以 `nocmt` 开头时评论返回 NETWORK；搜索词含 `slow` 时 4.2s 才回（验证 3s「搜索中…」）。
// ─────────────────────────────────────────────────────────────────────────────

import { clamp, fmtCount, hash32, nowSec, sleep } from "./format";
import type {
  AccountBrief,
  AuthStatus,
  BiliFeedResult,
  BiliFavFoldersResult,
  BiliFollowingsResult,
  BiliHistoryItem,
  BiliHistoryResult,
  BiliPageResult,
  BiliQrPollResult,
  BiliQrResult,
  BiliRankingResult,
  BiliVideoPageResult,
  BiliWatchLaterResult,
  CaptionsResult,
  ChannelPageResult,
  Comment,
  CommentSort,
  CommentsListResult,
  CommentsRepliesResult,
  DyFeedPageResult,
  DyFeedResult,
  DyFollowingResult,
  DyHotItem,
  DyHotResult,
  DyLikesResult,
  DyUserVideosResult,
  DownloadListResult,
  DownloadStartResult,
  DownloadTask,
  PlatWatchLaterClearResult,
  DyLoginPollResult,
  DyRelatedResult,
  DyWatchLaterResult,
  DyWebLoginStartResult,
  EnhanceResult,
  FeedVideo,
  EnhanceSettings,
  ErrorCode,
  FavItem,
  HistoryItem,
  HomeFeedResult,
  LibraryFeedResult,
  LibraryKind,
  MediaInfo,
  ParsedUrl,
  PlatAccount,
  PlatAuthStatus,
  PlatLoginResult,
  PlayStateEvent,
  ProbeResult,
  Result,
  SearchPageResult,
  Settings,
  SkipEvent,
  SkipSegment,
  Source,
  SourceKind,
  SourceUpdatedEvent,
  SubsFeedResult,
  TimePosEvent,
  TubeSettings,
  UrlKind,
  Video,
  VideoView,
  WatchDetail,
  AuthChangedEvent,
  YtErrorEvent,
} from "./types";

/* ══════════════════════════ 事件总线（events.ts 在 mock 模式下订阅它） ══════════════════════════ */

type MockListener = (payload: unknown) => void;
const bus = new Map<string, Set<MockListener>>();

export function mockListen(name: string, cb: MockListener): () => void {
  let set = bus.get(name);
  if (!set) {
    set = new Set();
    bus.set(name, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
  };
}

export function mockEmit(name: string, payload: unknown): void {
  const set = bus.get(name);
  if (!set) return;
  for (const cb of Array.from(set)) {
    try {
      // 模拟 Tauri 事件的异步投递，避免在命令返回前同步重入 UI 状态
      queueMicrotask(() => cb(payload));
    } catch {
      /* 监听器异常不影响 mock 后端 */
    }
  }
}

/* ══════════════════════════ 初始数据 ══════════════════════════ */

const T0 = nowSec();
const HW = { width: 1920, height: 1080, vcodec: "h264", acodec: "aac" };

const B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function ulidish(len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) s += B32[Math.floor(Math.random() * B32.length)];
  return s;
}

/** 由种子稳定生成 11 位 vid。 */
function genVid(seed: string): string {
  let h = hash32(seed);
  let out = "";
  for (let i = 0; i < 11; i++) {
    out += B62[(h + i * 7) % B62.length];
    h = Math.floor(h / 61) + Math.imul(h, 31) + i * 977;
    h = h >>> 0;
  }
  return out;
}

function deepCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const DEFAULT_SETTINGS: Settings = {
  schema_version: 1,
  shell: { skin: "default", theme: "system", layout: "classic", app_icon: "pipe-n" },
  tube: {
    proxy: "",
    ytdlp_path: "",
    max_height: 1080,
    volume: 80,
    autoplay_next: true,
    auto_sub: false,
    sub_lang: "zh-Hans,zh,en",
    engine: "ytdlp",
    account: { account_id: "", name: "", avatar: "", sync_subs: false, sync_history: false },
    ui: { view_mode: "list" },
    ai: { base_url: "", model: "", api_key_ref: "keychain" },
    enhance: {
      sponsorblock: {
        enabled: true,
        privacy_hash: true,
        categories: ["sponsor", "selfpromo", "interaction", "intro", "outro", "music_offtopic"],
      },
      dearrow: { enabled: true, titles: true, thumbs: true },
    },
  },
};

let settings: Settings = deepCopy(DEFAULT_SETTINGS);

const SRC = {
  media: "src_01J9Z3K7QK8V2M4T6R8W0X2Y41",
  veri: "src_01J9Z3K7QK8V2M4T6R8W0X2Y42",
  three: "src_01J9Z3K7QK8V2M4T6R8W0X2Y43",
  ltt: "src_01J9Z3K7QK8V2M4T6R8W0X2Y44",
  xl: "src_01J9Z3K7QK8V2M4T6R8W0X2Y45",
  commute: "src_01J9Z3K7QK8V2M4T6R8W0X2Y46",
  english: "src_01J9Z3K7QK8V2M4T6R8W0X2Y47",
} as const;

function mkSource(id: string, kind: SourceKind, url: string, name: string, addedAgo: number, refreshAgo: number): Source {
  return {
    id,
    kind,
    url,
    name,
    avatar: null,
    added_at: T0 - addedAgo,
    last_refresh: T0 - refreshAgo,
    last_error: null,
  };
}

const sources: Source[] = [
  mkSource(SRC.media, "channel", "https://www.youtube.com/@MediaStorm", "影视飓风", 86000, 4000),
  mkSource(SRC.veri, "channel", "https://www.youtube.com/@veritasium", "Veritasium", 84000, 7200),
  mkSource(SRC.three, "channel", "https://www.youtube.com/@3blue1brown", "3Blue1Brown", 80000, 6000),
  mkSource(SRC.ltt, "channel", "https://www.youtube.com/@LinusTechTips", "Linus Tech Tips", 76000, 9000),
  mkSource(SRC.xl, "channel", "https://www.youtube.com/@xltalk", "小Lin说", 70000, 3000),
  mkSource(SRC.commute, "playlist", "https://www.youtube.com/playlist?list=PLnemoCommute01", "通勤 · 长片", 60000, 13000),
  mkSource(SRC.english, "playlist", "https://www.youtube.com/playlist?list=PLnemoEnglish02", "英文精听", 54000, 2000),
];

function mkVideo(
  srcId: string,
  id: string,
  title: string,
  channel: string,
  dur: number,
  pubAgo: number,
  view_count: number | null,
  extra: Partial<Video> = {},
): Video {
  return {
    vid: id,
    src: srcId,
    title,
    channel,
    dur,
    pub: T0 - pubAgo,
    thumb: `thumbs/${id}.jpg`,
    live: false,
    index: 0,
    view_count,
    unread: true,
    gone: false,
    ...extra,
  };
}

const INITIAL_VIDEOS: Video[] = [
  // 影视飓风（3 未读）
  mkVideo(SRC.media, "mSrvRm9zQ1a", "我拆了一台 1998 年的服务器机房", "影视飓风", 1122, 7200, 124000),
  mkVideo(SRC.media, "mSrvDrone8k", "8K 无人机航拍：从拍到剪的 72 小时", "影视飓风", 1325, 86400, 88000),
  mkVideo(SRC.media, "mSrvRb2kPi0", "我用一块树莓派做出了家里的全屋音乐", "影视飓风", 588, 3 * 86400, 92000),
  mkVideo(SRC.media, "mSrvLensRev", "一支镜头卖 30 万，它到底贵在哪", "影视飓风", 845, 5 * 86400, 156000, { unread: false }),
  // Veritasium（2 未读）
  mkVideo(SRC.veri, "dQw4w9WgXcQ", "为什么光纤能装下整个互联网", "Veritasium", 756, 5 * 3600, 81000),
  mkVideo(SRC.veri, "veritMaths1", "数学的裂缝：为什么公理也会出错", "Veritasium", 1330, 86400 + 7200, 142000),
  // 3Blue1Brown（1 未读）
  mkVideo(SRC.three, "3b1bFourier", "一个动画讲清傅里叶变换到底在做什么", "3Blue1Brown", 756, 26 * 3600, 213000),
  // Linus Tech Tips（4 未读）
  mkVideo(SRC.ltt, "ltt12screen", "我给整间屋子装了 12 块屏幕，然后后悔了", "Linus Tech Tips", 1865, 86400 + 3600, 67000),
  mkVideo(SRC.ltt, "lttRpiClust", "我用 8 台树莓派组了一个集群", "Linus Tech Tips", 1160, 2 * 86400, 54000),
  mkVideo(SRC.ltt, "lttWorstBuy", "我买过最亏的 5 件数码产品", "Linus Tech Tips", 934, 3 * 86400, 112000),
  mkVideo(SRC.ltt, "lttRackCab1", "机柜整理：从一团乱麻到强迫症", "Linus Tech Tips", 1420, 4 * 86400, 49000),
  // 小Lin说（2 未读 + 1 条 gone）
  mkVideo(SRC.xl, "xlRateCuts1", "央行降息之后，钱到底流去了哪里", "小Lin说", 922, 2 * 86400, 189000),
  mkVideo(SRC.xl, "xlInflate01", "通胀到底是怎么被统计出来的", "小Lin说", 1040, 4 * 86400, 73000),
  mkVideo(SRC.xl, "xlGoneDemo0", "被下架的老视频（gone 演示）", "小Lin说", 610, 9 * 86400, 12000, { unread: false, gone: true }),
  // 播放列表：通勤 · 长片（不计未读，index 排序）
  mkVideo(SRC.commute, "plCommute01", "通勤精听 01 · 从零理解 TCP 握手", "通勤 · 长片", 1500, 6 * 86400, 23000, { unread: false, index: 0 }),
  mkVideo(SRC.commute, "plCommute02", "通勤精听 02 · 操作系统是怎么调度进程的", "通勤 · 长片", 1620, 6 * 86400, null, { unread: false, index: 1 }),
  mkVideo(SRC.commute, "plCommute03", "通勤精听 03 · 内存分页与虚拟地址", "通勤 · 长片", 1440, 6 * 86400, 18000, { unread: false, index: 2 }),
  mkVideo(SRC.commute, "plCommute04", "通勤精听 04 · 为什么需要数据库索引", "通勤 · 长片", 1380, 6 * 86400, null, { unread: false, index: 3 }),
  mkVideo(SRC.commute, "plCommute05", "通勤精听 05 · 编译器的三趟扫描", "通勤 · 长片", 1550, 6 * 86400, 31000, { unread: false, index: 4 }),
  mkVideo(SRC.commute, "plCommute06", "通勤精听 06 · 分布式共识的直觉", "通勤 · 长片", 1710, 6 * 86400, 27000, { unread: false, index: 5 }),
  // 播放列表：英文精听
  mkVideo(SRC.english, "plEnglish01", "TED Daily · How to speak so people want to listen", "英文精听", 1260, 8 * 86400, 41000, { unread: false, index: 0 }),
  mkVideo(SRC.english, "plEnglish02", "6 Minute English · The future of work", "英文精听", 380, 8 * 86400, null, { unread: false, index: 1 }),
  mkVideo(SRC.english, "plEnglish03", "BBC Learning · Why do we dream?", "英文精听", 410, 8 * 86400, 15000, { unread: false, index: 2 }),
  mkVideo(SRC.english, "plEnglish04", "TED Daily · The power of vulnerability", "英文精听", 1230, 8 * 86400, 52000, { unread: false, index: 3 }),
  mkVideo(SRC.english, "plEnglish05", "6 Minute English · Sleep and memory", "英文精听", 395, 8 * 86400, null, { unread: false, index: 4 }),
];

const videos = new Map<string, Video>(INITIAL_VIDEOS.map((v) => [v.vid, v]));
/** 搜索结果（不落盘，会话内）：yt_play({vid}) 时用来回填标题 */
const searchCache = new Map<string, Video>();

interface RawHistory { vid: string; watched_s: number; dur: number; at: number }
let history: RawHistory[] = [
  { vid: "dQw4w9WgXcQ", watched_s: 418, dur: 1122, at: T0 - 600 },
  { vid: "mSrvRm9zQ1a", watched_s: 350, dur: 1122, at: T0 - 7200 },
  { vid: "xlRateCuts1", watched_s: 640, dur: 922, at: T0 - 90000 },
  { vid: "xlGoneDemo0", watched_s: 300, dur: 610, at: T0 - 400000 },
  { vid: "histOrphan1", watched_s: 95, dur: 0, at: T0 - 200000 },
];

let favorites: { vid: string; added_at: number }[] = [
  { vid: "dQw4w9WgXcQ", added_at: T0 - 3600 },
  { vid: "mSrvRm9zQ1a", added_at: T0 - 900 },
  { vid: "3b1bFourier", added_at: T0 - 7200 },
  { vid: "xlGoneDemo0", added_at: T0 - 300000 },
  { vid: "favOrphan01", added_at: T0 - 500000 },
];

/* ══════════════════════════ 入参小工具 ══════════════════════════ */

type Args = Record<string, unknown>;
const str = (a: Args, k: string): string => (typeof a[k] === "string" ? (a[k] as string) : "");
const num = (a: Args, k: string, d: number): number => (typeof a[k] === "number" && Number.isFinite(a[k]) ? (a[k] as number) : d);
const bool = (a: Args, k: string, d: boolean): boolean => (typeof a[k] === "boolean" ? (a[k] as boolean) : d);

function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}
function fail(code: ErrorCode, detail?: string): Result<never> {
  return { ok: false, error: detail ? { code, detail } : { code } };
}

/* ══════════════════════════ URL 解析（照 IPC.md §1 白名单 5 域） ══════════════════════════ */

const WHITELIST = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "music.youtube.com"]);
const VID_RE = /^[A-Za-z0-9_-]{11}$/;

function parseUrl(raw: string): ParsedUrl {
  const unknown: ParsedUrl = { kind: "unknown", id: null, url: null };
  const text = raw.trim();
  if (!text) return unknown;
  const m = /^(?:https?:\/\/)?([^/\s?#]+)([^\s]*)$/i.exec(text);
  if (!m) return unknown;
  const host = (m[1] ?? "").toLowerCase();
  if (!WHITELIST.has(host)) return unknown;
  let u: URL;
  try {
    u = new URL(`https://${host}${m[2] ?? "/"}`);
  } catch {
    return unknown;
  }
  const segs = u.pathname.split("/").filter(Boolean);
  let kind: UrlKind = "unknown";
  let id: string | null = null;
  const seg0 = segs[0] ?? "";
  const seg1 = segs[1] ?? "";
  if (host === "youtu.be") {
    if (VID_RE.test(seg0)) {
      kind = "video";
      id = seg0;
    }
  } else if (seg0 === "watch") {
    const v = u.searchParams.get("v");
    const list = u.searchParams.get("list");
    if (v && VID_RE.test(v)) {
      kind = "video";
      id = v;
    } else if (list) {
      kind = "playlist";
      id = list;
    }
  } else if (seg0 === "shorts" && VID_RE.test(seg1)) {
    kind = "shorts";
    id = seg1;
  } else if (seg0 === "live" && VID_RE.test(seg1)) {
    kind = "live";
    id = seg1;
  } else if (seg0 === "playlist") {
    const list = u.searchParams.get("list");
    if (list) {
      kind = "playlist";
      id = list;
    }
  } else if (seg0.startsWith("@")) {
    kind = "channel";
    id = seg0;
  } else if ((seg0 === "channel" || seg0 === "c" || seg0 === "user") && seg1) {
    kind = "channel";
    id = seg1;
  }
  if (kind === "unknown" || !id) return unknown;
  let url: string;
  if (kind === "video") url = `https://www.youtube.com/watch?v=${id}`;
  else if (kind === "shorts") url = `https://www.youtube.com/shorts/${id}`;
  else if (kind === "live") url = `https://www.youtube.com/live/${id}`;
  else url = u.toString();
  return { kind, id, url };
}

/* ══════════════════════════ 订阅源辅助 ══════════════════════════ */

const KNOWN_HANDLES: Record<string, string> = {
  "@mediastorm": "影视飓风",
  "@veritasium": "Veritasium",
  "@3blue1brown": "3Blue1Brown",
  "@linustechtips": "Linus Tech Tips",
  "@xltalk": "小Lin说",
  "@kurzgesagt": "Kurzgesagt – In a Nutshell",
  "@fireship": "Fireship",
  "@tomscott": "Tom Scott",
  "@veritasiumcn": "Veritasium 中文",
};


function classifySourceInput(input: string): { kind: SourceKind; url: string; name: string } | null {
  const t = input.trim();
  if (!t) return null;
  const handle = /@([A-Za-z0-9._-]{2,30})/.exec(t)?.[0];
  if (handle) {
    const key = handle.toLowerCase();
    return { kind: "channel", url: `https://www.youtube.com/${key}`, name: KNOWN_HANDLES[key] ?? handle.replace(/^@/, "") };
  }
  const chan = /channel\/(UC[A-Za-z0-9_-]{10,})/.exec(t);
  if (chan?.[1]) return { kind: "channel", url: `https://www.youtube.com/channel/${chan[1]}`, name: `频道 ${chan[1].slice(0, 10)}…` };
  const p = parseUrl(t);
  if (p.kind === "playlist" && p.url && p.id) return { kind: "playlist", url: p.url, name: `播放列表 ${p.id.slice(0, 12)}` };
  if (p.kind === "channel" && p.url) return { kind: "channel", url: p.url, name: p.id ?? "频道" };
  return null; // 单条 watch?v= / shorts / live 不入库（走 yt_play）
}

let refreshSeq = 0;

function materializeVideosFor(src: Source, count: number): number {
  const isPl = src.kind === "playlist";
  const baseIndex = Array.from(videos.values()).filter((v) => v.src === src.id).length;
  let added = 0;
  for (let i = 0; i < count; i++) {
    const id = genVid(`${src.id}:${refreshSeq}:${i}:${added}`);
    if (videos.has(id)) continue;
    const h = hash32(id);
    videos.set(id, {
      vid: id,
      src: src.id,
      title: isPl ? `${src.name} · 第 ${baseIndex + i + 1} 集` : `${src.name} 的最新视频 #${baseIndex + i + 1}`,
      channel: src.name,
      dur: 480 + (h % 900),
      pub: nowSec() - (i * 5400 + 1800),
      thumb: `thumbs/${id}.jpg`,
      live: false,
      index: isPl ? baseIndex + i : 0,
      view_count: isPl ? null : 12000 + (h % 90000),
      unread: !isPl,
      gone: false,
    });
    added++;
  }
  return added;
}

function addSourceInternal(input: string): { ok: true; source: Source; added: number } | { ok: false; result: Result<never> } {
  const cls = classifySourceInput(input);
  if (!cls) return { ok: false, result: fail("URL_INVALID", "mock: 只支持 @handle / channel / playlist 链接") };
  const existing = sources.find((s) => s.url.toLowerCase() === cls.url.toLowerCase());
  if (existing) return { ok: true, source: existing, added: 0 };
  if (sources.length >= 200) return { ok: false, result: fail("YTDLP_FAIL_UNKNOWN", "limit: sources<=200") };
  refreshSeq++;
  const source: Source = {
    id: `src_${ulidish(26)}`,
    kind: cls.kind,
    url: cls.url,
    name: cls.name,
    avatar: null,
    added_at: nowSec(),
    last_refresh: nowSec(),
    last_error: null,
  };
  sources.push(source);
  const added = materializeVideosFor(source, 4);
  return { ok: true, source, added };
}

function clampListArgs(a: Args): { offset: number; limit: number } {
  return {
    offset: Math.max(0, Math.floor(num(a, "offset", 0))),
    limit: clamp(Math.floor(num(a, "limit", 50)), 1, 200),
  };
}

/* ══════════════════════════ 探活 ══════════════════════════ */

function ytdlpOk(): boolean {
  return !settings.tube.ytdlp_path.includes("missing");
}
function proxyReachable(): boolean {
  const p = settings.tube.proxy;
  if (!p) return true;
  return /^https?:\/\//.test(p) && !p.includes("unreachable");
}
function probeNow(): ProbeResult {
  const p = settings.tube.proxy;
  return {
    ytdlp: {
      ok: ytdlpOk(),
      path: settings.tube.ytdlp_path || "/opt/homebrew/bin/yt-dlp",
      version: ytdlpOk() ? "2026.08.19" : "",
    },
    mpv: { ok: true },
    kernel: { version: "1.0.0", contract: "r2" },
    proxy: { ok: proxyReachable(), ms: p && proxyReachable() ? 12 : 0 },
  };
}

/* ══════════════════════════ 历史 / 收藏 ══════════════════════════ */

function historyUpsert(vid: string, watchedS: number, dur?: number): void {
  const v = lookupVideo(vid);
  const d = dur ?? v?.dur ?? 0;
  const ws = d > 0 ? clamp(Math.floor(watchedS), 0, d) : Math.max(0, Math.floor(watchedS));
  history = history.filter((h) => h.vid !== vid);
  history.unshift({ vid, watched_s: ws, dur: d, at: nowSec() });
  if (history.length > 1000) history.length = 1000;
}

function favListResult(offset: number, limit: number): { total: number; items: FavItem[] } {
  const sorted = [...favorites].sort((x, y) => y.added_at - x.added_at);
  const items: FavItem[] = sorted.slice(offset, offset + limit).map((f) => {
    const v = videos.get(f.vid);
    return v ? { vid: f.vid, added_at: f.added_at, video: deepCopy(v) } : { vid: f.vid, added_at: f.added_at };
  });
  return { total: sorted.length, items };
}

function historyListResult(offset: number, limit: number): { total: number; items: HistoryItem[] } {
  const sorted = [...history].sort((x, y) => y.at - x.at);
  const items: HistoryItem[] = sorted.slice(offset, offset + limit).map((h) => {
    const v = videos.get(h.vid);
    return v
      ? { vid: h.vid, watched_s: h.watched_s, dur: h.dur, at: h.at, video: deepCopy(v) }
      : { vid: h.vid, watched_s: h.watched_s, dur: h.dur, at: h.at };
  });
  return { total: sorted.length, items };
}

/* ══════════════════════════ 播放模拟（状态机由 yt-play-state / yt-time-pos / yt-error 推进） ══════════════════════════ */

interface Playback {
  vid: string;
  title: string;
  channel: string;
  dur: number;
  pos: number;
  paused: boolean;
  done: boolean;
  skipped: boolean;
  startedAt: number;
  lastHistWrite: number;
  timer: number | null;
  resolveTimer: number | null;
}

let pb: Playback | null = null;

function mediaOf(dur: number): MediaInfo {
  return { duration: dur, ...HW };
}

function sponsorSeg(dur: number): SkipSegment | null {
  if (dur <= 60) return null;
  return { category: "sponsor", s: 18, e: 30, uuid: "mock-sponsor", action: "skip" };
}

function lookupVideo(vid: string): Video | undefined {
  return videos.get(vid) ?? searchCache.get(vid);
}

function clearPlaybackTimers(p: Playback): void {
  if (p.timer != null) window.clearInterval(p.timer);
  if (p.resolveTimer != null) window.clearTimeout(p.resolveTimer);
  p.timer = null;
  p.resolveTimer = null;
}

function failCodeFromUrl(url: string): ErrorCode | undefined {
  const m = /[?&]fail=([a-z_]+)/i.exec(url);
  if (!m) return undefined;
  const map: Record<string, ErrorCode> = {
    bot: "YTDLP_FAIL_BOT",
    unavailable: "YTDLP_FAIL_UNAVAILABLE",
    network: "NETWORK",
    noframe: "MPV_NO_FIRST_FRAME",
    proxy: "PROXY_UNREACHABLE",
    unknown: "YTDLP_FAIL_UNKNOWN",
    missing: "YTDLP_MISSING",
    mpv: "MPV_UNAVAILABLE",
  };
  return map[(m[1] ?? "").toLowerCase()];
}

function pbTick(): void {
  const cur = pb;
  if (!cur || cur.paused || cur.done) return;
  cur.pos = Math.min(cur.dur, cur.pos + 0.25);
  const seg = sponsorSeg(cur.dur);
  if (seg && !cur.skipped && cur.pos >= seg.s && cur.pos < seg.e) {
    cur.skipped = true;
    const from = seg.s;
    cur.pos = seg.e;
    mockEmit("yt-skip", { vid: cur.vid, category: seg.category, from, to: seg.e } satisfies SkipEvent);
  }
  mockEmit("yt-time-pos", { vid: cur.vid, pos: cur.pos, duration: cur.dur } satisfies TimePosEvent);
  if (cur.pos - cur.lastHistWrite >= 5) {
    cur.lastHistWrite = cur.pos;
    historyUpsert(cur.vid, cur.pos, cur.dur);
  }
  if (cur.pos >= cur.dur) finishPlayback(cur);
}

function finishPlayback(cur: Playback): void {
  clearPlaybackTimers(cur);
  cur.done = true;
  cur.pos = cur.dur;
  historyUpsert(cur.vid, cur.dur, cur.dur);
  mockEmit("yt-play-state", {
    phase: "stopped",
    vid: cur.vid,
    title: cur.title,
    pos: cur.dur,
    media: mediaOf(cur.dur),
  } satisfies PlayStateEvent);
}

function beginPlayback(vid: string, title: string, channel: string, dur: number, failCode?: ErrorCode): void {
  if (pb) clearPlaybackTimers(pb);
  const cur: Playback = {
    vid,
    title,
    channel,
    dur,
    pos: 0,
    paused: false,
    done: false,
    skipped: false,
    startedAt: 0,
    lastHistWrite: 0,
    timer: null,
    resolveTimer: null,
  };
  pb = cur;
  mockEmit("yt-play-state", { phase: "resolving", vid, title } satisfies PlayStateEvent);
  cur.resolveTimer = window.setTimeout(() => {
    cur.resolveTimer = null;
    if (pb !== cur) return;
    if (failCode) {
      mockEmit("yt-error", { code: failCode, detail: `mock: ${failCode} (fail=${failCode})` } satisfies YtErrorEvent);
      return;
    }
    cur.startedAt = Date.now();
    cur.lastHistWrite = 0;
    historyUpsert(vid, 0, dur);
    mockEmit("yt-play-state", {
      phase: "playing",
      vid,
      title,
      first_frame_ms: 760,
      pos: 0,
      media: mediaOf(dur),
    } satisfies PlayStateEvent);
    cur.timer = window.setInterval(pbTick, 250);
  }, 450);
}

/* ══════════════════════════ 账号 ══════════════════════════ */

let auth: AuthStatus = { logged_in: false, account: null };
let pendingLogin: { device_code: string; user_code: string; polls: number } | null = null;

/* ══════════════════════════ 评论（只读） ══════════════════════════ */

const C_AUTHORS = [
  "林深见鹿",
  "Mika Tan",
  "老张修电脑",
  "Aria",
  "物理课代表",
  "Kai",
  "小满",
  "Devon R.",
  "夜航船",
  "芝士就是力量",
  "Nora",
  "阿树",
];

const C_TEXTS = [
  "讲得太清楚了，尤其是中段那个比喻，一下就懂了。谢谢！",
  "第一次这么早，先赞后看。\n看完回来补一句：这一期信息量真的很大。",
  "有个小疑问：视频里说的那个结论在极端情况下也成立吗？",
  "已三连，顺便把上一期也补了。这个系列越做越好。",
  "背景音乐换回之前的版本会更好听一点，这期有点抢人声。",
  "10:42 那里开始是重点，建议第一次看的人从这里慢放。",
  "作为从业者说一句：视频里的数据基本准确，结论也相对克制，很难得。",
  "字幕做得真细，专有名词都加了英文对照。",
  "看完默默把收藏夹里吃灰的同类视频删了，只留这一个。",
  "第二遍来看，注意到了很多第一遍漏掉的细节。推荐 1.25 倍速再看一遍。",
  "求下一期讲一下这个方法的局限，感觉反例会很有意思。",
  "转发给同事了，他正好在找这方面的资料。",
];

const C_REPLIES = [
  "同感，那一句我也反复听了三遍。",
  "补充一下：这一点在 12:05 左右有更详细的解释。",
  "感谢三连！下期已经在剪了。",
  "我也想知道，蹲一个回复。",
  "照做了，确实比之前看的效果好。",
  "哈哈哈这条评论说出了我的心声。",
];

function makeCommentTree(vid: string, sort: CommentSort): Comment[] {
  const base = nowSec();
  const out: Comment[] = [];
  for (let i = 0; i < 24; i++) {
    const h = hash32(`${vid}:c:${i}`);
    const cid = `${vid}_c${i}`;
    const nPreview = i % 3 === 0 ? 0 : 1 + (h % 3);
    const preview: Comment[] = [];
    for (let j = 0; j < Math.min(3, nPreview); j++) {
      preview.push({
        cid: `${cid}_r${j}`,
        author: C_AUTHORS[(h + j * 5) % C_AUTHORS.length] ?? "网友",
        text: C_REPLIES[(h + j * 3) % C_REPLIES.length] ?? "",
        likes: (h + j * 37) % 900,
        pinned: false,
        hearted: j === 0 && h % 4 === 0,
        published_at: base - (i * 5000 + j * 1800 + 3600),
        replies_preview: [],
      });
    }
    let text = C_TEXTS[(h >>> 3) % C_TEXTS.length] ?? "";
    if (i === 5) text = '试试这个：<script>alert("xss")</script> 和 <b>加粗</b> —— 应该只会原样显示成文字，不会执行。\n第二行也要保留换行。';
    if (i === 9) {
      text =
        "这条评论特别长，用来测试 12 行折叠。\n" +
        Array.from({ length: 16 }, (_, k) => `第 ${k + 1} 行：这是一段很长的评论正文，用来验证超过 12 行后出现「展开」按钮，并且换行被保留。`).join("\n");
    }
    out.push({
      cid,
      author: C_AUTHORS[h % C_AUTHORS.length] ?? "网友",
      author_id: `@user_${(h % 9000) + 1000}`,
      text,
      likes: i === 0 ? 12000 + (h % 5000) : h % 3200,
      pinned: i === 0,
      hearted: i % 7 === 3,
      published_at: base - ((i + 1) * ((h % 40000) + 3600)),
      replies_preview: preview,
    });
  }
  if (sort === "new") {
    const pinned = out.filter((c) => c.pinned);
    const rest = out.filter((c) => !c.pinned).sort((x, y) => y.published_at - x.published_at);
    return [...pinned, ...rest];
  }
  return [...out].sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.likes - x.likes);
}

/* ══════════════════════════ 搜索池 ══════════════════════════ */

const SEARCH_TEMPLATES = [
  "{q}｜一次讲透，从零到一",
  "{q} 到底是怎么回事？20 分钟搞懂",
  "关于「{q}」，你需要知道的 5 件事",
  "{q} 实战：手把手带你做一遍",
  "为什么说 {q} 被严重低估了",
  "{q} · 进阶篇：那些教程里不会说的细节",
];
const SEARCH_CHANNELS = ["Veritasium", "3Blue1Brown", "影视飓风", "Fireship", "小Lin说", "Kurzgesagt"];

const SEARCH_POOL: Video[] = [
  mkVideo("search", "srchFourier", "傅里叶变换，但是用吉他讲给你听", "Anuja", 524, 12 * 86400, 370000, { unread: false }),
  mkVideo("search", "srchFourier2", "But what is a Fourier series? 从热方程到圆", "3Blue1Brown", 1160, 30 * 86400, 4120000, { unread: false }),
  mkVideo("search", "srchRpi", "树莓派 5 深度评测：真的能当主力机吗？", "Linus Tech Tips", 1420, 5 * 86400, 890000, { unread: false }),
  mkVideo("search", "srchRust", "Rust 所有权模型：用动画讲清楚借用检查", "Fireship", 610, 8 * 86400, 640000, { unread: false }),
  mkVideo("search", "srchPhys", "量子纠缠到底超没超光速？", "Veritasium", 940, 14 * 86400, 2310000, { unread: false }),
  mkVideo("search", "srchEcon", "利率、汇率、通胀：一次讲清三者关系", "小Lin说", 880, 20 * 86400, 1530000, { unread: false }),
  mkVideo("search", "srchEng", "How to speak so people want to listen", "TED", 1260, 44 * 86400, 5200000, { unread: false }),
  mkVideo("search", "srchLinux", "Linux 内核是怎么调度进程的", "Tom Scott", 720, 16 * 86400, 410000, { unread: false }),
];

/* ══════════════════════════ 多平台 mock（B 站 / 抖音 · IPC v1.7 · 纯内存合成） ══════════════════════════ */

/** 可播 vid：YouTube 11 位 / B 站 `bili:BV` + 10 位 / 抖音 `dy:` + 10–22 位数字。 */
function validVid(vid: string): boolean {
  return VID_RE.test(vid) || /^bili:BV[0-9A-Za-z]{10}$/.test(vid) || /^dy:\d{10,22}$/.test(vid);
}

function genB62(seed: string, len: number): string {
  let h = hash32(seed);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += B62[h % B62.length];
    h = Math.floor(h / 61) + Math.imul(h, 31) + i * 977;
    h = h >>> 0;
  }
  return out;
}

/** 12 位 BV 号（BV + 10 位 B62；仅 mock 预览用，不承诺真实可达）。 */
function genBvid(seed: string): string {
  return `BV${genB62(`bv:${seed}`, 10)}`;
}

interface ExtMeta {
  vid: string;
  source: "bili" | "douyin";
  title: string;
  channel: string;
  dur: number;
  views_text: string;
  published_text: string;
  desc: string;
  likes: number;
  tags: string[];
  web_url: string;
}

const BILI_TITLES = [
  "【4K】用 Python 写一个迷你操作系统，从引导扇区开始",
  "为什么飞机能飞起来？30 分钟讲透伯努利原理",
  "我花了 200 小时做的独立游戏，终于上线了",
  "从零搭建家庭 NAS：硬件选型、系统安装到远程访问",
  "十分钟看懂 Rust 生命周期（动画讲解）",
  "挑战用 100 元在菜市场做一桌年夜饭",
  "武汉长江大桥延时摄影 · 跟着 BGM 卡点",
  "拆解一台 1998 年的 ThinkPad，居然还能开机",
  "考研数学复习时间表：从 60 分到 130+ 的真实记录",
  "全网最细的 Git 原理图解：从对象模型到 rebase",
];
const BILI_AUTHORS = ["理工科阿哲", "熊猫测评", "像素工坊", "深夜食堂", "历史匣子", "科技老张", "山野记录员", "小鹿同学"];
const DY_TITLES = [
  "一口气看完国产大飞机 C919 的十年",
  "这道家常豆腐的做法，我能吃三碗饭",
  "在武汉街头随机请 10 个人吃热干面",
  "修一台进水的相机，过程比想象中刺激",
  "凌晨四点的菜市场，原来这么热闹",
  "用 1000 块旧木板改造了一个书房",
  "流浪猫第一次主动跳上我的膝盖",
  "把老家的院子收拾出来，种满月季",
  "揭秘高铁司机一天的工作",
  "照着教程做的第一次拉花咖啡",
];
const DY_AUTHORS = ["阿哲的日常", "食味记", "江城观察", "修物志", "凌晨四点", "旧木工坊", "猫猫收容所", "小院日记"];
const DY_HOT_WORDS = [
  "全国多地迎来今冬首场大范围降雪",
  "神舟飞船发射任务圆满成功",
  "央行发布最新金融数据",
  "年轻人开始流行反向旅游",
  "年度最受欢迎的家常菜",
  "新款旗舰手机发布会定档",
  "考研倒计时十天冲刺指南",
  "南方小土豆闯关东",
  "经典老歌现场大合唱",
  "冬季用电安全提醒",
  "地铁上新线路开通试运营",
  "国产动画电影票房破纪录",
  "流感高发期如何科学防护",
  "年度十大网络热词公布",
  "城市马拉松报名开启",
  "菜市场里的隐藏美食",
  "博物馆奇妙夜夜场开放",
  "跨年晚会节目单曝光",
  "新能源车冬季续航实测",
  "大学宿舍改造大赛",
];

const EXT_META = new Map<string, ExtMeta>();

function biliFromBvid(bvid: string): ExtMeta {
  const vid = `bili:${bvid}`;
  const hit = EXT_META.get(vid);
  if (hit) return hit;
  const h = hash32(vid);
  const day = 1 + (h % 40);
  const d = new Date(Date.now() - day * 86400000);
  const meta: ExtMeta = {
    vid,
    source: "bili",
    title: BILI_TITLES[h % BILI_TITLES.length] ?? "B 站视频",
    channel: BILI_AUTHORS[(h >>> 4) % BILI_AUTHORS.length] ?? "UP 主",
    dur: 90 + (h % 1500),
    views_text: `${fmtCount((h % 900000) + 12000)} 播放`,
    published_text: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    desc: "（mock）B 站视频简介占位：匿名公开接口返回的 desc。这里是演示数据，不会触网。",
    likes: 600 + (h % 80000),
    tags: ["知识", "科普", "日常", "科技"].slice(0, 2 + (h % 3)),
    web_url: `https://www.bilibili.com/video/${bvid}`,
  };
  EXT_META.set(vid, meta);
  return meta;
}

function dyFromId(id: string): ExtMeta {
  const vid = `dy:${id}`;
  const hit = EXT_META.get(vid);
  if (hit) return hit;
  const h = hash32(vid);
  const day = 1 + (h % 20);
  const d = new Date(Date.now() - day * 86400000);
  const meta: ExtMeta = {
    vid,
    source: "douyin",
    title: DY_TITLES[h % DY_TITLES.length] ?? "抖音视频",
    channel: DY_AUTHORS[(h >>> 4) % DY_AUTHORS.length] ?? "抖音创作者",
    dur: 15 + (h % 180),
    views_text: `${fmtCount(3000 + (h % 400000))} 赞`,
    published_text: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    desc: "（mock）抖音视频文案占位 #日常 #记录生活",
    likes: 3000 + (h % 400000),
    tags: [],
    web_url: `https://www.douyin.com/video/${id}`,
  };
  EXT_META.set(vid, meta);
  return meta;
}

function extOf(vid: string): ExtMeta | null {
  if (vid.startsWith("bili:BV") && vid.length === 17) return biliFromBvid(vid.slice(5));
  if (vid.startsWith("dy:")) return dyFromId(vid.slice(3));
  return null;
}

function genDyId(seed: string): string {
  // 注意：必须让 h 每轮递推（只用 hash32(seed) 固定值取模会让不同 seed 撞到同一条 id）
  let h = hash32(seed);
  let digits = "";
  for (let i = 0; i < 17; i++) {
    digits += String(h % 10);
    h = Math.floor(h / 7) + Math.imul(h, 131) + i * 977 + 17;
    h = h >>> 0;
  }
  return `73${digits}`;
}

function extFeed(m: ExtMeta): FeedVideo {
  return {
    vid: m.vid,
    title: m.title,
    channel: m.channel,
    channel_id: "",
    dur: m.dur,
    live: false,
    views_text: m.views_text,
    published_text: m.published_text,
    badge: "",
    progress: 0,
    thumb: "",
  };
}

function biliItem(seed: string): FeedVideo {
  return extFeed(biliFromBvid(genBvid(seed)));
}

function dyItem(seed: string): FeedVideo {
  return extFeed(dyFromId(genDyId(seed)));
}

function biliFeedMock(freshIdx: number): BiliFeedResult {
  const n = freshIdx > 0 ? freshIdx : 1;
  return { items: Array.from({ length: 20 }, (_, i) => biliItem(`feed:${n}:${i}`)), next_fresh_idx: n + 1 };
}

function biliPopularMock(page: number): BiliPageResult {
  const p = page > 0 ? page : 1;
  return {
    items: Array.from({ length: 20 }, (_, i) => biliItem(`popular:${p}:${i}`)),
    has_more: p < 5,
    page: p,
  };
}

function biliRankingMock(rid: number): BiliRankingResult {
  return { items: Array.from({ length: 30 }, (_, i) => biliItem(`ranking:${rid}:${i}`)) };
}

function biliSearchMock(keyword: string, page: number, order: string): BiliPageResult {
  const p = page > 0 ? page : 1;
  const base = hash32(`${keyword}:${order}`);
  const items = Array.from({ length: 20 }, (_, i) => {
    const it = biliItem(`search:${base}:${p}:${i}`);
    return { ...it, title: `${keyword}｜${it.title}` };
  });
  return { items, has_more: p < 3, page: p };
}

function dyFeedMock(refreshIdx: number): DyFeedResult {
  const n = refreshIdx > 0 ? refreshIdx : 1;
  return { items: Array.from({ length: 10 }, (_, i) => dyItem(`feed:${n}:${i}`)), next_refresh_index: n + 1 };
}

function dyRelatedMock(awemeId: string): DyRelatedResult {
  const raw = awemeId.startsWith("dy:") ? awemeId.slice(3) : awemeId;
  const base = hash32(raw);
  return {
    items: Array.from({ length: 10 }, (_, i) => dyItem(`related:${base}:${i}`)).filter((x) => x.vid !== `dy:${raw}`),
  };
}

function dyHotMock(): DyHotResult {
  const items: DyHotItem[] = DY_HOT_WORDS.map((word, i) => {
    const rank = i + 1;
    const h = hash32(`hot:${rank}:${word}`);
    const hot = rank === 1 ? 0 : 200000 + (h % 12000000);
    return {
      rank,
      word,
      hot_value: hot,
      hot_text: hot > 0 ? fmtCount(hot) : "",
      label: rank === 1 ? 0 : [3, 4, 1, 0][i % 4] ?? 0,
      view_count: 100000 + (h % 9000000),
      sentence_id: String(2800000 + i),
    };
  });
  return { items };
}

/* ══════════════════════════ 平台账号 mock（B 站 / 抖音 · v1.8 · P4） ══════════════════════════ */

const MOCK_BILI_ACC: PlatAccount = {
  id: "3546612345678901",
  name: "小丑鱼不吃鱼",
  face: "",
  level: 5,
  vip_label: "年度大会员",
  vip_status: 1,
  vip_type: 2,
};
const MOCK_DY_ACC: PlatAccount = {
  id: "MS4wLjABAAAAmock0secuid0000000000000000",
  name: "江城的阿哲",
  face: "",
  sign: "记录生活里的小确幸",
  handle: "azhe_daily",
  fans: 12680,
  following: 213,
  works: 87,
};
let biliAcc: PlatAccount | null = null;
let dyAcc: PlatAccount | null = null;
/** v1.9 mock：稍后看清空标记（置 true 后列表回空） */
let biliWlCleared = false;
let dyWlCleared = false;
/** v1.9 mock：下载任务表（start 后 1.6s 自动完成） */
const mockDownloads: DownloadTask[] = [];
let biliQr: { key: string; url: string; cells: string[]; polls: number } | null = null;
let dyWin: { polls: number } | null = null;

/** 生成一张「长得像二维码」的 25×25 占位矩阵（三个定位角 + 伪随机数据块），仅供浏览器预览。 */
function mockQrCells(seed: string): string[] {
  const n = 25;
  const grid: string[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => "0"));
  const finder = (r0: number, c0: number): void => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const edge = r === 0 || r === 6 || c === 0 || c === 6;
        const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r]![c0 + c] = edge || core ? "1" : "0";
      }
    }
  };
  finder(0, 0);
  finder(0, n - 7);
  finder(n - 7, 0);
  let h = hash32(seed);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8);
      if (inFinder) continue;
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      grid[r]![c] = (h >>> 31) & 1 ? "1" : "0";
    }
  }
  return grid.map((row) => row.join(""));
}

const BILI_FOLLOW_NAMES = [
  ...BILI_AUTHORS,
  ...BILI_AUTHORS.slice(0, 5),
  "纪录片研究所",
  "桌游小分队",
  "夜跑俱乐部",
  "阳台种菜指南",
  "复古数码收藏",
];

function biliFollowingsMock(page: number): BiliFollowingsResult {
  // 与真接口同形（v1.9）：每页 20 条、共 45 条（第 3 页 5 条）→ has_more 翻页
  const all = Array.from({ length: 45 }, (_, i) => {
    const base = BILI_FOLLOW_NAMES[i % BILI_FOLLOW_NAMES.length] ?? `UP 主 ${i + 1}`;
    const name = i >= BILI_FOLLOW_NAMES.length ? `${base} ${i + 1}` : base;
    return {
      id: String(472100000 + i * 137),
      name,
      face: "",
      sign: i % 3 === 0 ? "B 站 UP 主 · 每周更新" : "这个人很懒，什么都没写",
    };
  });
  const p = Math.max(1, Math.floor(page));
  const items = all.slice((p - 1) * 20, p * 20);
  return { items, total: all.length, has_more: p * 20 < all.length, page: p };
}

function biliFavFoldersMock(): BiliFavFoldersResult {
  return {
    items: [
      { id: "1402300111", name: "默认收藏夹", count: 12 },
      { id: "1402300222", name: "学习资料", count: 27 },
      { id: "1402300333", name: "音乐现场", count: 8 },
      { id: "1402300444", name: "装机与数码", count: 3 },
    ],
  };
}

function biliFavVideosMock(mediaId: number, page: number): BiliVideoPageResult {
  return {
    items: Array.from({ length: 20 }, (_, i) => biliItem(`fav:${mediaId}:${page}:${i}`)),
    has_more: page < 2,
    page,
  };
}

function biliWatchLaterMock(): BiliWatchLaterResult {
  if (biliWlCleared) return { items: [] };
  return {
    items: Array.from({ length: 8 }, (_, i) => {
      const it = biliItem(`bili-wl:${i}`);
      return i % 3 === 1 ? { ...it, progress: 15 + i * 7 } : it;
    }),
  };
}

function biliHistoryMock(max: number, viewAt: number): BiliHistoryResult {
  const page = max > 0 && viewAt > 0 ? 2 : 1;
  const items: BiliHistoryItem[] = Array.from({ length: 20 }, (_, i) => ({
    ...biliItem(`bili-his:${page}:${i}`),
    progress: ((i * 37) % 90) + 5,
    watched_at: nowSec() - ((page - 1) * 20 + i) * 3600,
  }));
  const hasMore = page < 2;
  return {
    items,
    has_more: hasMore,
    cursor: hasMore ? { max: 1000, view_at: nowSec() - 72000 } : { max: 0, view_at: 0 },
  };
}

function biliUserVideosMock(mid: number, page: number): BiliVideoPageResult {
  const name = BILI_FOLLOW_NAMES[Math.abs(mid) % BILI_FOLLOW_NAMES.length] ?? "UP 主";
  const items = Array.from({ length: 15 }, (_, i) => ({
    ...biliItem(`space:${mid}:${page}:${i}`),
    channel: name,
    channel_id: String(mid),
  }));
  return { items, has_more: page < 2, page };
}

function dyFollowingMock(offset: number): DyFollowingResult {
  // 与真接口同形：offset 偏移分页、每页 8 条、共 12 条 → has_more 翻页、带 total
  const all = Array.from({ length: 12 }, (_, i) => {
    const base = DY_AUTHORS[i % DY_AUTHORS.length] ?? `抖音用户 ${i + 1}`;
    const name = i >= DY_AUTHORS.length ? `${base} ${i + 1}` : base;
    return {
      id: `MS4wLjABAAAAmock${i}secuid`,
      name,
      face: "",
      sign: i % 2 === 0 ? "分享日常生活" : "记录每一天",
      handle: `dy_${(hash32(name) % 900000) + 100000}`,
      fans: 1200 + (hash32(`f:${name}`) % 80000),
    };
  });
  const off = Math.max(0, Math.floor(offset));
  const items = all.slice(off, off + 8);
  const next = off + items.length;
  return { items, has_more: next < all.length, offset: next < all.length ? next : 0, total: all.length };
}

function dyCollectionsMock(cursor: number): DyFeedPageResult {
  const page = cursor > 0 ? 2 : 1;
  return {
    items: Array.from({ length: 10 }, (_, i) => dyItem(`dycol:${page}:${i}`)),
    has_more: page < 2,
    cursor: page < 2 ? 10 : 0,
  };
}

function dyWatchLaterMock(offset: number): DyWatchLaterResult {
  if (dyWlCleared) return { items: [], has_more: false, offset: 0 };
  // 带进度：一半未看完（<95）、一半已看完（≥95 或不带 progress）
  const items = Array.from({ length: 6 }, (_, i) => {
    const it = dyItem(`dywl:${i}`);
    return i % 2 === 0 ? { ...it, progress: 100 } : { ...it, progress: 30 + i * 5 };
  });
  return { items, has_more: false, offset: offset + items.length };
}

/** 下载 mock 的标题占位（避免把会员 id 拼进标题太长） */
function insertTitle(vid: string, plat: string): string {
  const short = vid.replace(/^(bili:|dy:)/, "").slice(0, 12);
  return `${plat === "bili" ? "B站" : plat === "douyin" ? "抖音" : "YouTube"} ${short}`;
}

function dyLikesMock(cursor: number): DyLikesResult {
  const page = cursor > 0 ? 2 : 1;
  return {
    items: Array.from({ length: 10 }, (_, i) => dyItem(`dylike:${page}:${i}`)),
    has_more: page < 2,
    cursor: page < 2 ? 1781268684000 : 0,
  };
}

function dyUserVideosMock(secUid: string, cursor: number): DyUserVideosResult {
  const page = cursor > 0 ? 2 : 1;
  const name = DY_AUTHORS[Math.abs(hash32(secUid)) % DY_AUTHORS.length] ?? "抖音作者";
  return {
    items: Array.from({ length: 10 }, (_, i) => ({
      ...dyItem(`dyuser:${secUid}:${page}:${i}`),
      channel: name,
      channel_id: secUid,
    })),
    has_more: page < 2,
    cursor: page < 2 ? 1782270982000 : 0,
    sec_uid: secUid,
  };
}

function dyHistoryMock(cursor: number): DyFeedPageResult {
  const page = cursor > 0 ? 2 : 1;
  const items = Array.from({ length: 10 }, (_, i) => ({
    ...dyItem(`dyhis:${page}:${i}`),
    progress: ((i * 29) % 85) + 8,
  }));
  return { items, has_more: page < 2, cursor: page < 2 ? 20 : 0 };
}

/** 模拟 yt_resolve_link：只认分享文案 / 链接 / BV / av；失败回 null。 */
function mockResolveLink(text: string): { kind: string; id: string | null; url: string | null } | null {
  const t = text.trim();
  if (!t) return null;
  const bv = t.match(/BV[0-9A-Za-z]{10}/);
  if (bv) return { kind: "video", id: `bili:${bv[0]}`, url: `https://www.bilibili.com/video/${bv[0]}` };
  if (/b23\.tv|bili2233\.cn|bilibili\.com/i.test(t)) {
    const bvid = genBvid(`link:${t}`);
    return { kind: "video", id: `bili:${bvid}`, url: `https://www.bilibili.com/video/${bvid}` };
  }
  if (/v\.douyin\.com|douyin\.com|iesdouyin\.com/i.test(t)) {
    const id = genDyId(`link:${t}`);
    return { kind: "video", id: `dy:${id}`, url: `https://www.douyin.com/video/${id}` };
  }
  const av = t.match(/(?:^|[^A-Za-z0-9])av(\d+)/i);
  if (av) {
    const bvid = genBvid(`av:${av[1]}`);
    return { kind: "video", id: `bili:${bvid}`, url: `https://www.bilibili.com/video/${bvid}` };
  }
  return null;
}

/** 外部视频观看详情（B 站有 tags / 画质档，抖音有 stats_text / 无画质档）。 */
function extDetail(vid: string): WatchDetail {
  const m = extOf(vid);
  const h = hash32(vid);
  const isBili = m?.source === "bili";
  const relSeeds = Array.from({ length: 10 }, (_, i) =>
    isBili ? biliItem(`rel:${h}:${i}`) : dyItem(`rel:${h}:${i}`),
  ).filter((x) => x.vid !== vid);
  const base: WatchDetail = {
    vid,
    title: m?.title ?? vid,
    channel: m?.channel ?? "",
    channel_id: "",
    handle: "",
    subs_text: isBili ? "分区 · 科技" : "12.3 万粉丝",
    avatar: "",
    views_text: m?.views_text ?? "",
    published_text: m?.published_text ?? "",
    description: m?.desc ?? "",
    likes: m?.likes ?? 0,
    likes_text: m?.likes ? fmtCount(m.likes) : "",
    duration: m?.dur ?? 180,
    heights: isBili ? [360, 480, 720, 1080] : [],
    captions: [],
    related: relSeeds,
    subscribed: false,
    liked: false,
    source: isBili ? "bili" : "douyin",
    web_url: m?.web_url ?? "",
  };
  if (isBili) base.tags = m?.tags ?? ["知识", "科普"];
  else base.stats_text = `${fmtCount(800 + (h % 4000))} 评论 · ${fmtCount(500 + (h % 9000))} 收藏 · ${fmtCount(100 + (h % 2000))} 分享`;
  return base;
}

/** YouTube 观看详情（mock 预览用：把 Video 拼成 WatchDetail）。 */
function ytDetail(vid: string): WatchDetail {
  const v = lookupVideo(vid);
  const h = hash32(vid);
  const rel: FeedVideo[] = SEARCH_POOL.filter((x) => x.vid !== vid)
    .slice(0, 10)
    .map((x) => ({
      vid: x.vid,
      title: x.title,
      channel: x.channel,
      channel_id: "UCmock" + x.channel,
      dur: x.dur,
      live: false,
      views_text: `${fmtCount(x.view_count ?? 0)} 次播放`,
      published_text: "3 天前",
      badge: "",
    }));
  return {
    vid,
    title: v?.title ?? `视频 ${vid}`,
    channel: v?.channel ?? "YouTube",
    channel_id: "UCmock" + (v?.channel ?? "yt"),
    handle: "@mock",
    subs_text: "12.3 万位订阅者",
    avatar: "",
    views_text: `${fmtCount(v?.view_count ?? 12000)} 次播放`,
    published_text: "2 天前",
    description: "（mock）这是 YouTube 视频的简介占位文本，用于浏览器预览模式。",
    likes: 1200 + (h % 20000),
    likes_text: fmtCount(1200 + (h % 20000)),
    duration: v?.dur ?? 600,
    heights: [360, 720, 1080],
    captions: [{ lang: "zh-Hans", name: "中文（自动生成）" }],
    related: rel,
    subscribed: false,
    liked: false,
    source: "youtube",
    web_url: `https://www.youtube.com/watch?v=${vid}`,
  };
}

/* ══════════════════════════ 内容发现 / 账号媒体库 / 屏蔽（v1.6 域 I · J）mock 辅助 ══════════════════════════ */

const HOME_TITLES = [
  "为什么你的 WiFi 越来越慢？真相在路由器里",
  "一小时搞懂火箭发动机：从液氧煤油到猛禽",
  "我把家里的旧电脑改成了 NAS，成本 600 块",
  "深度睡眠：大脑在夜里到底在做什么",
  "街头摄影 101：如何用手机拍出胶片味",
  "从零实现一个解释器，只用 500 行代码",
  "为什么飞机不往东飞得更快？聊聊地球自转",
  "烘焙入门：为什么你的戚风总是塌",
];

let hiddenVids: string[] = [];
let hiddenChannels: { id: string; name: string }[] = [];
const mockSubs = new Map<string, boolean>();
const removedWL = new Set<string>();

/** 合成 n 条 YouTube 信息流条目（首页 / 搜索 / 订阅 / 频道 / 媒体库共用）。 */
function ytDiscoverItems(seed: string, n: number, q = ""): FeedVideo[] {
  const out: FeedVideo[] = [];
  for (let i = 0; i < n; i++) {
    const vid = genVid(`${seed}:${i}`);
    const h = hash32(`${seed}:${i}`);
    const channel = SEARCH_CHANNELS[(h >>> 3) % SEARCH_CHANNELS.length] ?? "YouTube";
    const title = q
      ? (SEARCH_TEMPLATES[i % SEARCH_TEMPLATES.length] ?? "{q}").replace("{q}", q)
      : (HOME_TITLES[i % HOME_TITLES.length] ?? "推荐视频");
    out.push({
      vid,
      title,
      channel,
      channel_id: `UCmock${channel}`,
      dur: 180 + (h % 1500),
      live: false,
      views_text: `${fmtCount(2000 + (h % 900000))} 次播放`,
      published_text: `${1 + (h % 14)} 天前`,
      badge: i % 5 === 0 ? "New" : "",
      progress: 0,
    });
  }
  return out;
}

function mockHomeFeed(cursor: string): HomeFeedResult {
  const page = cursor === "h2" ? 2 : 1;
  return { items: ytDiscoverItems(`home:${page}`, 12), cursor: page === 1 ? "h2" : "", source: "topic" };
}

function mockSubsFeed(params: string, cursor: string): SubsFeedResult {
  const page = cursor === "u2" ? 2 : 1;
  const channels =
    page === 1
      ? sources.filter((s) => s.kind === "channel").map((s) => ({ id: s.id, name: s.name, params: `ch:${s.id}` }))
      : [];
  return { items: ytDiscoverItems(`subs:${params || "all"}:${page}`, 12), cursor: page === 1 ? "u2" : "", channels };
}

function mockSearchPage(q: string, sort: string, upload: string, kind: string, cursor: string | null): SearchPageResult {
  const page = cursor === "s2" ? 2 : 1;
  const seed = `srch:${q}:${sort}:${upload}:${kind}:${page}`;
  return { items: ytDiscoverItems(seed, 12, q), cursor: page === 1 ? "s2" : null };
}

function mockChannelPage(cid: string, cursor?: string): ChannelPageResult {
  const page = cursor === "c2" ? 2 : 1;
  const h = hash32(cid);
  return {
    id: cid,
    name: `频道 ${cid.slice(0, 12)}`,
    handle: `@${cid.slice(0, 12).toLowerCase()}`,
    avatar: "",
    banner: "",
    subs_text: `${fmtCount(10000 + (h % 900000))} 位订阅者`,
    videos_text: `${18 + (h % 240)} 个视频`,
    description: "（mock）频道简介占位文本，用于浏览器预览模式。",
    items: ytDiscoverItems(`chan:${cid}:${page}`, 12),
    cursor: page === 1 ? "c2" : null,
    subscribed: mockSubs.get(cid) ?? false,
  };
}

function mockLibraryFeed(kind: LibraryKind, cursor: string): LibraryFeedResult {
  const page = cursor === "l2" ? 2 : 1;
  const items = ytDiscoverItems(`lib:${kind}:${page}`, 8).filter((x) => (kind === "watch_later" ? !removedWL.has(x.vid) : true));
  return { items, cursor: page === 1 ? "l2" : "" };
}

function mockCaptions(vid: string): CaptionsResult {
  if (!VID_RE.test(vid)) return { lang: "", cues: [], translated: false };
  const cues = Array.from({ length: 6 }, (_, i) => ({
    t: i * 4000,
    d: 3500,
    text: `（mock）第 ${i + 1} 句字幕：这是用于预览的字幕示例文本。`,
  }));
  return { lang: "zh-Hans", cues, translated: false };
}

function mockSuggest(keyword: string, tails: string[]): { items: string[] } {
  const kw = keyword.trim();
  if (!kw) return { items: [] };
  return { items: tails.map((t) => `${kw} ${t}`) };
}

/* ══════════════════════════ 命令分发（61 条） ══════════════════════════ */

async function dispatch(cmd: string, a: Args): Promise<Result<unknown>> {
  switch (cmd) {
    /* ── A · 探活与设置 ── */
    case "yt_probe":
      return ok(probeNow());

    case "yt_kernel_info":
      return ok({ version: "1.0.0", contract: "r2", ops: 10, events: 8 });

    case "yt_settings_get":
      return ok(deepCopy(settings));

    case "yt_settings_set":
      return settingsSet(a);

    /* ── B · URL 与播放 ── */
    case "yt_parse_url":
      return ok(parseUrl(str(a, "text")));

    case "yt_play": {
      const vidArg = str(a, "vid");
      const urlArg = str(a, "url");
      if ((!vidArg && !urlArg) || (vidArg && urlArg)) return fail("URL_INVALID", "yt_play: vid|url 二选一必填");
      let vid = vidArg;
      let failCode: ErrorCode | undefined;
      if (urlArg) {
        const p = parseUrl(urlArg);
        if ((p.kind !== "video" && p.kind !== "shorts" && p.kind !== "live") || !p.id) return fail("URL_INVALID");
        vid = p.id;
        failCode = failCodeFromUrl(urlArg);
      }
      if (!validVid(vid)) return fail("URL_INVALID", "vid 必须是 11 位（或 bili:BV… / dy:…）");
      const ext = extOf(vid);
      if (ext) {
        // B 站 / 抖音直连播放：不依赖 yt-dlp 与代理探活
        beginPlayback(vid, ext.title, ext.channel, ext.dur, failCode);
        return ok({ started: true });
      }
      if (!proxyReachable()) return fail("PROXY_UNREACHABLE");
      if (!ytdlpOk()) return fail("YTDLP_MISSING");
      const meta = lookupVideo(vid);
      const title = meta?.title ?? `视频 ${vid}`;
      const channel = meta?.channel ?? "YouTube";
      const dur = meta && meta.dur > 0 ? meta.dur : 630;
      beginPlayback(vid, title, channel, dur, failCode);
      return ok({ started: true });
    }

    case "yt_play_from_clipboard": {
      let text = "";
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
          text = (await navigator.clipboard.readText()).trim();
        }
      } catch {
        /* 权限被拒 / 非安全上下文：按 URL_INVALID 处理 */
      }
      if (!text) return fail("URL_INVALID", "mock: 剪贴板里没有可播放的链接");
      const p = parseUrl(text);
      if (p.kind !== "video" && p.kind !== "shorts" && p.kind !== "live") {
        const ext = mockResolveLink(text);
        if (ext?.id) return dispatch("yt_play", { vid: ext.id });
        return fail("URL_INVALID", "mock: 剪贴板里没有可播放的链接");
      }
      return dispatch("yt_play", { url: text });
    }

    case "yt_stop": {
      const cur = pb;
      if (cur) {
        clearPlaybackTimers(cur);
        if (!cur.done) {
          cur.done = true;
          cur.paused = true;
          historyUpsert(cur.vid, cur.pos, cur.dur);
          mockEmit("yt-play-state", {
            phase: "stopped",
            vid: cur.vid,
            title: cur.title,
            pos: cur.pos,
            media: mediaOf(cur.dur),
          } satisfies PlayStateEvent);
        }
      }
      return ok({});
    }

    case "yt_set_paused": {
      const paused = bool(a, "paused", false);
      const cur = pb;
      if (!cur || cur.done) return ok({});
      if (cur.paused === paused) return ok({});
      cur.paused = paused;
      mockEmit("yt-play-state", {
        phase: paused ? "paused" : "playing",
        vid: cur.vid,
        title: cur.title,
        pos: cur.pos,
        media: mediaOf(cur.dur),
      } satisfies PlayStateEvent);
      return ok({});
    }

    case "yt_seek": {
      const cur = pb;
      if (!cur || cur.done) return ok({ applied: false });
      const pos = clamp(Math.round(num(a, "pos", 0) * 10) / 10, 0, cur.dur);
      cur.pos = pos;
      const seg = sponsorSeg(cur.dur);
      cur.skipped = seg ? pos >= seg.e : false;
      mockEmit("yt-time-pos", { vid: cur.vid, pos: cur.pos, duration: cur.dur } satisfies TimePosEvent);
      return ok({ applied: true });
    }

    case "yt_player_geometry": {
      // M1.5 内嵌画面几何：浏览器预览没有原生视图，吞掉即可
      return ok({});
    }

    case "yt_set_volume": {
      settings.tube.volume = clamp(Math.round(num(a, "volume", 80)), 0, 100);
      return ok({});
    }

    /* ── C · 订阅库 ── */
    case "yt_add_source": {
      const url = str(a, "url").trim();
      if (!url) return fail("URL_INVALID", "yt_add_source: url 为空");
      await sleep(700);
      const r = addSourceInternal(url);
      if (!r.ok) return r.result;
      if (r.added > 0) mockEmit("yt-source-updated", { source: deepCopy(r.source), new_count: r.added } satisfies SourceUpdatedEvent);
      return ok({ source: deepCopy(r.source), added: r.added });
    }

    case "yt_refresh_source": {
      const id = str(a, "id");
      const source = sources.find((s) => s.id === id);
      if (!source) return fail("URL_INVALID", "mock: 找不到该订阅源");
      await sleep(850);
      refreshSeq++;
      const added = materializeVideosFor(source, 1);
      source.last_refresh = nowSec();
      source.last_error = null;
      mockEmit("yt-source-updated", { source: deepCopy(source), new_count: added } satisfies SourceUpdatedEvent);
      return ok({ source: deepCopy(source), new_count: added });
    }

    case "yt_remove_source": {
      const id = str(a, "id");
      const idx = sources.findIndex((s) => s.id === id);
      if (idx >= 0) sources.splice(idx, 1);
      for (const [vid, v] of Array.from(videos.entries())) {
        if (v.src === id) videos.delete(vid);
      }
      return ok({});
    }

    case "yt_rename_source": {
      const id = str(a, "id");
      const name = str(a, "name").trim();
      if (!name || Array.from(name).length > 80) return fail("URL_INVALID", "mock: name 需 trim 后 1–80 字符");
      const source = sources.find((s) => s.id === id);
      if (!source) return fail("URL_INVALID", "mock: 找不到该订阅源");
      source.name = name;
      return ok({ source: deepCopy(source) });
    }

    case "yt_list_videos": {
      const view = (["inbox", "channel", "playlist", "all"].includes(str(a, "view")) ? str(a, "view") : "inbox") as VideoView;
      const srcId = str(a, "src");
      const query = str(a, "query").trim().toLowerCase();
      const filter = str(a, "filter") === "unread" ? "unread" : "all";
      const { offset, limit } = clampListArgs(a);
      let items = Array.from(videos.values());
      if (view !== "all") items = items.filter((v) => !v.gone);
      if (view === "channel" || view === "playlist") {
        if (srcId) items = items.filter((v) => v.src === srcId);
        if (view === "playlist") {
          const plIds = new Set(sources.filter((s) => s.kind === "playlist").map((s) => s.id));
          items = items.filter((v) => plIds.has(v.src));
        }
      }
      if (view === "inbox" && filter === "unread") items = items.filter((v) => v.unread);
      if (query) items = items.filter((v) => v.title.toLowerCase().includes(query) || v.channel.toLowerCase().includes(query));
      const plSort = view === "playlist";
      items.sort((x, y) => (plSort ? x.index - y.index || x.pub - y.pub : y.pub - x.pub || x.vid.localeCompare(y.vid)));
      return ok({ total: items.length, items: items.slice(offset, offset + limit).map((v) => deepCopy(v)) });
    }

    /* ── D · 搜索 / 字幕 / 摘要 ── */
    case "yt_search": {
      const q = str(a, "q").trim();
      if (!q) return ok({ items: [] });
      const slow = /slow|慢/i.test(q);
      await sleep(slow ? 4200 : 650);
      const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
      let items = SEARCH_POOL.filter((v) => tokens.some((t) => v.title.toLowerCase().includes(t) || v.channel.toLowerCase().includes(t)));
      if (items.length === 0) {
        items = Array.from({ length: 6 }, (_, i) => {
          const id = genVid(`search:${q}:${i}`);
          const v: Video = {
            vid: id,
            src: "search",
            title: (SEARCH_TEMPLATES[i] ?? "{q}").replace("{q}", q),
            channel: SEARCH_CHANNELS[i % SEARCH_CHANNELS.length] ?? "YouTube",
            dur: 300 + (hash32(id) % 1500),
            pub: nowSec() - (i + 1) * 3 * 86400,
            thumb: null,
            live: false,
            index: 0,
            view_count: 20000 + (hash32(id) % 3000000),
            unread: false,
            gone: false,
          };
          return v;
        });
      }
      items = items.slice(0, 20).map((v) => deepCopy(v));
      for (const v of items) searchCache.set(v.vid, v);
      return ok({ items });
    }

    case "yt_fetch_subs": {
      const vid = str(a, "vid");
      await sleep(600);
      if (!validVid(vid)) return fail("URL_INVALID");
      if (!VID_RE.test(vid)) return ok({ text: "", lang: "" });
      return ok({ text: "（mock）这是一段自动生成的字幕文本，v1.5 摘要抽屉会用到它。", lang: "zh-Hans" });
    }

    case "yt_ai_summarize":
      return fail("AI_NOT_CONFIGURED");

    /* ── E · 历史与收藏 ── */
    case "yt_history_add": {
      const vid = str(a, "vid");
      if (!validVid(vid)) return fail("URL_INVALID");
      historyUpsert(vid, num(a, "watched_s", 0), a["dur"] === undefined ? undefined : num(a, "dur", 0));
      return ok({});
    }

    case "yt_history_list": {
      const { offset, limit } = clampListArgs(a);
      return ok(historyListResult(offset, limit));
    }

    case "yt_history_clear": {
      // scope = "youtube" | "bili" | "douyin" 只清该平台（按 vid 前缀）；"" / 缺省清全部
      const scope = str(a, "scope");
      if (scope === "bili" || scope === "douyin" || scope === "youtube") {
        history = history.filter((h) => {
          const p = h.vid.startsWith("bili:") ? "bili" : h.vid.startsWith("dy:") ? "douyin" : "youtube";
          return p !== scope;
        });
      } else {
        history = [];
      }
      return ok({});
    }

    case "yt_fav_add": {
      const vid = str(a, "vid");
      if (!validVid(vid)) return fail("URL_INVALID");
      if (!favorites.some((f) => f.vid === vid)) {
        favorites.unshift({ vid, added_at: nowSec() });
        if (favorites.length > 2000) favorites.length = 2000;
      }
      return ok({ added: true });
    }

    case "yt_fav_remove": {
      const vid = str(a, "vid");
      const before = favorites.length;
      favorites = favorites.filter((f) => f.vid !== vid);
      return ok({ removed: favorites.length !== before });
    }

    case "yt_fav_list": {
      const { offset, limit } = clampListArgs(a);
      return ok(favListResult(offset, limit));
    }

    /* ── F · 增强层与图标 ── */
    case "yt_enhance_get": {
      const vid = str(a, "vid");
      const meta = lookupVideo(vid);
      const dur = meta?.dur ?? 0;
      const sb: SkipSegment[] = [{ category: "intro", s: 0, e: 12, uuid: "mock-intro", action: "skip" }];
      if (dur > 60 || !meta) sb.push({ category: "sponsor", s: 18, e: 30, uuid: "mock-sponsor", action: "skip" });
      const res: EnhanceResult = { sb, da: { titles: [], thumbs: [] } };
      return ok(res);
    }

    case "yt_set_app_icon": {
      const id = str(a, "id");
      if (!["pipe-n", "fast-forward", "collide", "bookmark"].includes(id)) return fail("URL_INVALID", "mock: 未知图标 id");
      settings.shell.app_icon = id as Settings["shell"]["app_icon"];
      return ok({ ok: true, applied: true });
    }

    /* ── G · 账号 ── */
    case "yt_auth_status":
      return ok({ logged_in: auth.logged_in, account: auth.account ? { ...auth.account } : null });

    case "yt_auth_login_start": {
      pendingLogin = { device_code: `mock-${ulidish(8)}`, user_code: "K4P-9QX2", polls: 0 };
      return ok({ user_code: "K4P-9QX2", verification_url: "https://www.google.com/device", expires_in: 900, interval: 2 });
    }

    case "yt_auth_login_poll": {
      const code = str(a, "device_code");
      if (!pendingLogin || (code !== pendingLogin.device_code && code !== pendingLogin.user_code)) {
        return ok({ state: "expired" as const });
      }
      pendingLogin.polls += 1;
      if (pendingLogin.polls < 2) return ok({ state: "pending" as const });
      const brief: AccountBrief = { account_id: "UCnemoMock000000000001", name: "Nemo 测试账号", avatar: "" };
      auth = { logged_in: true, account: { ...brief, expires_at: nowSec() + 3600 } };
      settings.tube.account = { ...settings.tube.account, account_id: brief.account_id, name: brief.name, avatar: brief.avatar };
      pendingLogin = null;
      mockEmit("yt-auth-changed", { state: "logged_in", account: brief } satisfies AuthChangedEvent);
      return ok({ state: "success" as const, account: brief });
    }

    case "yt_auth_cancel":
      pendingLogin = null;
      return ok({});

    case "yt_auth_logout": {
      const was = auth.logged_in;
      auth = { logged_in: false, account: null };
      pendingLogin = null;
      settings.tube.account = { ...settings.tube.account, account_id: "", name: "", avatar: "" };
      if (was) mockEmit("yt-auth-changed", { state: "logged_out" } satisfies AuthChangedEvent);
      return ok({});
    }

    case "yt_account_import_subs": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      const limit = clamp(Math.floor(num(a, "limit", 50)), 1, 200);
      await sleep(900);
      const candidates = ["@kurzgesagt", "@fireship", "@tomscott", "@veritasiumcn", "@mediastorm"].slice(0, Math.min(limit, 5));
      let added = 0;
      for (const h of candidates) {
        const r = addSourceInternal(h);
        if (r.ok && r.added > 0) {
          added += 1;
          mockEmit("yt-source-updated", { source: deepCopy(r.source), new_count: r.added } satisfies SourceUpdatedEvent);
        }
      }
      return ok({ total: candidates.length, added, skipped: candidates.length - added });
    }

    case "yt_account_set_like": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      const liked = bool(a, "liked", false);
      await sleep(300);
      return ok({ liked });
    }

    case "yt_account_add_watch_later": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      await sleep(250);
      return ok({ added: true as const });
    }

    /* ── H · 评论（只读） ── */
    case "yt_comments_list": {
      const vid = str(a, "vid");
      const cursor = str(a, "cursor");
      const sort: CommentSort = str(a, "sort") === "new" ? "new" : "top";
      if (!validVid(vid)) return fail("URL_INVALID", "vid 必须是 11 位（或 bili:BV… / dy:…）");
      await sleep(850);
      if (vid.startsWith("nocmt")) return fail("NETWORK", "mock: comments blocked");
      const all = makeCommentTree(vid, sort);
      if (vid.startsWith("bili:")) {
        // B 站匿名接口每页最多 3 条热门评论、无翻页 → limited
        const total = 1284 + (hash32(vid) % 5000);
        const res: CommentsListResult = {
          items: deepCopy(all.slice(0, 3)),
          cursor: null,
          total: `${total.toLocaleString("en-US")} 条评论`,
          limited: true,
        };
        return ok(res);
      }
      if (vid.startsWith("dy:")) {
        const res: CommentsListResult = {
          items: deepCopy(all.slice(0, 12)),
          cursor: null,
          total: `${(640 + (hash32(vid) % 4000)).toLocaleString("en-US")} 条评论`,
        };
        return ok(res);
      }
      const pageSize = 12;
      const page = cursor ? Math.max(1, parseInt(cursor.replace(/^p/, ""), 10) || 1) : 1;
      const start = (page - 1) * pageSize;
      const end = start + pageSize;
      const res: CommentsListResult = {
        items: deepCopy(all.slice(start, end)),
        cursor: end < all.length ? `p${page + 1}` : null,
      };
      if (page === 1) res.total = `${(1284 + (hash32(vid) % 5000)).toLocaleString("en-US")} 条评论`;
      return ok(res);
    }

    case "yt_comments_replies": {
      const vid = str(a, "vid");
      const cid = str(a, "cid");
      const cursor = str(a, "cursor");
      if (!validVid(vid)) return fail("URL_INVALID", "vid 必须是 11 位（或 bili:BV… / dy:…）");
      if (!cid) return fail("URL_INVALID", "cid 为空");
      await sleep(650);
      if (vid.startsWith("nocmt")) return fail("NETWORK", "mock: comments blocked");
      if (vid.startsWith("dy:")) {
        // 抖音匿名回复接口返回空响应：前端只展示评论内嵌的 replies_preview
        return ok({ items: [], cursor: null } satisfies CommentsRepliesResult);
      }
      if (vid.startsWith("bili:")) {
        // B 站匿名回复：不开放 → 回空
        return ok({ items: [], cursor: null } satisfies CommentsRepliesResult);
      }
      const h = hash32(`${vid}:${cid}:replies`);
      const total = 4 + (h % 14);
      const pageSize = 20;
      const page = cursor ? Math.max(1, parseInt(cursor.replace(/^p/, ""), 10) || 1) : 1;
      const start = (page - 1) * pageSize;
      const end = Math.min(total, start + pageSize);
      const items: Comment[] = [];
      for (let i = start; i < end; i++) {
        items.push({
          cid: `${cid}_r${i}`,
          author: C_AUTHORS[(h + i * 5) % C_AUTHORS.length] ?? "网友",
          author_id: `@reply_${(h + i * 13) % 9000}`,
          text: C_REPLIES[(h + i * 3) % C_REPLIES.length] ?? "",
          likes: (h + i * 37) % 450,
          pinned: false,
          hearted: i === 0 && h % 3 === 0,
          published_at: nowSec() - (i + 1) * 5400,
          replies_preview: [],
        });
      }
      const res: CommentsRepliesResult = { items, cursor: end < total ? `p${page + 1}` : null };
      return ok(res);
    }

    /* ── I · 内容发现（7） ── */
    case "yt_home_feed":
      return ok(mockHomeFeed(str(a, "cursor")));

    case "yt_subs_feed":
      return ok(mockSubsFeed(str(a, "params"), str(a, "cursor")));

    case "yt_search_page": {
      const q = str(a, "q").trim();
      if (!q) return fail("URL_INVALID", "q 为空");
      const slow = /slow|慢/i.test(q);
      await sleep(slow ? 4200 : 650);
      return ok(
        mockSearchPage(q, str(a, "sort"), str(a, "upload"), str(a, "kind"), str(a, "cursor") || null),
      );
    }

    case "yt_watch_detail": {
      const vid = str(a, "vid");
      if (!validVid(vid)) return fail("URL_INVALID", "vid 必须是 11 位（或 bili:BV… / dy:…）");
      await sleep(420);
      return ok(extOf(vid) ? extDetail(vid) : ytDetail(vid));
    }

    case "yt_channel_page": {
      const cid = str(a, "cid").trim();
      if (!cid) return fail("URL_INVALID", "cid 为空");
      await sleep(520);
      return ok(mockChannelPage(cid, str(a, "cursor") || undefined));
    }

    case "yt_captions": {
      const vid = str(a, "vid");
      if (!validVid(vid)) return fail("URL_INVALID", "vid 必须是 11 位（或 bili:BV… / dy:…）");
      await sleep(380);
      return ok(mockCaptions(vid));
    }

    case "yt_set_speed": {
      const speed = clamp(Math.round(num(a, "speed", 1) * 100) / 100, 0.25, 4);
      return ok({ speed });
    }

    case "yt_set_quality": {
      const height = Math.max(0, Math.round(num(a, "height", 0)));
      if (![0, 360, 480, 720, 1080, 1440, 2160].includes(height)) return fail("URL_INVALID", "mock: 不支持的画质档");
      if (!proxyReachable()) return fail("PROXY_UNREACHABLE");
      return ok({ applied: true, height });
    }

    /* ── J · 账号媒体库 / 订阅管理 / 推荐屏蔽（5 · v1.6） ── */
    case "yt_library_feed": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      const kind = str(a, "kind");
      if (kind !== "watch_later" && kind !== "liked" && kind !== "history") return fail("URL_INVALID", "kind 必须是 watch_later / liked / history");
      await sleep(480);
      return ok(mockLibraryFeed(kind, str(a, "cursor")));
    }

    case "yt_account_remove_watch_later": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      const vid = str(a, "vid");
      if (!VID_RE.test(vid)) return fail("URL_INVALID");
      removedWL.add(vid);
      await sleep(200);
      return ok({ removed: true as const });
    }

    case "yt_set_subscribed": {
      if (!auth.logged_in) return fail("AUTH_REQUIRED");
      const cid = str(a, "cid").trim();
      if (!cid) return fail("URL_INVALID", "cid 为空");
      const subscribed = bool(a, "subscribed", false);
      mockSubs.set(cid, subscribed);
      await sleep(260);
      return ok({ subscribed });
    }

    case "yt_hide_video": {
      const vid = str(a, "vid").trim();
      if (!vid) return fail("URL_INVALID", "vid 为空");
      const hide = bool(a, "hide", false);
      hiddenVids = hide ? Array.from(new Set([...hiddenVids, vid])) : hiddenVids.filter((x) => x !== vid);
      return ok({ videos: [...hiddenVids], channels: deepCopy(hiddenChannels) });
    }

    case "yt_hide_channel": {
      const cid = str(a, "cid").trim();
      const name = str(a, "name").trim();
      if (!cid && !name) return fail("URL_INVALID", "cid / name 至少填一个");
      const hide = bool(a, "hide", false);
      const same = (c: { id: string; name: string }): boolean => (cid ? c.id === cid : c.name === name);
      if (hide) {
        if (!hiddenChannels.some(same)) hiddenChannels.push({ id: cid, name });
      } else {
        hiddenChannels = hiddenChannels.filter((c) => !same(c));
      }
      return ok({ channels: deepCopy(hiddenChannels) });
    }

    /* ── K · 哔哩哔哩 / 抖音（10 · v1.7） ── */
    case "yt_resolve_link": {
      const text = str(a, "text");
      await sleep(450);
      if (!text.trim()) return fail("URL_INVALID", "no link found in text");
      const r = mockResolveLink(text);
      if (!r) return fail("URL_INVALID", "no link found in text");
      return ok(r);
    }

    case "yt_bili_feed": {
      await sleep(420);
      return ok(biliFeedMock(Math.floor(num(a, "fresh_idx", 1))));
    }

    case "yt_bili_popular": {
      await sleep(460);
      return ok(biliPopularMock(Math.floor(num(a, "page", 1))));
    }

    case "yt_bili_ranking": {
      await sleep(440);
      return ok(biliRankingMock(Math.floor(num(a, "rid", 0))));
    }

    case "yt_bili_search": {
      const keyword = str(a, "keyword").trim();
      if (!keyword) return ok({ items: [], has_more: false, page: Math.max(1, Math.floor(num(a, "page", 1))) } satisfies BiliPageResult);
      await sleep(620);
      return ok(biliSearchMock(keyword, Math.floor(num(a, "page", 1)), str(a, "order")));
    }

    case "yt_bili_suggest": {
      await sleep(160);
      return ok(mockSuggest(str(a, "keyword"), ["教程", "合集", "入门", "原理解析", "避坑指南", "测评", "实录", "混剪"]));
    }

    case "yt_dy_feed": {
      await sleep(440);
      return ok(dyFeedMock(Math.floor(num(a, "refresh_index", 1))));
    }

    case "yt_dy_related": {
      const raw = str(a, "aweme_id").trim();
      const id = raw.startsWith("dy:") ? raw.slice(3) : raw;
      if (!/^\d{10,22}$/.test(id)) return fail("URL_INVALID", "aweme_id must be 10-22 digits (or dy:<id>)");
      await sleep(420);
      return ok(dyRelatedMock(raw));
    }

    case "yt_dy_hot": {
      await sleep(360);
      return ok(dyHotMock());
    }

    case "yt_dy_suggest": {
      await sleep(160);
      const kw = str(a, "keyword").trim();
      if (!kw) return ok({ items: [] });
      const tails = ["视频", "现场", "教程", "合集", "反应", "解说", "完整版", "花絮"];
      return ok({ items: tails.map((t) => `${kw} ${t}`) });
    }

    /* ── L · B 站 / 抖音账号（20 · v1.8 · P4） ── */
    case "yt_bili_auth_status":
      return ok({ logged_in: !!biliAcc, account: biliAcc ? { ...biliAcc } : null } satisfies PlatAuthStatus);

    case "yt_bili_qr_generate": {
      await sleep(240);
      const key = `mock${(hash32(String(Date.now())) % 1e9).toString(36)}qr`;
      const cells = mockQrCells(key);
      const url = `https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=${key}&mock=1`;
      biliQr = { key, url, cells, polls: 0 };
      return ok({ qrcode_key: key, url, size: cells.length, cells } satisfies BiliQrResult);
    }

    case "yt_bili_qr_poll": {
      const key = str(a, "qrcode_key").trim();
      if (!key) return fail("URL_INVALID", "qrcode_key is empty");
      if (!biliQr || biliQr.key !== key) return fail("URL_INVALID", "qrcode expired");
      await sleep(180);
      biliQr.polls += 1;
      if (biliQr.polls <= 1) return ok({ state: "waiting", message: "请使用哔哩哔哩 App 扫码登录" } satisfies BiliQrPollResult);
      if (biliQr.polls === 2) return ok({ state: "scanned", message: "已扫码，请在手机上点击确认" } satisfies BiliQrPollResult);
      biliAcc = { ...MOCK_BILI_ACC };
      biliQr = null;
      return ok({ state: "confirmed", message: "登录成功", account: { ...biliAcc } } satisfies BiliQrPollResult);
    }

    case "yt_bili_cookie_login": {
      const cookie = str(a, "cookie");
      if (!/SESSDATA\s*=/.test(cookie) || !/bili_jct\s*=/.test(cookie)) {
        return fail("URL_INVALID", "cookie must contain SESSDATA and bili_jct");
      }
      await sleep(320);
      biliAcc = { ...MOCK_BILI_ACC };
      return ok({ logged_in: true, account: { ...biliAcc } } satisfies PlatLoginResult);
    }

    case "yt_bili_logout":
      biliAcc = null;
      biliQr = null;
      return ok({ logged_in: false, account: null } satisfies PlatAuthStatus);

    case "yt_bili_followings": {
      if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
      await sleep(360);
      return ok(biliFollowingsMock(Math.max(1, Math.floor(num(a, "pn", 1)))));
    }

    case "yt_bili_fav_folders": {
      if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
      await sleep(320);
      return ok(biliFavFoldersMock());
    }

    case "yt_bili_fav_videos": {
      if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
      const mediaId = Math.floor(num(a, "media_id", 0));
      if (mediaId <= 0) return fail("URL_INVALID", "media_id is required");
      await sleep(380);
      return ok(biliFavVideosMock(mediaId, Math.max(1, Math.floor(num(a, "page", 1)))));
    }

    case "yt_bili_watch_later": {
      if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
      await sleep(360);
      return ok(biliWatchLaterMock());
    }

    case "yt_bili_history": {
      if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
      await sleep(380);
      return ok(biliHistoryMock(Math.floor(num(a, "max", 0)), Math.floor(num(a, "view_at", 0))));
    }

    case "yt_bili_user_videos": {
      const mid = Math.floor(num(a, "mid", 0));
      if (mid <= 0) return fail("URL_INVALID", "mid is required");
      await sleep(380);
      return ok(biliUserVideosMock(mid, Math.max(1, Math.floor(num(a, "page", 1)))));
    }

    case "yt_dy_auth_status":
      return ok({ logged_in: !!dyAcc, account: dyAcc ? { ...dyAcc } : null } satisfies PlatAuthStatus);

    case "yt_dy_web_login_start":
      await sleep(200);
      dyWin = { polls: 0 };
      return ok({ opened: true } satisfies DyWebLoginStartResult);

    case "yt_dy_login_poll": {
      if (!dyWin) return ok({ state: "closed", message: "登录窗口已关闭" } satisfies DyLoginPollResult);
      await sleep(180);
      dyWin.polls += 1;
      if (dyWin.polls <= 2) return ok({ state: "waiting", message: "请在弹出的窗口中登录抖音" } satisfies DyLoginPollResult);
      dyAcc = { ...MOCK_DY_ACC };
      dyWin = null;
      return ok({ state: "confirmed", message: "登录成功", account: { ...dyAcc } } satisfies DyLoginPollResult);
    }

    case "yt_dy_cookie_login": {
      const cookie = str(a, "cookie");
      if (!/sessionid(?:_ss)?\s*=/.test(cookie)) return fail("URL_INVALID", "cookie must contain sessionid");
      await sleep(320);
      dyAcc = { ...MOCK_DY_ACC };
      return ok({ logged_in: true, account: { ...dyAcc } } satisfies PlatLoginResult);
    }

    case "yt_dy_logout":
      dyAcc = null;
      dyWin = null;
      return ok({ logged_in: false, account: null } satisfies PlatAuthStatus);

    case "yt_dy_following": {
      if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
      await sleep(360);
      return ok(dyFollowingMock(Math.max(0, Math.floor(num(a, "offset", 0)))));
    }

    case "yt_dy_collections": {
      if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
      await sleep(400);
      return ok(dyCollectionsMock(Math.max(0, Math.floor(num(a, "cursor", 0)))));
    }

    case "yt_dy_watchlater": {
      if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
      await sleep(360);
      return ok(dyWatchLaterMock(Math.max(0, Math.floor(num(a, "offset", 0)))));
    }

    case "yt_dy_history": {
      if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
      await sleep(400);
      return ok(dyHistoryMock(Math.max(0, Math.floor(num(a, "cursor", 0)))));
    }

    /* ── M · 喜欢 / 抖音投稿 / 稍后看清空 / 下载（5 · v1.9） ── */
    case "yt_dy_likes": {
      if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
      await sleep(400);
      return ok(dyLikesMock(Math.max(0, Math.floor(num(a, "max_cursor", 0)))));
    }

    case "yt_dy_user_videos": {
      const sec = str(a, "sec_uid").trim();
      if (!sec) return fail("URL_INVALID", "sec_uid is required");
      await sleep(420);
      return ok(dyUserVideosMock(sec, Math.max(0, Math.floor(num(a, "max_cursor", 0)))));
    }

    case "yt_plat_watchlater_clear": {
      const platform = str(a, "platform").trim();
      if (platform === "bili") {
        if (!biliAcc) return fail("AUTH_REQUIRED", "bilibili: not logged in");
        biliWlCleared = true;
        return ok({ cleared: true } satisfies PlatWatchLaterClearResult);
      }
      if (platform === "douyin") {
        if (!dyAcc) return fail("AUTH_REQUIRED", "douyin: not logged in");
        dyWlCleared = true;
        return ok({ cleared: 6 } satisfies PlatWatchLaterClearResult);
      }
      return fail("URL_INVALID", "platform must be bili / douyin");
    }

    case "yt_download_start": {
      const vid = str(a, "vid").trim();
      if (!vid) return fail("URL_INVALID", "vid is empty");
      const plat = str(a, "platform").trim() || (vid.startsWith("bili:") ? "bili" : vid.startsWith("dy:") ? "douyin" : "youtube");
      const running = mockDownloads.find((t) => t.vid === vid && t.status === "running");
      if (running) return ok({ id: running.id, status: running.status, title: running.title, platform: running.platform, dir: "/Users/mock/Downloads/NemoTube" } satisfies DownloadStartResult);
      const id = `dl-mock-${mockDownloads.length + 1}`;
      const title = `示例视频 ${insertTitle(vid, plat)}`;
      const task: DownloadTask = {
        id,
        vid,
        platform: plat,
        title,
        status: "running",
        percent: 0,
        speed: "1.2MiB/s",
        file: "",
        error: null,
      };
      mockDownloads.unshift(task);
      if (mockDownloads.length > 50) mockDownloads.length = 50;
      setTimeout(() => {
        task.status = "done";
        task.percent = 100;
        task.speed = "";
        task.file = `/Users/mock/Downloads/NemoTube/${title}.mp4`;
      }, 1600);
      return ok({ id, status: "running", title, platform: plat, dir: "/Users/mock/Downloads/NemoTube" } satisfies DownloadStartResult);
    }

    case "yt_download_list":
      return ok({ dir: "/Users/mock/Downloads/NemoTube", items: mockDownloads.map((t) => ({ ...t })) } satisfies DownloadListResult);

    default:
      return fail("YTDLP_FAIL_UNKNOWN", `mock: 未实现的命令 ${cmd}`);
  }
}

/* ══════════════════════════ yt_settings_set ══════════════════════════ */

const SKINS = ["default", "graphite", "paper", "celadon", "indigo"];
const THEMES = ["light", "dark", "system"];
const MAX_HEIGHTS = [0, 480, 720, 1080, 1440, 2160];

function settingsSet(a: Args): Result<{ section: Record<string, unknown>; rejected: string[] }> {
  const section = str(a, "section");
  const patch = (a["patch"] && typeof a["patch"] === "object" ? a["patch"] : {}) as Record<string, unknown>;
  const rejected: string[] = [];

  if (section === "shell") {
    const next = { ...settings.shell };
    for (const k of Object.keys(patch)) {
      const v = patch[k];
      if (k === "skin" && typeof v === "string" && SKINS.includes(v)) next.skin = v as typeof next.skin;
      else if (k === "theme" && typeof v === "string" && THEMES.includes(v)) next.theme = v as typeof next.theme;
      // 契约 §6 值域 classic/focus/cinema；旧值 'native'（旧 settings.json）写进来时归一成 'classic'
      else if (k === "layout" && (v === "classic" || v === "native" || v === "focus" || v === "cinema")) next.layout = v === "native" ? "classic" : v;
      else if (k === "app_icon" && (v === "pipe-n" || v === "fast-forward" || v === "collide" || v === "bookmark")) next.app_icon = v;
      else rejected.push(k);
    }
    settings.shell = next;
    return ok({ section: { ...next }, rejected });
  }

  if (section === "tube") {
    const next: TubeSettings = { ...settings.tube };
    let probeDirty = false;
    for (const k of Object.keys(patch)) {
      const v = patch[k];
      switch (k) {
        case "proxy":
          if (typeof v === "string" && (v === "" || /^https?:\/\//.test(v))) {
            next.proxy = v;
            probeDirty = true;
          } else rejected.push(k);
          break;
        case "ytdlp_path":
          if (typeof v === "string") {
            next.ytdlp_path = v;
            probeDirty = true;
          } else rejected.push(k);
          break;
        case "max_height":
          if (typeof v === "number" && MAX_HEIGHTS.includes(v)) next.max_height = v;
          else rejected.push(k);
          break;
        case "volume":
          if (typeof v === "number" && v >= 0 && v <= 100) next.volume = Math.round(v);
          else rejected.push(k);
          break;
        case "autoplay_next":
          if (typeof v === "boolean") next.autoplay_next = v;
          else rejected.push(k);
          break;
        case "auto_sub":
          if (typeof v === "boolean") next.auto_sub = v;
          else rejected.push(k);
          break;
        case "sub_lang":
          if (typeof v === "string") next.sub_lang = v;
          else rejected.push(k);
          break;
        case "engine":
          if (v === "ytdlp" || v === "direct") next.engine = v;
          else rejected.push(k);
          break;
        case "ui": {
          const vm = (v as { view_mode?: unknown } | null)?.view_mode;
          if (vm === "list" || vm === "grid") next.ui = { view_mode: vm };
          else rejected.push(k);
          break;
        }
        case "enhance":
          if (v && typeof v === "object") next.enhance = { ...next.enhance, ...(v as Partial<EnhanceSettings>) };
          else rejected.push(k);
          break;
        default:
          // 含 account（只由账号域命令写，防手改 JSON 冒充登录态）与一切未知键
          rejected.push(k);
      }
    }
    settings.tube = next;
    if (probeDirty) mockEmit("yt-probe-changed", probeNow());
    return ok({ section: { ...next }, rejected });
  }

  return ok({ section: {}, rejected: [section || "live"] });
}

/* ══════════════════════════ 唯一出口 ══════════════════════════ */

export async function mockInvoke<T>(cmd: string, args: Args): Promise<Result<T>> {
  try {
    const r = await dispatch(cmd, args ?? {});
    return r as unknown as Result<T>;
  } catch (e) {
    return { ok: false, error: { code: "YTDLP_FAIL_UNKNOWN", detail: `mock: ${String(e)}` } };
  }
}
