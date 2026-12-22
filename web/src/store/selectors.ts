// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · store/selectors.ts —— 纯派生数据（不缓存，组件里 useMemo 即可）
//
// 订阅源模型（IPC v1.2 没有「列出订阅源」命令，见交付说明）：
//   rail 的源 = catalog（yt_list_videos inbox）按 video.src 分组
//               + knownSources（add/refresh/rename 返回与 yt-source-updated 的真实 Source）覆盖
//   未读 = catalog 中 src==id && unread && !gone 的条数（DATA-MODEL §3：未读不落盘，单一真相）
//   播放列表角标 = yt_list_videos({view:"playlist", src, limit:1}).total（playlistTotals）
// ─────────────────────────────────────────────────────────────────────────────

import { nowSec } from "../core/format";
import type { Source, SourceKind } from "../core/types";
import { DRAWER_IDS, isDrawerOpen, type AppState, type DrawerId, type StageRow, type ViewKind } from "./state";

/** 当前开着的抽屉（按 DRAWER_IDS = Esc 优先级排序）；Esc / hideAll / anyOpen 三个消费方共用。 */
export function openDrawers(state: AppState): DrawerId[] {
  return DRAWER_IDS.filter((id) => isDrawerOpen(state, id));
}

/** 侧栏 inline 过滤框（#q）的归一化查询词：去空白 + 小写；空串 = 不过滤。 */
export function railQueryOf(query: string): string {
  return query.trim().toLowerCase();
}

/** 侧栏源列表按名称不区分大小写过滤（rail 内部用；空查询原样返回）。 */
export function filterSources(list: SourceView[], query: string): SourceView[] {
  const q = railQueryOf(query);
  if (!q) return list;
  return list.filter((s) => s.name.toLowerCase().includes(q));
}

/** 舞台列表行按标题 / 频道名不区分大小写过滤（与 rail 同一个词；空查询原样返回）。 */
export function filterStageRows(rows: StageRow[], query: string): StageRow[] {
  const q = railQueryOf(query);
  if (!q) return rows;
  return rows.filter((r) => {
    const v = r.video;
    return v.title.toLowerCase().includes(q) || (v.channel ?? "").toLowerCase().includes(q);
  });
}

export interface SourceView {
  id: string;
  kind: SourceKind;
  name: string;
  url: string;
  avatar: string | null;
  last_refresh: number | null;
  last_error: string | null;
  /** 未读数（频道源）；播放列表恒 0 */
  unread: number;
  /** 条目总数（频道 = catalog 计数；播放列表 = playlistTotals 优先） */
  total: number;
  /** 是否有真实 Source 信息（否则是从 catalog 派生的） */
  known: boolean;
  raw: Source | null;
}

export interface RailModel {
  sources: SourceView[];
  channels: SourceView[];
  playlists: SourceView[];
  sourceCount: number;
  /** 未读 > 0 的源数（rail 头「M 有更新」/ stage 副标「M 个源有新视频」） */
  updatedSourceCount: number;
  /** Σ 全部未读（「全部更新」角标 / topbar「N 个新视频」） */
  unreadTotal: number;
}

type RailInput = Pick<AppState, "catalog" | "knownSources" | "playlistTotals">;

export function selectRail(state: RailInput): RailModel {
  const map = new Map<string, SourceView>();

  for (const v of state.catalog) {
    if (!v.src) continue;
    let s = map.get(v.src);
    if (!s) {
      s = {
        id: v.src,
        kind: "channel",
        name: v.channel || "未命名源",
        url: "",
        avatar: null,
        last_refresh: null,
        last_error: null,
        unread: 0,
        total: 0,
        known: false,
        raw: null,
      };
      map.set(v.src, s);
    }
    if (!v.gone) {
      s.total += 1;
      if (v.unread) s.unread += 1;
    }
  }

  for (const k of state.knownSources) {
    const s = map.get(k.id);
    if (s) {
      s.name = k.name || s.name;
      s.kind = k.kind;
      s.url = k.url;
      s.avatar = k.avatar;
      s.last_refresh = k.last_refresh;
      s.last_error = k.last_error;
      s.known = true;
      s.raw = k;
    } else {
      map.set(k.id, {
        id: k.id,
        kind: k.kind,
        name: k.name,
        url: k.url,
        avatar: k.avatar,
        last_refresh: k.last_refresh,
        last_error: k.last_error,
        unread: 0,
        total: 0,
        known: true,
        raw: k,
      });
    }
  }

  for (const s of map.values()) {
    if (s.kind === "playlist") {
      s.unread = 0;
      const t = state.playlistTotals[s.id];
      if (t != null) s.total = t;
    }
  }

  const sources = Array.from(map.values());
  const channels = sources
    .filter((s) => s.kind === "channel")
    .sort((a, b) => b.unread - a.unread || a.name.localeCompare(b.name, "zh-CN"));
  const playlists = sources.filter((s) => s.kind === "playlist").sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "zh-CN"));

  return {
    sources,
    channels,
    playlists,
    sourceCount: sources.length,
    updatedSourceCount: sources.filter((s) => s.unread > 0).length,
    unreadTotal: sources.reduce((n, s) => n + s.unread, 0),
  };
}

