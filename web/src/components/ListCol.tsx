// ListCol：四栏壳第二栏 —— 小丑鱼式 list 清单（§25 / §26 拍板）
//   · 左轨点什么，这一栏就换成什么清单：首页/搜索 → 继续观看；订阅 → 频道清单；历史 → 历史清单；
//     收藏 → 收藏清单；稍后看 → 稍后看清单；频道页 → 该频道视频清单
//   · 平台已登录（B站 / 抖音 · P4）：订阅 = 关注清单（B站点 UP 主 → 空间投稿，抖音点关注 → 频道视频）、
//     收藏 = 收藏夹 → 夹内视频、稍后看 / 历史 = 账号云列表（state.plist，actions.platListEnsure 拉取）；未登录保留本机 / 匿名提示
//   · v1.9：栏目行 chips（首页三平台，需求 5）/ 锁定图标（需求 4）/ 本机 list + 刷新（需求 7）/
//     稍后看未看完·已看完 + 全部清理（需求 11）/ 关注频道头像（需求 6）/ 下拉自动加载更多（需求 1）
//   · 列宽由 App 持有（220–460 可拖，默认 300，双击复位）；本组件只画拖动柄
import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type UIEvent } from "react";
import { useStore } from "../store/store";
import { selectRail } from "../store/selectors";
import { listModeOf, PLATFORM_LABEL, vidInPlatform, type ListColMode } from "../store/state";
import { BILI_CHIPS, BILI_RIDS, DY_CHIPS, YT_CHIPS } from "../core/chips";
import { Icon, type IconName } from "./Icon";
import { Thumb } from "./FeedGrid";
import { fmtCount, fmtDur, hash32, imgSrc } from "../core/format";
import { lookupVid } from "../core/vidmeta";
import type { FeedVideo, LibraryKind } from "../core/types";

export interface ListColProps {
  width: number;
  onResizeStart: (e: ReactPointerEvent<HTMLElement>) => void;
  onReset: () => void;
  onResizeBy: (delta: number) => void;
  min: number;
  max: number;
}

interface Row {
  key: string;
  vid: string;
  title: string;
  channel: string;
  dur: number;
  live?: boolean;
  thumb?: string;
  pct?: number;
  meta: string;
  at?: number;
}

interface Group {
  name: string;
  rows: Row[];
}

/** 台标首字块的配色（只走语义 token；按名称哈希循环） */
const CH_COLORS = [
  "var(--color-brand)",
  "var(--color-ok)",
  "var(--color-warn)",
  "var(--color-ink-2)",
  "var(--color-brand-from)",
  "var(--color-brand-to)",
];

function chanColor(name: string): string {
  return CH_COLORS[hash32(name) % CH_COLORS.length];
}

function initials(name: string): string {
  const t = name.trim();
  if (!t) return "?";
  return t.slice(0, 2);
}

