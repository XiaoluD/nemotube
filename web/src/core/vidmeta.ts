// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/vidmeta.ts —— 外部来源（B 站 / 抖音）视频元数据的本机小缓存
//
// 为什么要它：历史（yt_history_list）/ 收藏（yt_fav_list）对非 YouTube vid 没有 library 关联
// （`video` 缺省），只拿得到 `bili:BV…` / `dy:<id>` 这样的裸 vid。这里把 FeedGrid / 搜索 /
// 观看详情里见过的标题、频道、封面记到 localStorage（≤400 条），列表页就能还原卡片而不是裸 id。
// 纯本地、无副作用外溢；任何读写异常都静默忽略（预览 / 单测环境没有 localStorage 也不炸）。
// ─────────────────────────────────────────────────────────────────────────────

import type { FeedVideo } from "./types";

export interface VidMeta {
  vid: string;
  title: string;
  channel: string;
  dur: number;
  /** 远程封面 URL（走 ntimg://localhost/g/<b64> 代理） */
  thumb: string;
  at: number;
}

const KEY = "nemotube.vidmeta.v1";
const MAX = 400;

let mem: Record<string, VidMeta> | null = null;

/** B 站 `bili:BV…` / 抖音 `dy:<aweme_id>`；YouTube 11 位 vid 返回 false。 */
export function isExternalVid(vid: string): boolean {
  return vid.startsWith("bili:") || vid.startsWith("dy:");
}

function read(): Record<string, VidMeta> {
  if (mem) return mem;
  mem = {};
  try {
    if (typeof localStorage === "undefined") return mem;
    const raw = localStorage.getItem(KEY);
    if (!raw) return mem;
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [vid, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!v || typeof v !== "object") continue;
        const m = v as Partial<VidMeta>;
        if (typeof m.title !== "string" || !m.title) continue;
        mem[vid] = {
          vid,
          title: m.title,
          channel: typeof m.channel === "string" ? m.channel : "",
          dur: typeof m.dur === "number" ? m.dur : 0,
          thumb: typeof m.thumb === "string" ? m.thumb : "",
          at: typeof m.at === "number" ? m.at : 0,
        };
      }
    }
  } catch {
    mem = {};
  }
  return mem;
}

function write(map: Record<string, VidMeta>): void {
  try {
    if (typeof localStorage === "undefined") return;
    const keys = Object.keys(map);
    if (keys.length > MAX) {
      keys.sort((a, b) => (map[a]?.at ?? 0) - (map[b]?.at ?? 0));
      for (const k of keys.slice(0, keys.length - MAX)) delete map[k];
    }
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* 配额满 / 无权限：下次再试，不影响业务 */
  }
}

/** 记一条（同 vid 合并：已有封面不被空值冲掉；标题为空不写）。 */
export function rememberVid(meta: { vid: string; title?: string; channel?: string; dur?: number; thumb?: string }): void {
  if (!meta.vid || !isExternalVid(meta.vid)) return;
  const map = read();
  const prev = map[meta.vid];
  const title = (meta.title ?? "").trim();
  if (!title && !prev) return;
  map[meta.vid] = {
    vid: meta.vid,
    title: title || prev?.title || "",
    channel: (meta.channel ?? "").trim() || prev?.channel || "",
    dur: meta.dur && meta.dur > 0 ? Math.floor(meta.dur) : prev?.dur ?? 0,
    thumb: (meta.thumb ?? "").trim() || prev?.thumb || "",
    at: Date.now(),
  };
  write(map);
}

/** 批量记一页卡片（FeedVideo[]）。 */
export function rememberFeed(items: FeedVideo[]): void {
  for (const it of items) {
    rememberVid({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur, thumb: it.thumb });
  }
}

export function lookupVid(vid: string): VidMeta | undefined {
  if (!isExternalVid(vid)) return undefined;
  return read()[vid];
}