/** SourceView → Source（派生源也能拿去调 yt_refresh_source / 显示）。 */
export function toSource(s: SourceView): Source {
  return (
    s.raw ?? {
      id: s.id,
      kind: s.kind,
      url: s.url,
      name: s.name,
      avatar: s.avatar,
      added_at: 0,
      last_refresh: s.last_refresh,
      last_error: s.last_error,
    }
  );
}

/** 需要刷新的源：last_refresh 未知（派生源）或超过 30 分钟（P01 #20）。 */
export function staleForManualRefresh(s: SourceView, now: number = nowSec()): boolean {
  return s.last_refresh == null || now - s.last_refresh > 1800;
}

/** 启动静默刷新：只刷「已知 last_refresh」且超过 30 分钟的源（派生源不猜）。 */
export function staleForSilentRefresh(s: SourceView, now: number = nowSec()): boolean {
  return s.last_refresh != null && now - s.last_refresh > 1800;
}

export interface ViewMeta {
  /** stage 头标题（顶栏已改成在播面包屑，不再读 title/meta） */
  title: string;
  /** 视图计数（保留：设置 / 调试 / 后续 stage 副标用） */
  meta: string;
  /** stage 头副标（排序说明） */
  subtitle: string;
}

export function selectViewMeta(state: AppState, rail: RailModel): ViewMeta {
  const src = state.srcId ? rail.sources.find((s) => s.id === state.srcId) : undefined;
  switch (state.view) {
    case "history":
      return { title: "历史", meta: `${state.historyTotal} 条记录`, subtitle: "按观看时间倒序" };
    case "favorites":
      return { title: "收藏", meta: `${state.favTotal} 条收藏`, subtitle: "按收藏时间倒序" };
    case "channel": {
      const name = src?.name ?? "频道";
      const unread = src?.unread ?? 0;
      return {
        title: name,
        meta: unread > 0 ? `${unread} 个未读 · 共 ${state.stage.total} 条` : `共 ${state.stage.total} 条`,
        subtitle: unread > 0 ? `按发布时间 · 该频道 ${unread} 个未读` : "按发布时间 · 全部已读",
      };
    }
    case "playlist": {
      const name = src?.name ?? "播放列表";
      return { title: name, meta: `共 ${state.stage.total} 条`, subtitle: "按播放列表顺序 · 不计未读" };
    }
    case "inbox":
    default: {
      const unread = rail.unreadTotal;
      const updated = rail.updatedSourceCount;
      return {
        title: "全部更新",
        meta: unread > 0 ? `${unread} 个新视频` : "没有未读",
        subtitle:
          updated > 0
            ? `按发布时间 · ${updated} 个源有新视频`
            : rail.sourceCount > 0
              ? "按发布时间 · 所有源都已读完"
              : "按发布时间 · 还没有订阅源",
      };
    }
  }
}

/** 当前视图的筛选条件（给 yt_list_videos 用，供文案/调试）。 */
export function viewFilterLabel(view: ViewKind, unreadOnly: boolean): string {
  return view === "inbox" ? (unreadOnly ? "只看未读" : "全部") : "";
}

/** 播放位置写回行进度条（历史视图）。 */
export function rowProgress(row: StageRow): number {
  const dur = row.hist_dur && row.hist_dur > 0 ? row.hist_dur : row.video.dur;
  if (!dur || dur <= 0) return 0;
  return Math.min(1, Math.max(0, (row.watched_s ?? 0) / dur));
}