/** 频道头像：有图标画图标 → 有头像 URL 画图片（加载失败回落首字色块）→ 首字色块 */
function ChanAv({ name, face, icon }: { name: string; face?: string; icon?: IconName }): ReactElement {
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setBad(false);
  }, [face]);
  const src = face ? imgSrc(face) : "";
  if (icon) {
    return (
      <span className="l-av" style={{ ["--l-av-c" as string]: "var(--color-ink-2)" }} aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
    );
  }
  return (
    <span className="l-av" style={{ ["--l-av-c" as string]: chanColor(name) }} aria-hidden="true">
      {src && !bad ? (
        <img className="l-av-img" src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}

function startOfDay(sec: number): number {
  const d = new Date(sec * 1000);
  d.setHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

function dayBucket(at: number, now: number): string {
  if (!at) return "更早";
  const today = startOfDay(now);
  if (at >= today) return "今天";
  if (at >= today - 86400) return "昨天";
  return "更早";
}

/** 按 今天 / 昨天 / 更早 分组（保持输入顺序） */
function groupByDay(rows: Row[], now: number): Group[] {
  const order = ["今天", "昨天", "更早"];
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const k = dayBucket(r.at ?? 0, now);
    const arr = map.get(k);
    if (arr) arr.push(r);
    else map.set(k, [r]);
  }
  return order.filter((k) => (map.get(k)?.length ?? 0) > 0).map((k) => ({ name: k, rows: map.get(k) ?? [] }));
}

/** 补齐标题 / 频道 / 时长 / 封面：library 缺省（B站 / 抖音 / 已删视频）时读本机元数据缓存 */
function fillInfo(
  vid: string,
  v: { title?: string; channel?: string; dur?: number; thumb?: string | null; live?: boolean } | undefined,
): { title: string; channel: string; dur: number; thumb?: string; live?: boolean } {
  const m = lookupVid(vid);
  const title = (v?.title && v.title !== vid ? v.title : "") || m?.title || v?.title || vid;
  const channel = v?.channel || m?.channel || "";
  const dur = v?.dur || m?.dur || 0;
  const thumb = v?.thumb || m?.thumb || undefined;
  return { title, channel, dur, thumb, live: v?.live };
}

function pctOf(watched: number | undefined | null, dur: number | undefined | null): number {
  if (!dur || dur <= 0 || watched == null || watched <= 0) return 0;
  return Math.min(100, Math.round((watched / dur) * 100));
}

/** 稍后观看看完判据：进度 ≥ 95 视为已看完（缺省进度算未看完） */
function isFinished(pct: number | undefined): boolean {
  return (pct ?? 0) >= 95;
}

export function ListCol({ width, onResizeStart, onReset, onResizeBy, min, max }: ListColProps) {
  const { state, actions } = useStore();
  const { ui, auth, stage, lib, subs, ytchannel, nowTick, play, historyItems, catalog, knownSources, playlistTotals, platAuth, plist } = state;
  /** 当前平台是否已登录（B站 / 抖音 各自独立；YouTube 走下面的 logged） */
  const platLogged = (p: typeof ui.platform): boolean =>
    p === "bili" ? platAuth.bili.logged_in && !!platAuth.bili.account : p === "douyin" ? platAuth.dy.logged_in && !!platAuth.dy.account : false;

  /* 需求 4：第二栏锁定 —— 锁定时钉住当时的清单模式 / 平台 / 视图 / 源（点第一栏不再切换） */
  const derivedMode: ListColMode = listModeOf(ui.page, state.view);
  const pinned = ui.lcolLocked && ui.lcolPin ? ui.lcolPin : null;
  const mode: ListColMode = pinned ? pinned.mode : derivedMode;
  const platform = pinned ? pinned.platform : ui.platform;
  const view = pinned ? pinned.view : state.view;
  const srcId = pinned ? pinned.srcId : state.srcId;
  const ytP = platform === "youtube";
  const logged = ytP && auth.logged_in;
  const pLogged = platLogged(platform);
  /** 历史 / 收藏 / 稍后看：「本机 list」开关生效（YouTube 稍后看只有账号，不适用本机切换） */
  const showLocal = ui.localList && (mode === "history" || mode === "favorites" || (mode === "watchlater" && !ytP));
  const [q, setQ] = useState("");

  useEffect(() => {
    setQ("");
  }, [mode, platform]);

  /* 「继续观看」清单：进入首页 / 切平台 / 换片 时顺手刷新历史前 100 条（refreshCounts 已带上 items） */
  useEffect(() => {
    if (mode === "continue") void actions.refreshCounts();
  }, [mode, platform, play.vid, actions]);

  /* 平台已登录（B站 / 抖音）：第二栏对应视图拉账号云列表（关注 / 收藏夹 / 稍后看 / 历史） */
  useEffect(() => {
    if (!pLogged) return;
    if (mode !== "subs" && mode !== "favorites" && mode !== "watchlater" && mode !== "history") return;
    if (showLocal) return;
    void actions.platListEnsure(mode, false, platform);
  }, [mode, platform, pLogged, showLocal, actions]);

  /* 「本机 list」打开时：本机历史 / 本机收藏 / 本机稍后看 重读 stage（本机记录） */
  useEffect(() => {
    if (!showLocal) return;
    void actions.refreshStage({ view: mode, platform });
  }, [mode, platform, showLocal, actions]);

  /* YouTube 订阅频道：头像补抓（订阅 tab 不带头像 → 首次见到时用频道页补一次并缓存） */
  useEffect(() => {
    if (platform !== "youtube" || !logged || mode !== "subs") return;
    const ids = subs.channels.map((c) => c.id).filter((id) => id && !state.ytFaces[id]);
    if (ids.length > 0) void actions.ensureYtFaces(ids);
  }, [platform, logged, mode, subs.channels, state.ytFaces, actions]);

  /* 观看列表实时更新（需求 7）：换片 / 播放状态变化时重读当前清单 */
  useEffect(() => {
    if (mode !== "history" && mode !== "favorites" && mode !== "watchlater") return;
    if (!showLocal && pLogged) {
      // 账号云列表：静默重拉当前清单（loadPlatList 同 key 已加载时不重复请求）
      void actions.platListEnsure(mode, false, platform);
      return;
    }
    if (mode === "history" || mode === "favorites") void actions.refreshStage({ view: mode, platform });
  }, [mode, platform, play.vid, play.phase, showLocal, pLogged, actions]);

  const rail = useMemo(
    () => selectRail({ catalog, knownSources, playlistTotals }),
    [catalog, knownSources, playlistTotals],
  );

  /* ── 视频行数据 ── */
  const contRows: Row[] = useMemo(
    () =>
      historyItems
        .filter((it) => vidInPlatform(it.vid, platform))
        .map((it) => {
          const info = fillInfo(it.vid, it.video);
          const dur = it.dur || info.dur;
          const pct = pctOf(it.watched_s, dur);
          return {
            key: it.vid,
            vid: it.vid,
            ...info,
            dur,
            pct,
            at: it.at,
            meta: `${info.channel || "未知频道"}${pct > 0 ? ` · 已看 ${pct}%` : ""}`,
          };
        })
        .filter((r) => (r.pct ?? 0) >= 1 && (r.pct ?? 0) < 95)
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    [historyItems, platform],
  );

  const libKind: LibraryKind | null =
    mode === "history" ? "history" : mode === "favorites" ? "liked" : mode === "watchlater" ? "watch_later" : null;
  const useLib = !showLocal && logged && libKind !== null && lib.kind === libKind && (lib.loaded || lib.loading);

  const stageRows: Row[] = useMemo(
    () =>
      stage.rows
        .filter((r) => vidInPlatform(r.video.vid, platform))
        .map((r) => {
          const info = fillInfo(r.video.vid, r.video);
          const dur = r.video.dur || r.hist_dur || info.dur;
          const pct = mode === "history" ? pctOf(r.watched_s, r.hist_dur || dur) : 0;
          return {
            key: r.video.vid,
            vid: r.video.vid,
            ...info,
            dur,
            pct: pct > 0 ? pct : undefined,
            at: r.at,
            meta: `${info.channel || ""}${pct > 0 && pct < 100 ? ` · 已看 ${pct}%` : ""}`,
          };
        }),
    [stage.rows, platform, mode],
  );

  const libRows: Row[] = useMemo(
    () =>
      lib.items.map((it) => {
        const pct = it.progress && it.progress > 0 ? Math.min(100, Math.round(it.progress)) : 0;
        return {
          key: it.vid,
          vid: it.vid,
          title: it.title,
          channel: it.channel,
          dur: it.dur,
          live: it.live,
          thumb: it.thumb || undefined,
          pct: pct > 0 ? pct : undefined,
          meta: `${it.channel}${pct > 0 && pct < 100 ? ` · 已看 ${pct}%` : ""}`,
        };
      }),
    [lib.items],
  );

  /* 平台云列表（B站 / 抖音 登录后）→ 视频行：带 progress，B站历史另带 watched_at（按天分组） */
  const plRows: Row[] = useMemo(
    () =>
      (plist.items as (FeedVideo & { watched_at?: number })[]).map((it) => {
        const pct = it.progress && it.progress > 0 ? Math.min(100, Math.round(it.progress)) : 0;
        return {
          key: it.vid,
          vid: it.vid,
          title: it.title,
          channel: it.channel,
          dur: it.dur,
          live: it.live,
          thumb: it.thumb || undefined,
          pct: pct > 0 ? pct : undefined,
          at: it.watched_at ?? 0,
          meta: `${it.channel}${pct > 0 && pct < 100 ? ` · 已看 ${pct}%` : ""}`,
        };
      }),
    [plist.items],
  );

  /** 当前视图是否展示平台云列表（plist.key 必须属于当前平台 × 当前视图，避免切换瞬间串列表） */
  const plKeys: string[] =
    mode === "subs"
      ? platform === "bili"
        ? ["bili_followings", "bili_user_videos"]
        : ["dy_following", "dy_user_videos"]
      : mode === "favorites"
        ? platform === "bili"
          ? ["bili_fav_folders", "bili_fav_videos"]
          : ["dy_collections"]
        : mode === "watchlater"
          ? [platform === "bili" ? "bili_watch_later" : "dy_watch_later"]
          : mode === "history"
            ? [platform === "bili" ? "bili_history" : "dy_history"]
            : [];
  const usePl = !showLocal && pLogged && plKeys.includes(plist.key);

  const chanRows: Row[] = useMemo(
    () =>
      ytchannel.items.map((it) => ({
        key: it.vid,
        vid: it.vid,
        title: it.title,
        channel: it.channel,
        dur: it.dur,
        live: it.live,
        thumb: it.thumb || undefined,
        meta: `${it.channel}${it.dur > 0 ? ` · ${fmtDur(it.dur)}` : ""}`,
      })),
    [ytchannel.items],
  );

  const fq = q.trim().toLowerCase();
  const matchQ = (r: Row): boolean => !fq || r.title.toLowerCase().includes(fq) || r.channel.toLowerCase().includes(fq);
  const matchName = (s: string): boolean => !fq || s.toLowerCase().includes(fq);
  /** 稍后观看筛选（需求 11）：全部 / 未看完 / 已看完 */
  const wlOk = (r: Row): boolean => {
    if (ui.wlFilter === "all") return true;
    return ui.wlFilter === "finished" ? isFinished(r.pct) : !isFinished(r.pct);
  };

  const activeVid = play.vid && play.phase !== "idle" && play.phase !== "error" ? play.vid : null;

  const playRow = (r: Row): void => {
    void actions.playVideo({ vid: r.vid, title: r.title, channel: r.channel, dur: r.dur });
  };

  /* 需求 1：下拉自动加载更多（接近底部 ~140px 且还有下一页/未在加载） */
  const onListScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight > 140) return;
    if (usePl) {
      if (plist.hasMore && !plist.loadingMore && !plist.loading) void actions.platListMore();
      return;
    }
    if (useLib) {
      if (lib.cursor && !lib.loadingMore && !lib.loading) void actions.libMore();
      return;
    }
    if (mode === "channel") {
      if (ytchannel.cursor && !ytchannel.loadingMore && !ytchannel.loading) void actions.channelMore();
    }
  };

  /* ── 行渲染 ── */
  const vidRow = (r: Row): ReactElement => {
    const on = activeVid === r.vid;
    return (
      <button
        key={r.key}
        type="button"
        className={`litem vid${on ? " on" : ""}`}
        onClick={() => playRow(r)}
        title={r.title}
      >
        <span className="l-th">
          <Thumb vid={r.vid} dur={r.dur} live={r.live} thumb={r.thumb} />
          {on ? (
            <span className="l-eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : null}
        </span>
        <span className="l-tx">
          <span className="l-nm two">{r.title}</span>
          <span className="l-meta">{r.meta}</span>
          {r.pct && r.pct > 0 ? (
            <span className="l-prog" aria-hidden="true">
              <i style={{ width: `${Math.min(100, r.pct)}%` }} />
            </span>
          ) : null}
        </span>
      </button>
    );
  };

  const chanRow = (opts: {
    key: string;
    name: string;
    meta: string;
    on: boolean;
    onClick?: () => void;
    live?: boolean;
    star?: boolean;
    badge?: number;
    icon?: IconName;
    face?: string;
    onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
  }): ReactElement => (
    <button
      key={opts.key}
      type="button"
      className={`litem${opts.on ? " on" : ""}${opts.live ? " has-live" : ""}`}
      onClick={opts.onClick}
      onContextMenu={opts.onContextMenu}
      disabled={!opts.onClick}
      title={opts.name}
    >
      <ChanAv name={opts.name} face={opts.face} icon={opts.icon} />
      <span className="l-tx l-item-sp">
        <span className="l-nm">{opts.name}</span>
        <span className="l-meta">{opts.meta}</span>
      </span>
      {opts.live ? <span className="l-live">Live</span> : null}
      {opts.badge && opts.badge > 0 ? <span className="l-cnt">{opts.badge}</span> : null}
      {opts.star !== undefined ? (
        <span className={`l-star${opts.star ? "" : " off"}`} aria-hidden="true">
          <Icon name={opts.star ? "starFill" : "star"} size={13} />
        </span>
      ) : null}
    </button>
  );

  const groupEl = (g: Group, rows: Row[]): ReactElement => (
    <div className="lgrp" key={g.name}>
      <div className="lgrp-hd">
        <i className="lgrp-bar" aria-hidden="true" />
        <span>{g.name}</span>
        <span className="lgrp-n">{rows.length}</span>
      </div>
      {rows.map(vidRow)}
    </div>
  );

  const empty = (title: string, sub: string, action?: { label: string; onClick: () => void }): ReactElement => (
    <div className="lempty">
      <b>{title}</b>
      <span>{sub}</span>
      {action ? (
        <button type="button" className="btn btn-sm" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </div>
  );

  const skel = (n: number): ReactElement => (
    <>
      {Array.from({ length: n }, (_, i) => (
        <span className="lskel" key={i} aria-hidden="true" />
      ))}
    </>
  );

  /** 平台云列表「加载更多」行（hasMore 才出现；loadingMore 时禁用；下拉到底也会自动加载） */
  const moreRow = (loadingMore: boolean, hasMore: boolean, onMore: () => void): ReactElement | null =>
    !hasMore ? null : (
      <button type="button" className="btn btn-sm lmore" disabled={loadingMore} aria-busy={loadingMore} onClick={onMore}>
        {loadingMore ? "加载中…" : "加载更多"}
      </button>
    );

  /* ── 各模式的头 / 体 / 脚 ── */
  let title = "清单";
  let count = "";
  let headBtns: ReactElement | null = null;
  let searchPh = "";
  let foot = "";
  let footRight = "";
  let body: ReactNode = null;

  if (mode === "continue") {
    const rows = contRows.filter(matchQ);
    title = "继续观看";
    count = rows.length > 0 ? `${rows.length} 个在追` : "";
    searchPh = "搜索继续观看";
    headBtns = (
      <button type="button" className="lh-btn" aria-label="刷新继续观看" title="刷新" onClick={() => void actions.refreshCounts()}>
        <Icon name="refresh" size={16} />
      </button>
    );
    foot = "看过一半的视频会留在这里";
    footRight = `${PLATFORM_LABEL[platform]} · 仅本机记录`;
    body =
      rows.length === 0 ? (
        empty(
          "还没有在追的视频",
          `看过的 ${PLATFORM_LABEL[platform]} 视频，看到一半再回来就会出现在这里`,
          { label: "去首页逛逛", onClick: () => actions.openHome() },
        )
      ) : (
        groupByDay(rows, nowTick).map((g) => groupEl(g, g.rows))
      );
  } else if (mode === "channel") {
    const rows = chanRows.filter(matchQ);
    title = ytchannel.data?.name ?? "频道";
    count = rows.length > 0 ? `${rows.length} 个视频` : "";
    searchPh = "搜索频道视频";
    foot = "该频道已加载的视频";
    footRight = "";
    body =
      rows.length === 0 ? (
        ytchannel.loading ? skel(6) : empty("这里还没有视频", "在频道页加载更多后，会出现在这份清单里")
      ) : (
        rows.map(vidRow)
      );
  } else if (mode === "subs") {
    if (!ytP && !pLogged) {
      const label = PLATFORM_LABEL[platform];
      title = "订阅";
      count = "";
      foot = `${label} · 独立用户体系`;
      body = empty(
        `登录 ${label} 后同步关注列表`,
        `${label} 的关注列表需要登录后在账号里查看；现在可匿名浏览推荐 / 热门 / 搜索。`,
        { label: "去账号登录", onClick: () => actions.openSettings("account") },
      );
    } else if (!ytP && pLogged) {
      const label = PLATFORM_LABEL[platform];
      const inSpace = plist.key === "bili_user_videos" || plist.key === "dy_user_videos";
      const chans = plist.channels.filter((c) => matchName(c.name));
      const rows = plRows.filter(matchQ);
      if (inSpace) {
        /* B 站 UP 空间 / 抖音频道视频（需求 2：点关注频道 → 第三栏显示该频道视频列表） */
        title = plist.midName || (platform === "bili" ? "UP 主空间" : "频道视频");
        count = rows.length > 0 ? `${rows.length} 个视频` : "";
        searchPh = platform === "bili" ? "搜索空间视频" : "搜索频道视频";
        foot = platform === "bili" ? "关注 UP 主 · 空间投稿" : "关注频道 · 频道视频";
        footRight = plist.items.length > 0 ? `已加载 ${plist.items.length} 条` : "";
        body = (
          <>
            {chanRow({ key: "__back__", name: "全部关注", meta: "返回关注列表", on: false, onClick: () => void actions.platBack(), icon: "arrowLeft" })}
            {plist.loading && rows.length === 0
              ? skel(6)
              : rows.length === 0
                ? empty(
                    platform === "bili" ? "这个空间还没有可播放的投稿" : "这个频道还没有可播放的视频",
                    platform === "bili" ? "投稿为空或未公开，可以返回关注列表看看别的 UP 主" : "频道暂未公开视频，可以返回关注列表看看别的频道",
                  )
                : rows.map(vidRow)}
            {moreRow(plist.loadingMore, plist.hasMore, () => void actions.platListMore())}
          </>
        );
      } else {
        title = "订阅";
        count =
          plist.channels.length > 0
            ? `${plist.channels.length}${plist.total > 0 ? ` / 共 ${plist.total}` : ""} 个关注`
            : "";
        searchPh = "搜索关注";
        headBtns = (
          <button type="button" className="lh-btn" aria-label="刷新关注列表" title="刷新关注列表" onClick={() => void actions.platListEnsure("subs", true, platform)}>
            <Icon name="refresh" size={16} />
          </button>
        );
        foot =
          plist.total > 0
            ? `已加载 ${plist.channels.length} / 共 ${plist.total} 个关注`
            : `${plist.channels.length} 个关注`;
        footRight = platform === "bili" ? "B 站账号同步 · 点 UP 主看投稿" : "抖音账号同步 · 点频道看视频";
        body =
          plist.loading && plist.channels.length === 0 ? (
            skel(6)
          ) : plist.channels.length === 0 ? (
            empty(
              `还没有关注任何${platform === "bili" ? " UP 主" : "人"}`,
              `在 ${label} 里关注后，这里会列出关注清单（账号同步）`,
              { label: "刷新", onClick: () => void actions.platListEnsure("subs", true, platform) },
            )
          ) : (
            <>
              {chans.map((c) =>
                chanRow({
                  key: c.id,
                  name: c.name,
                  face: c.face || "",
                  meta:
                    platform === "bili"
                      ? c.sign || "B 站 UP 主 · 点击查看空间投稿"
                      : c.handle || c.fans
                        ? `${c.handle ? `@${c.handle}` : ""}${c.fans ? ` · ${fmtCount(c.fans)} 粉丝` : ""}`
                        : "抖音用户 · 点击查看频道视频",
                  on: false,
                  onClick: () => void actions.platPickUser(c.id, c.name),
                }),
              )}
              {moreRow(plist.loadingMore, plist.hasMore, () => void actions.platListMore())}
              {fq && chans.length === 0 ? empty("没有匹配的关注", "换个关键词试试") : null}
            </>
          );
      }
    } else if (logged) {
      const chans = subs.channels.filter((c) => matchName(c.name));
      title = "订阅";
      count = subs.channels.length > 0 ? `${subs.channels.length} 个频道` : "";
      searchPh = "搜索订阅频道";
      headBtns = (
        <button
          type="button"
          className="lh-btn"
          aria-label="刷新订阅动态"
          title="刷新订阅动态"
          onClick={() => actions.loadSubs(subs.params, subs.channelId)}
        >
          <Icon name="refresh" size={16} />
        </button>
      );
      foot = `${subs.channels.length} 个频道`;
      footRight = subs.items.length > 0 ? `已加载 ${subs.items.length} 条动态` : "";
      body =
        subs.channels.length === 0 ? (
          subs.loading ? (
            skel(6)
          ) : (
            empty("还没有订阅频道", "从 YouTube 账号导入你已订阅的频道，这里会列出全部频道", {
              label: "导入订阅",
              onClick: () => void actions.importSubs(),
            })
          )
        ) : (
          <>
            {chanRow({
              key: "__all__",
              name: "全部订阅",
              meta: "所有频道的最新上传，按时间混排",
              on: subs.channelId === "",
              onClick: () => actions.subsPick("", ""),
              star: true,
              icon: "inbox",
            })}
            {chans.map((c) =>
              chanRow({
                key: c.id,
                name: c.name,
                face: state.ytFaces[c.id] ?? "",
                meta: "订阅频道",
                on: subs.channelId === c.id,
                onClick: () => actions.subsPick(c.params, c.id),
                star: true,
              }),
            )}
          </>
        );
    } else {
      const srcs = rail.sources.filter((s) => matchName(s.name));
      const chans = srcs.filter((s) => s.kind === "channel");
      const pls = srcs.filter((s) => s.kind === "playlist");
      title = "订阅";
      count = rail.sourceCount > 0 ? `${rail.sourceCount} 个源` : "";
      searchPh = "筛选订阅频道";
      headBtns = (
        <button type="button" className="lh-btn" aria-label="添加订阅源" title="添加订阅源" onClick={() => actions.openAddSource()}>
          <Icon name="plus" size={16} />
        </button>
      );
      foot = `${rail.sourceCount} 个源`;
      footRight = rail.unreadTotal > 0 ? `${rail.unreadTotal} 个新视频` : "已全部读完";
      body =
        rail.sources.length === 0 ? (
          empty("还没有订阅源", "添加频道 / 播放列表链接；登录 YouTube 后可一键导入账号订阅", {
            label: "添加订阅源",
            onClick: () => actions.openAddSource(),
          })
        ) : (
          <>
            {chanRow({
              key: "__all__",
              name: "全部更新",
              meta: rail.unreadTotal > 0 ? `${rail.unreadTotal} 个新视频` : "没有未读",
              on: view === "inbox" && srcId === null,
              onClick: () => actions.selectView("inbox"),
              star: true,
              icon: "inbox",
              badge: rail.unreadTotal,
            })}
            {chans.map((s) =>
              chanRow({
                key: s.id,
                name: s.name,
                meta: s.unread > 0 ? `${s.unread} 个新 · 共 ${s.total} 条` : `共 ${s.total} 条`,
                on: srcId === s.id,
                onClick: () => actions.selectView("channel", s.id),
                star: true,
                badge: s.unread,
              }),
            )}
            {pls.length > 0 ? <div className="lgrp-hd"><i className="lgrp-bar" aria-hidden="true" /><span>播放列表</span><span className="lgrp-n">{pls.length}</span></div> : null}
            {pls.map((s) =>
              chanRow({
                key: s.id,
                name: s.name,
                meta: `共 ${s.total} 条`,
                on: srcId === s.id,
                onClick: () => actions.selectView("playlist", s.id),
                star: true,
                icon: "list",
              }),
            )}
            {fq && chans.length === 0 && pls.length === 0 ? empty("没有匹配的订阅源", "换个关键词试试") : null}
          </>
        );
    }
  } else if (mode === "watchlater" && ytP && !logged) {
    title = "稍后看";
    searchPh = "搜索稍后看";
    foot = "YouTube · 账号稍后观看";
    body = empty("登录后查看稍后观看", "YouTube 的「稍后观看」在账号里；B站 / 抖音 的稍后看在本机各自独立。", {
      label: "去登录",
      onClick: () => actions.openSettings("account"),
    });
  } else if (usePl) {
    /* 平台云列表（B站 / 抖音 已登录）：收藏（收藏夹 → 夹内视频）/ 历史 / 稍后看 */
    const label = PLATFORM_LABEL[platform];
    const rows = plRows.filter(matchQ).filter((r) => (mode === "watchlater" ? wlOk(r) : true));
    if (mode === "history") {
      const hasAt = rows.some((r) => (r.at ?? 0) > 0);
      title = "历史";
      count = rows.length > 0 ? `${rows.length} 条` : "";
      searchPh = "搜索历史";
      foot = "按观看时间排序";
      footRight = `${label} · 账号同步`;
      body =
        plist.loading && rows.length === 0 ? (
          skel(7)
        ) : rows.length === 0 ? (
          empty(`还没有 ${label} 观看记录`, "在账号里看过的视频会同步到这里，方便接着看", {
            label: "回首页逛逛",
            onClick: () => actions.openHome(),
          })
        ) : (
          <>
            {hasAt ? groupByDay(rows, nowTick).map((g) => groupEl(g, g.rows)) : rows.map(vidRow)}
            {moreRow(plist.loadingMore, plist.hasMore, () => void actions.platListMore())}
          </>
        );
    } else if (mode === "favorites" && platform === "bili" && plist.key !== "bili_fav_videos") {
      /* B 站：收藏夹（文件夹）清单；点进去才加载夹内视频 */
      const folders = plist.folders.filter((f) => matchName(f.name));
      title = "收藏";
      count = folders.length > 0 ? `${folders.length} 个收藏夹` : "";
      searchPh = "搜索收藏夹";
      foot = "B 站账号同步 · 点收藏夹看夹内视频";
      footRight = plist.folders.length > 0 ? `共 ${plist.folders.reduce((n, f) => n + f.count, 0)} 个视频` : "";
      body =
        plist.loading && plist.folders.length === 0 ? (
          skel(5)
        ) : plist.folders.length === 0 ? (
          empty("还没有收藏夹", "在 B 站收藏视频后，收藏夹会同步到这里", {
            label: "回首页逛逛",
            onClick: () => actions.openHome(),
          })
        ) : (
          <>
            {folders.map((f) =>
              chanRow({
                key: f.id,
                name: f.name,
                meta: `${f.count} 个视频 · 点开查看`,
                on: false,
                onClick: () => void actions.platPickFolder(f.id, f.name),
                icon: "star",
                badge: f.count,
              }),
            )}
            {fq && folders.length === 0 ? empty("没有匹配的收藏夹", "换个关键词试试") : null}
          </>
        );
    } else if (mode === "favorites") {
      const inFolder = platform === "bili" && plist.key === "bili_fav_videos";
      title = inFolder ? plist.folderName || "收藏夹" : "收藏";
      count = rows.length > 0 ? `${rows.length} 个视频` : "";
      searchPh = "搜索收藏";
      foot = inFolder ? "B 站收藏夹 · 夹内视频" : `${label} · 账号同步`;
      footRight = plist.items.length > 0 ? `已加载 ${plist.items.length} 条` : "";
      body = (
        <>
          {inFolder
            ? chanRow({ key: "__back__", name: "全部收藏夹", meta: "返回收藏夹列表", on: false, onClick: () => void actions.platBack(), icon: "arrowLeft" })
            : null}
          {plist.loading && rows.length === 0
            ? skel(7)
            : rows.length === 0
              ? empty(
                  inFolder ? "这个收藏夹是空的" : `还没有 ${label} 收藏`,
                  inFolder ? "收藏夹里还没有可播放的视频" : "在收藏夹里收藏视频后，会同步到这里",
                  { label: "回首页逛逛", onClick: () => actions.openHome() },
                )
              : rows.map(vidRow)}
          {moreRow(plist.loadingMore, plist.hasMore, () => void actions.platListMore())}
        </>
      );
    } else {
      /* 稍后看（B站 / 抖音 账号同步，带观看进度 + 未看完/已看完筛选） */
      title = platform === "bili" ? "稍后观看" : `${label} 稍后看`;
      count = rows.length > 0 ? `${rows.length} 条` : "";
      searchPh = "搜索稍后看";
      foot = `${label} · 账号同步`;
      footRight = plist.items.length > 0 ? `已加载 ${plist.items.length} 条` : "";
      body =
        plist.loading && plist.items.length === 0 ? (
          skel(6)
        ) : rows.length === 0 ? (
          empty(
            plist.items.length === 0 ? "稍后看是空的" : ui.wlFilter === "finished" ? "还没有已看完的稍后看" : "还没有未看完的稍后看",
            "在账号里加入稍后看后，会同步到这里，随时接着看",
            { label: "回首页逛逛", onClick: () => actions.openHome() },
          )
        ) : (
          <>
            {rows.map(vidRow)}
            {moreRow(plist.loadingMore, plist.hasMore, () => void actions.platListMore())}
          </>
        );
    }
  } else {
    /* history / favorites / watchlater（非 YouTube 未登录 / 本机 list） */
    const baseRows =
      mode === "watchlater" && !ytP
        ? stageRows.filter((r) => vidInPlatform(r.vid, platform))
        : mode === "history" && showLocal
          ? stageRows
          : useLib
            ? libRows
            : stageRows;
    const rows = baseRows.filter(matchQ).filter((r) => (mode === "watchlater" ? wlOk(r) : true));
    const loading = useLib ? lib.loading : stage.loading;
    if (mode === "history") {
      title = "历史";
      count = rows.length > 0 ? `${rows.length} 条` : "";
      searchPh = "搜索历史";
      foot = "按观看时间排序";
      footRight = `${PLATFORM_LABEL[platform]} · 仅本机记录`;
      body =
        loading && rows.length === 0 ? (
          skel(7)
        ) : rows.length === 0 ? (
          empty(`还没有 ${PLATFORM_LABEL[platform]} 观看记录`, "看过的视频会出现在这里，方便接着看", {
            label: "回首页逛逛",
            onClick: () => actions.openHome(),
          })
        ) : (
          groupByDay(rows, nowTick).map((g) => {
            const gr = g.rows.filter(matchQ);
            return gr.length > 0 ? groupEl(g, gr) : null;
          })
        );
    } else if (mode === "favorites") {
      title = "收藏";
      count = rows.length > 0 ? `${rows.length} 个视频` : "";
      searchPh = "搜索收藏";
      foot = "按收藏时间排序";
      footRight = logged ? "YouTube 账号点赞" : `${PLATFORM_LABEL[platform]} · 存在本机`;
      body =
        loading && rows.length === 0 ? (
          skel(7)
        ) : rows.length === 0 ? (
          empty(`还没有 ${PLATFORM_LABEL[platform]} 收藏`, "在观看页点「收藏」，视频就会出现在这份清单里", {
            label: "去首页逛逛",
            onClick: () => actions.openHome(),
          })
        ) : (
          rows.map(vidRow)
        );
    } else {
      title = ytP ? "稍后观看" : `${PLATFORM_LABEL[platform]} 稍后看`;
      count = rows.length > 0 ? `${rows.length} 条` : "";
      searchPh = "搜索稍后看";
      foot = ytP ? "YouTube · 来自账号" : showLocal ? "本机 list · 按平台独立保存" : "仅本机 · 按平台独立保存";
      footRight = logged && !showLocal ? "账号同步" : "";
      body =
        loading && rows.length === 0 ? (
          skel(6)
        ) : rows.length === 0 ? (
          empty(
            ui.wlFilter === "finished" && !loading ? "还没有已看完的稍后看" : ui.wlFilter === "unfinished" && !loading ? "还没有未看完的稍后看" : "稍后看是空的",
            "在观看页点「稍后看」，视频会排进这份清单，随时接着看",
            { label: "去首页逛逛", onClick: () => actions.openHome() },
          )
        ) : (
          rows.map(vidRow)
        );
    }
  }

  const showSearch = !(mode === "continue" && contRows.length === 0) && !(mode === "subs" && !ytP && !pLogged);

  /* ── 需求 5：首页栏目行（第二栏搜索框下） ── */
  let chipsRow: ReactElement | null = null;
  if (!pinned && mode === "continue" && ui.page === "home" && ui.platform === platform) {
    if (platform === "douyin") {
      const d = state.dy;
      chipsRow = (
        <div className="lchips" role="tablist" aria-label="抖音栏目">
          {DY_CHIPS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={d.tab === t.id}
              className={`lchip${d.tab === t.id ? " on" : ""}`}
              onClick={() => actions.setDyTab(t.id)}
            >
              <Icon name={t.icon} size={12} />
              {t.label}
            </button>
          ))}
        </div>
      );
    } else if (platform === "bili") {
      const b = state.bili;
      chipsRow = (
        <>
          <div className="lchips" role="tablist" aria-label="B 站栏目">
            {BILI_CHIPS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={b.tab === t.id}
                className={`lchip${b.tab === t.id ? " on" : ""}`}
                onClick={() => actions.setBiliTab(t.id)}
              >
                <Icon name={t.icon} size={12} />
                {t.label}
              </button>
            ))}
          </div>
          {b.tab === "ranking" ? (
            <div className="lchips lchips-sub" role="group" aria-label="B 站排行分区">
              {BILI_RIDS.map((r) => (
                <button
                  key={r.v}
                  type="button"
                  className={`lchip${b.rid === r.v ? " on" : ""}`}
                  aria-pressed={b.rid === r.v}
                  onClick={() => void actions.biliRid(r.v)}
                >
                  {r.l}
                </button>
              ))}
            </div>
          ) : null}
        </>
      );
    } else {
      chipsRow = (
        <div className="lchips" role="tablist" aria-label="YouTube 栏目">
          {YT_CHIPS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={ui.ytChip === t.id}
              className={`lchip${ui.ytChip === t.id ? " on" : ""}`}
              onClick={() => actions.setYtChip(t.id)}
            >
              <Icon name={t.icon} size={12} />
              {t.label}
            </button>
          ))}
        </div>
      );
    }
  }

  /* ── 需求 7 / 11：历史 · 收藏 · 稍后看 工具行（本机 list + 刷新 + 未看完/已看完 + 全部清理） ── */
  if (mode === "history" || mode === "favorites" || mode === "watchlater") {
    const localAllowed = !(mode === "watchlater" && ytP);
    const isWl = mode === "watchlater";
    /* 稍后看：任何登录 / 匿名状态都有 未看完 / 已看完 + 全部清理（YT 未登录只显示提示，不显示清理） */
    const wlTools = isWl && !(ytP && !logged);
    const tools = (
      <div className="lchips ltools" role="group" aria-label="清单工具">
        {localAllowed ? (
          <button
            type="button"
            className={`lchip${ui.localList ? " on" : ""}`}
            aria-pressed={ui.localList}
            title={ui.localList ? "正在看本机 list（点击切回账号列表）" : "切到本机 list（本机记录）"}
            onClick={() => actions.setLocalList(!ui.localList)}
          >
            <Icon name="history" size={12} />
            本机 list
          </button>
        ) : null}
        <button
          type="button"
          className="lh-btn lh-btn-sm"
          aria-label="刷新列表"
          title="刷新列表"
          onClick={() => void actions.refreshList(mode)}
        >
          <Icon name="refresh" size={15} />
        </button>
        {wlTools ? (
          <>
            <span className="ltool-sep" aria-hidden="true" />
            <button
              type="button"
              className={`lchip${ui.wlFilter === "all" ? " on" : ""}`}
              aria-pressed={ui.wlFilter === "all"}
              onClick={() => actions.setWlFilter("all")}
            >
              全部
            </button>
            <button
              type="button"
              className={`lchip${ui.wlFilter === "unfinished" ? " on" : ""}`}
              aria-pressed={ui.wlFilter === "unfinished"}
              onClick={() => actions.setWlFilter("unfinished")}
            >
              未看完
            </button>
            <button
              type="button"
              className={`lchip${ui.wlFilter === "finished" ? " on" : ""}`}
              aria-pressed={ui.wlFilter === "finished"}
              onClick={() => actions.setWlFilter("finished")}
            >
              已看完
            </button>
            <button
              type="button"
              className="lchip lchip-danger"
              title="全部清理稍后观看（按当前筛选范围）"
              onClick={() => void actions.clearWatchLater()}
            >
              <Icon name="close" size={11} />
              全部清理
            </button>
          </>
        ) : null}
      </div>
    );
    chipsRow = chipsRow ? (
      <>
        {chipsRow}
        {tools}
      </>
    ) : (
      tools
    );
  }

  return (
    <aside className="lcol" aria-label="第二栏清单">
      <div className="lhead">
        <span className="lh-t">{title}</span>
        {count ? <span className="lh-c">{count}</span> : null}
        <span className="lh-sp" />
        {headBtns}
        <button
          type="button"
          className={`lh-btn${ui.lcolLocked ? " on" : ""}`}
          aria-pressed={ui.lcolLocked}
          aria-label={ui.lcolLocked ? "解除第二栏锁定" : "锁定第二栏清单"}
          title={ui.lcolLocked ? "已锁定：点第一栏不再切换本栏清单（点击解除）" : "锁定当前清单：锁定后点第一栏不切换本栏"}
          onClick={() => actions.toggleLcolLock()}
        >
          <Icon name="lock" size={15} />
        </button>
      </div>

      {showSearch ? (
        <div className="lsearch">
          <Icon name="search" size={15} />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPh}
            aria-label={searchPh}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                if (q) setQ("");
                else (e.target as HTMLInputElement).blur();
              }
            }}
          />
          {q ? (
            <button type="button" className="lh-btn" style={{ width: 24, height: 24 }} aria-label="清除筛选" title="清除筛选" onClick={() => setQ("")}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
      ) : null}

      {chipsRow}

      <div className="llist" onScroll={onListScroll}>
        {body}
      </div>

      <div className="lfoot">
        <span className="lf-t">{foot}</span>
        <span className="lf-sp" />
        <span>{footRight}</span>
      </div>

      <button
        type="button"
        className="lcol-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整清单列宽"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        title="拖动调整清单列宽（220–460，双击复位 300）"
        onPointerDown={onResizeStart}
        onDoubleClick={onReset}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            onResizeBy(-10);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            onResizeBy(10);
          }
        }}
      />
    </aside>
  );
}
