// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/mock.ts —— 非 Tauri 环境（浏览器 npm run dev 预览）的内存后端
//
// 仅在 `'__TAURI_INTERNALS__' in window === false` 时由 ipc.ts 调用；Tauri 里绝不启用。
// 形状 / 命令名 / 事件载荷与 IPC.md v1.2 完全一致：37 条命令 + 7 个 yt-* 事件。
// 状态只存在内存里（刷新页面即重置），便于稳定验收。
// 演示钩子：URL 带 `&fail=bot|unavailable|network|noframe|proxy|unknown` 可触发对应错误码；
//           vid 以 `nocmt` 开头时评论返回 NETWORK；搜索词含 `slow` 时 4.2s 才回（验证 3s「搜索中…」）。
// ─────────────────────────────────────────────────────────────────────────────

import { clamp, hash32, nowSec, sleep } from "./format";
import type {
  AccountBrief,
  AuthStatus,
  Comment,
  CommentSort,
  CommentsListResult,
  CommentsRepliesResult,
  EnhanceResult,
  EnhanceSettings,
  ErrorCode,
  FavItem,
  HistoryItem,
  MediaInfo,
  ParsedUrl,
  PlayStateEvent,
  ProbeResult,
  Result,
  Settings,
  SkipEvent,
  SkipSegment,
  Source,
  SourceKind,
  SourceUpdatedEvent,
  TimePosEvent,
  TubeSettings,
  UrlKind,
  Video,
  VideoView,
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

/* ══════════════════════════ 命令分发（37 条） ══════════════════════════ */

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
      if (!VID_RE.test(vid)) return fail("URL_INVALID", "vid 必须是 11 位");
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
      if (p.kind !== "video" && p.kind !== "shorts" && p.kind !== "live") return fail("URL_INVALID", "mock: 剪贴板里没有可播放的链接");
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
      if (!VID_RE.test(vid)) return fail("URL_INVALID");
      return ok({ text: "（mock）这是一段自动生成的字幕文本，v1.5 摘要抽屉会用到它。", lang: "zh-Hans" });
    }

    case "yt_ai_summarize":
      return fail("AI_NOT_CONFIGURED");

    /* ── E · 历史与收藏 ── */
    case "yt_history_add": {
      const vid = str(a, "vid");
      if (!VID_RE.test(vid)) return fail("URL_INVALID");
      historyUpsert(vid, num(a, "watched_s", 0), a["dur"] === undefined ? undefined : num(a, "dur", 0));
      return ok({});
    }

    case "yt_history_list": {
      const { offset, limit } = clampListArgs(a);
      return ok(historyListResult(offset, limit));
    }

    case "yt_history_clear":
      history = [];
      return ok({});

    case "yt_fav_add": {
      const vid = str(a, "vid");
      if (!VID_RE.test(vid)) return fail("URL_INVALID");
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
      if (!VID_RE.test(vid)) return fail("URL_INVALID", "vid 必须是 11 位");
      await sleep(850);
      if (vid.startsWith("nocmt")) return fail("NETWORK", "mock: comments blocked");
      const all = makeCommentTree(vid, sort);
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
      if (!VID_RE.test(vid)) return fail("URL_INVALID", "vid 必须是 11 位");
      if (!cid) return fail("URL_INVALID", "cid 为空");
      await sleep(650);
      if (vid.startsWith("nocmt")) return fail("NETWORK", "mock: comments blocked");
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
