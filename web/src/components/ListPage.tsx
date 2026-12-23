// ListPage：订阅 / 观看历史 / 收藏 / 稍后看 四张列表页（page === "list"，由 view 区分）—— 全部按当前平台（ui.platform）独立：
//  · YouTube：历史/收藏/稍后看 = 账号（登录态）或本机；订阅 = 账号订阅动态或本地源
//  · B站 / 抖音：历史/收藏 = 本机按 vid 前缀过滤（互不串）；稍后看 = 本机按平台独立存（locallib）；订阅 = 匿名模式提示页
//  · 订阅：左侧频道列表（真实 Source/派生源，右键或 ⋯ 出菜单：刷新 / 重命名 / 删除）+ 右侧视频网格
//  · 历史：登录态 = 账号观看记录（FEhistory，带进度）；未登录 = 本机历史 + 清空历史
//  · 收藏：登录态默认 = 赞过的视频（VLLL），可切回本机收藏；未登录 = 本机收藏
//  · 稍后看：账号「稍后观看」（VLWL），卡片菜单可移除
// 数据走 yt_list_videos / yt_history_list / yt_fav_list（本机）与 yt_library_feed（账号），封面走 ntimg://。
import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type UIEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { filterStageRows, selectRail } from "../store/selectors";
import { fmtRelative, fmtViews, imgSrc, localAgo, localViews } from "../core/format";
import { errorToastText } from "../core/errors";
import { FeedGrid, GridSkeleton, PageEmpty, PageError, type GridItem } from "./FeedGrid";
import { PLATFORM_LABEL, type Platform, type StageRow } from "../store/state";
import type { FeedVideo, LibraryKind } from "../core/types";

function rowItem(r: StageRow, mode: "subs" | "history" | "favorites", now: number): GridItem {
  const v = r.video;
  const dur = v.dur || r.hist_dur || 0;
  const when = mode === "subs" ? v.pub : r.at ?? v.pub;
  const progress =
    mode === "history" && r.hist_dur && r.hist_dur > 0 && r.watched_s != null
      ? Math.min(100, Math.round((r.watched_s / r.hist_dur) * 100))
      : undefined;
  return {
    vid: v.vid,
    title: v.title,
    channel: v.channel,
    dur,
    live: v.live,
    views_text: fmtViews(v.view_count) ?? "",
    published_text: when ? fmtRelative(when, now) : "",
    badge: v.unread ? "新" : undefined,
    progress,
    // B 站 / 抖音：library 没有该 vid，标题 / 频道 / 封面由历史回填（synthVideo 带 thumb）
    thumb: v.vid.startsWith("bili:") || v.vid.startsWith("dy:") ? v.thumb ?? undefined : undefined,
  };
}

/** FeedVideo（账号订阅动态 / 首页推荐）→ 网格卡片；播放量 / 时间文案本地化。 */
function feedItem(v: FeedVideo): GridItem {
  return {
    vid: v.vid,
    title: v.title,
    channel: v.channel,
    channel_id: v.channel_id || undefined,
    dur: v.dur,
    live: v.live,
    views_text: localViews(v.views_text),
    published_text: localAgo(v.published_text),
    badge: v.badge || undefined,
    progress: v.progress && v.progress > 0 ? Math.min(100, v.progress) : undefined,
    thumb: v.thumb || undefined,
  };
}

/** 登录态订阅页：账号所有订阅频道的最新上传按时间混排（TVHTML5 FEsubscriptions），
 *  顶部频道 chips 即订阅页的频道 tab（点一下只看该频道）。 */
function AccountSubs() {
  const { state, actions } = useStore();
  const { subs } = state;

  useEffect(() => {
    if (!subs.loaded && !subs.loading) actions.loadSubs(subs.params, subs.channelId);
  }, [subs.loaded, subs.loading, subs.params, subs.channelId, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!subs.cursor || subs.loading || subs.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.subsMore();
  };

  const curName = subs.channelId ? subs.channels.find((c) => c.id === subs.channelId)?.name ?? "订阅频道" : "全部订阅";
  const sub = subs.channelId
    ? "该频道的最新上传"
    : subs.channels.length > 0
      ? `${subs.channels.length} 个订阅频道 · 最新上传按时间混排`
      : "你订阅的频道的最新上传，按时间混排";

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{curName}</h1>
            <div className="page-sub">
              {sub}
              {subs.items.length > 0 ? ` · 已加载 ${subs.items.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => actions.loadSubs(subs.params, subs.channelId)}
              disabled={subs.loading}
              aria-busy={subs.loading}
            >
              <Icon name="refresh" size={14} />
              {subs.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>

        {subs.channels.length > 0 ? (
          <div className="filter-row subs-chrow" role="tablist" aria-label="订阅频道">
            <button
              type="button"
              className={"pill" + (subs.params === "" ? " on" : "")}
              role="tab"
              aria-selected={subs.params === ""}
              onClick={() => actions.subsPick("", "")}
            >
              全部
            </button>
            {subs.channels.map((c) => (
              <button
                key={c.id}
                type="button"
                className={"pill" + (subs.params === c.params ? " on" : "")}
                role="tab"
                aria-selected={subs.params === c.params}
                onClick={() => actions.subsPick(c.params, c.id)}
                title={c.name}
              >
                {c.name}
              </button>
            ))}
          </div>
        ) : null}

        {subs.items.length === 0 && subs.loading ? (
          <GridSkeleton n={15} />
        ) : subs.items.length === 0 && subs.error ? (
          <PageError text={errorToastText(subs.error)} onRetry={() => actions.loadSubs(subs.params, subs.channelId)} />
        ) : subs.items.length === 0 ? (
          <PageEmpty
            icon="inbox"
            title="这个频道还没有新动态"
            sub="换一个频道看看，或者点「全部」看所有订阅的最新上传"
            action={{ label: "看全部订阅", onClick: () => actions.subsPick("", "") }}
          />
        ) : (
          <>
            {subs.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(subs.error)}</span>
                <button type="button" className="btn btn-sm" onClick={() => actions.loadSubs(subs.params, subs.channelId)}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid
              items={subs.items.map(feedItem)}
              onPlay={play}
              onChannel={(cid, name) => actions.openChannel(cid, name)}
              onHide={(it) => void actions.hideVideo(it.vid)}
              onHideChannel={(it) => {
                if (it.channel_id || it.channel) void actions.hideChannel(it.channel_id ?? "", it.channel);
              }}
            />
            {subs.cursor ? (
              <div className="page-foot">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void actions.subsMore()}
                  disabled={subs.loadingMore}
                  aria-busy={subs.loadingMore}
                >
                  {subs.loadingMore ? "加载中…" : "加载更多"}
                </button>
              </div>
            ) : (
              <div className="page-foot">
                <span className="page-end">没有更多了</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 账号媒体库（yt_library_feed）：稍后观看 / 赞过的视频 / 观看记录；分页 + 刷新 + 卡片菜单 */
function AccountLib({
  kind,
  title,
  sub,
  emptyIcon,
  emptyTitle,
  emptySub,
  extra,
}: {
  kind: LibraryKind;
  title: string;
  sub: string;
  emptyIcon: "clock" | "star";
  emptyTitle: string;
  emptySub: string;
  /** 头部工具区附加按钮（登录态切回本机列表） */
  extra?: ReactNode;
}) {
  const { state, actions } = useStore();
  const lib = state.lib;
  const active = lib.kind === kind;

  useEffect(() => {
    if (!active || (!lib.loaded && !lib.loading)) void actions.loadLib(kind, false);
  }, [active, kind, lib.loaded, lib.loading, actions]);

  const items = active ? lib.items : [];
  const loading = active && lib.loading;
  const loadingMore = active && lib.loadingMore;
  const error = active ? lib.error : null;
  const cursor = active ? lib.cursor : "";

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!cursor || loading || loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.libMore();
  };

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{title}</h1>
            <div className="page-sub">
              {sub}
              {items.length > 0 ? ` · 已加载 ${items.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            {extra}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.loadLib(kind, false)}
              disabled={loading}
              aria-busy={loading}
            >
              <Icon name="refresh" size={14} />
              {loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>

        {items.length === 0 && loading ? (
          <GridSkeleton n={12} />
        ) : items.length === 0 && error ? (
          <PageError text={errorToastText(error)} onRetry={() => void actions.loadLib(kind, false)} />
        ) : items.length === 0 ? (
          <PageEmpty icon={emptyIcon} title={emptyTitle} sub={emptySub} action={{ label: "回首页逛逛", onClick: () => actions.openHome() }} />
        ) : (
          <>
            {error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(error)}</span>
                <button type="button" className="btn btn-sm" onClick={() => void actions.loadLib(kind, false)}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid
              items={items.map(feedItem)}
              onPlay={play}
              onChannel={(cid, name) => actions.openChannel(cid, name)}
              onHide={kind === "watch_later" || kind === "liked" ? (it) => void actions.hideVideo(it.vid) : undefined}
              onHideChannel={kind === "watch_later" || kind === "liked" ? (it) => {
                if (it.channel_id || it.channel) void actions.hideChannel(it.channel_id ?? "", it.channel);
              } : undefined}
              onRemoveWatchLater={kind === "watch_later" ? (it) => void actions.removeWatchLater(it.vid) : undefined}
            />
            <div className="page-foot">
              {cursor ? (
                <button type="button" className="btn btn-sm" onClick={() => void actions.libMore()} disabled={loadingMore} aria-busy={loadingMore}>
                  {loadingMore ? "加载中…" : "加载更多"}
                </button>
              ) : (
                <span className="page-end">没有更多了</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** B 站 / 抖音 本机「稍后看」（匿名无账号体系）：stage 行来自 loadStage 的 watchlater 分支（locallib + vidmeta） */
function LocalWatchLater({ platform }: { platform: Platform }) {
  const { state, actions } = useStore();
  const { stage, nowTick } = state;
  const label = PLATFORM_LABEL[platform];
  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };
  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{label} 稍后看</h1>
            <div className="page-sub">
              {label} · 仅本机（匿名模式无账号体系，按平台独立保存）{stage.total > 0 ? ` · 共 ${stage.total} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button type="button" className="btn btn-sm" onClick={() => void actions.refreshStage()} disabled={stage.loading} aria-busy={stage.loading}>
              <Icon name="refresh" size={14} />
              刷新
            </button>
          </div>
        </div>
        {stage.loading && stage.rows.length === 0 ? (
          <GridSkeleton n={8} />
        ) : stage.rows.length === 0 ? (
          <PageEmpty
            icon="clock"
            title={`${label} 稍后看是空的`}
            sub="在观看页点「稍后看」，视频会加入本机列表；YouTube 的稍后观看（账号）与这里互不影响"
            action={{ label: "去首页逛逛", onClick: () => actions.openHome() }}
          />
        ) : (
          <FeedGrid
            items={stage.rows.map((r) => rowItem(r, "favorites", nowTick))}
            onPlay={play}
            onRemoveWatchLater={(it) => void actions.removeWatchLater(it.vid)}
          />
        )}
      </div>
    </div>
  );
}

/** B站 / 抖音 订阅（需求 2 / 6）：已登录 → 关注频道卡片（带头像）；点频道 → 该频道视频网格（FeedGrid + 下拉自动加载）。
 *  未登录 → 登录引导（不再显示「订阅暂未接入」）。 */
function PlatSubs({ platform }: { platform: "bili" | "douyin" }) {
  const { state, actions } = useStore();
  const { plist, platAuth } = state;
  const label = PLATFORM_LABEL[platform];
  const acc = platform === "bili" ? platAuth.bili : platAuth.dy;
  const logged = acc.logged_in && !!acc.account;

  useEffect(() => {
    if (!logged) return;
    void actions.platListEnsure("subs", false, platform);
  }, [logged, platform, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  if (!logged) {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>{label} 订阅</h1>
              <div className="page-sub">{label} · 独立的用户体系（当前为匿名浏览）</div>
            </div>
          </div>
          <PageEmpty
            icon="inbox"
            title={`登录 ${label} 账号查看订阅`}
            sub={`登录后可同步你在 ${label} 关注的频道；点任一频道即可查看它的最新视频。B站 / 抖音 / YouTube 三平台账号互相独立。`}
            action={{ label: `登录 ${label}`, onClick: () => actions.openSettings("account") }}
          />
        </div>
      </div>
    );
  }

  const inSpace = plist.key === "bili_user_videos" || plist.key === "dy_user_videos";

  /* ── 某频道视频列表（第二栏点关注频道 → 这里显示视频网格） ── */
  if (inSpace) {
    const onScroll = (e: UIEvent<HTMLDivElement>): void => {
      const el = e.currentTarget;
      if (!plist.hasMore || plist.loading || plist.loadingMore) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.platListMore();
    };
    return (
      <div className="page-scroll" onScroll={onScroll}>
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>{plist.midName || `${label} 频道`}</h1>
              <div className="page-sub">
                {label} · 关注频道的视频
                {plist.items.length > 0 ? ` · 已加载 ${plist.items.length} 条` : ""}
                {plist.total > 0 ? ` / 共 ${plist.total} 条` : ""}
              </div>
            </div>
            <div className="page-tools">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void actions.platPickUser(plist.mid, plist.midName)}
                disabled={plist.loading}
                aria-busy={plist.loading}
              >
                <Icon name="refresh" size={14} />
                刷新
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.platBack()}>
                <Icon name="arrowLeft" size={14} />
                关注列表
              </button>
            </div>
          </div>
          {plist.loading && plist.items.length === 0 ? (
            <GridSkeleton n={12} />
          ) : plist.error && plist.items.length === 0 ? (
            <PageError text={errorToastText(plist.error)} onRetry={() => void actions.platPickUser(plist.mid, plist.midName)} />
          ) : plist.items.length === 0 ? (
            <PageEmpty icon="film" title="这个频道还没有视频" sub="换个频道看看，或点「刷新」重试" />
          ) : (
            <>
              <FeedGrid items={plist.items.map(feedItem)} onPlay={play} />
              {plist.loadingMore ? (
                <div className="page-foot">
                  <span className="spinner sm" aria-hidden="true" />
                  <span className="page-end">加载中…</span>
                </div>
              ) : !plist.hasMore && plist.items.length > 0 ? (
                <div className="page-foot">
                  <span className="page-end">已经到底了</span>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  }

  /* ── 关注频道列表（头像 + 名称 + 简介；点卡片 → 该频道视频） ── */
  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!plist.hasMore || plist.loading || plist.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.platListMore();
  };
  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{label} 订阅</h1>
            <div className="page-sub">
              关注频道{plist.channels.length > 0 ? ` · 已加载 ${plist.channels.length} 个` : ""}
              {plist.total > 0 ? ` / 共 ${plist.total} 个` : ""} · 点频道查看它的视频
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.platListEnsure("subs", true, platform)}
              disabled={plist.loading}
              aria-busy={plist.loading}
            >
              <Icon name="refresh" size={14} />
              {plist.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>
        {plist.loading && plist.channels.length === 0 ? (
          <GridSkeleton n={12} />
        ) : plist.error && plist.channels.length === 0 ? (
          <PageError text={errorToastText(plist.error)} onRetry={() => void actions.platListEnsure("subs", true, platform)} />
        ) : plist.channels.length === 0 ? (
          <PageEmpty icon="inbox" title={`还没有关注任何 ${label} 频道`} sub="先去关注几个感兴趣的频道，再回来看看" />
        ) : (
          <>
            <div className="pl-chgrid">
              {plist.channels.map((c) => {
                const src = imgSrc(c.face);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="pl-chcard"
                    title={c.name}
                    onClick={() => void actions.platPickUser(c.id, c.name)}
                  >
                    <span className="pl-chav" aria-hidden="true">
                      {src ? (
                        <img
                          className="pl-chav-img"
                          src={src}
                          alt=""
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                            e.currentTarget.nextElementSibling?.classList.remove("hide");
                          }}
                        />
                      ) : null}
                      <span className={"pl-chav-fb" + (src ? " hide" : "")}>{c.name.slice(0, 1)}</span>
                    </span>
                    <span className="pl-chtx">
                      <span className="pl-chname">{c.name}</span>
                      <span className="pl-chsub">{c.handle ? `@${c.handle}` : c.sign || (c.fans ? `${c.fans} 粉丝` : "关注频道")}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {plist.loadingMore ? (
              <div className="page-foot">
                <span className="spinner sm" aria-hidden="true" />
                <span className="page-end">加载中…</span>
              </div>
            ) : !plist.hasMore ? (
              <div className="page-foot">
                <span className="page-end">已经到底了</span>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export function ListPage() {
  const { state, actions } = useStore();
  const { view, stage, ui, auth, catalog, knownSources, playlistTotals, nowTick } = state;
  const platform = ui.platform;
  const rail = useMemo(
    () => selectRail({ catalog, knownSources, playlistTotals }),
    [catalog, knownSources, playlistTotals],
  );
  const q = ui.railQuery;
  const rows = useMemo(() => filterStageRows(stage.rows, q), [stage.rows, q]);
  /** 登录态下切回「本机历史 / 本机收藏」的临时开关（切 view 自动复位） */
  const [localTab, setLocalTab] = useState<"history" | "favorites" | null>(null);
  useEffect(() => {
    setLocalTab(null);
  }, [view]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  /* ── 稍后观看：B站 / 抖音 = 本机按平台独立存；YouTube = 账号 VLWL（需登录） ── */
  if (view === "watchlater") {
    if (platform !== "youtube") return <LocalWatchLater platform={platform} />;
    if (!auth.logged_in) {
      return (
        <div className="page-scroll">
          <div className="page-in">
            <div className="page-head">
              <div className="page-head-t">
                <h1>稍后观看</h1>
                <div className="page-sub">YouTube 账号的「稍后观看」列表</div>
              </div>
            </div>
            <PageEmpty
              icon="clock"
              title="登录后查看稍后观看"
              sub="登录 YouTube 账号即可同步你在 YouTube 里加入「稍后观看」的视频；B站 / 抖音 的稍后看在本机各自独立"
              action={{ label: "去登录", onClick: () => actions.openSettings("account") }}
            />
          </div>
        </div>
      );
    }
    return (
      <AccountLib
        kind="watch_later"
        title="稍后观看"
        sub="YouTube · 来自账号 · 点卡片「⋯」可移出列表"
        emptyIcon="clock"
        emptyTitle="稍后观看是空的"
        emptySub="在观看页点「稍后看」，视频会出现在这里"
      />
    );
  }

  /* ── 观看历史（YouTube 登录态 = 账号观看记录 FEhistory；可切回本机历史） ── */
  if (view === "history" && platform === "youtube" && auth.logged_in && localTab !== "history") {
    return (
      <AccountLib
        kind="history"
        title="观看历史"
        sub="YouTube · 来自账号的观看记录 · 卡片带观看进度"
        emptyIcon="clock"
        emptyTitle="还没有观看记录"
        emptySub="你在 YouTube 上看过的视频会出现在这里"
        extra={
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLocalTab("history")}>
            <Icon name="history" size={14} />
            本机历史
          </button>
        }
      />
    );
  }

  /* ── 本机观看历史 ── */
  if (view === "history") {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>观看历史</h1>
              <div className="page-sub">
                {PLATFORM_LABEL[platform]} · {stage.total > 0 ? `共 ${stage.total} 条 · 仅保存在本机` : "仅保存在本机"}
              </div>
            </div>
            <div className="page-tools">
              {platform === "youtube" && auth.logged_in ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLocalTab(null)}>
                  <Icon name="tube" size={14} />
                  账号观看记录
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void actions.clearHistory()} disabled={stage.total === 0}>
                <Icon name="close" size={14} />
                清空历史
              </button>
            </div>
          </div>
          {stage.loading && stage.rows.length === 0 ? (
            <GridSkeleton n={10} />
          ) : rows.length === 0 ? (
            <PageEmpty
              icon="clock"
              title={`还没有 ${PLATFORM_LABEL[platform]} 观看记录`}
              sub="看过的视频会出现在这里，方便接着看；各平台的观看历史互相独立"
              action={{ label: "回首页逛逛", onClick: () => actions.openHome() }}
            />
          ) : (
            <FeedGrid items={rows.map((r) => rowItem(r, "history", nowTick))} onPlay={play} />
          )}
        </div>
      </div>
    );
  }

  /* ── 赞过的视频（YouTube 账号 VLLL；登录态默认展示，可切回本机收藏） ── */
  if (view === "favorites" && platform === "youtube" && auth.logged_in && localTab !== "favorites") {
    return (
      <AccountLib
        kind="liked"
        title="赞过的视频"
        sub="YouTube · 来自账号的点赞视频 · 与观看页的赞同步"
        emptyIcon="star"
        emptyTitle="还没有赞过的视频"
        emptySub="在观看页点「赞」，视频会出现在这里"
        extra={
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLocalTab("favorites")}>
            <Icon name="star" size={14} />
            本机收藏
          </button>
        }
      />
    );
  }

  /* ── 本机收藏 ── */
  if (view === "favorites") {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>收藏</h1>
              <div className="page-sub">
                {PLATFORM_LABEL[platform]} · {stage.total > 0 ? `共 ${stage.total} 条 · 存在本机收藏夹` : "存在本机收藏夹"}
              </div>
            </div>
            {platform === "youtube" && auth.logged_in ? (
              <div className="page-tools">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLocalTab(null)}>
                  <Icon name="thumbsUp" size={14} />
                  赞过的视频
                </button>
              </div>
            ) : null}
          </div>
          {stage.loading && stage.rows.length === 0 ? (
            <GridSkeleton n={10} />
          ) : rows.length === 0 ? (
            <PageEmpty
              icon="star"
              title={`还没有 ${PLATFORM_LABEL[platform]} 收藏`}
              sub="播放页点「收藏」即可把视频存到这里；各平台的收藏互相独立"
              action={{ label: "回首页逛逛", onClick: () => actions.openHome() }}
            />
          ) : (
            <FeedGrid items={rows.map((r) => rowItem(r, "favorites", nowTick))} onPlay={play} />
          )}
        </div>
      </div>
    );
  }

  /* ── 订阅：B站 / 抖音 = 已登录展示关注频道 + 频道视频（需求 2 / 6）；未登录 = 登录引导 ── */
  if (platform !== "youtube") return <PlatSubs platform={platform} />;

  /* ── 订阅：登录态直接用账号订阅动态（所有订阅频道混排，未登录才用本地源） ── */
  if (auth.logged_in) return <AccountSubs />;

  /* ── 订阅（全部更新 / 单个频道 / 播放列表） ── */
  const curSrc = rail.sources.find((s) => s.id === state.srcId) ?? null;
  const title = curSrc ? curSrc.name : "全部订阅";
  const sub = curSrc
    ? `共 ${stage.total} 条${curSrc.unread > 0 ? ` · ${curSrc.unread} 个未看` : ""}`
    : stage.total > 0
      ? `共 ${stage.total} 条 · ${rail.sourceCount} 个源${rail.unreadTotal > 0 ? ` · ${rail.unreadTotal} 个新视频` : ""}`
      : `${rail.sourceCount} 个源`;

  const openMenuAt = (srcId: string, e: ReactMouseEvent<HTMLElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    actions.openMenu(srcId, e.clientX, e.clientY);
  };

  const renderSrc = (s: (typeof rail.sources)[number]): ReactElement => {
    const on = state.srcId === s.id;
    return (
      <div key={s.id} className={`sub-src${on ? " on" : ""}${s.unread > 0 ? " hasnew" : ""}`}>
        <button
          type="button"
          className="sub-src-main"
          onClick={() => actions.selectView(s.kind === "channel" ? "channel" : "playlist", s.id)}
          onContextMenu={(e) => openMenuAt(s.id, e)}
          title={s.name}
        >
          <span className={`av av-xs ${s.kind === "playlist" ? "a3" : "a5"}`} aria-hidden="true">
            <Icon name={s.kind === "playlist" ? "list" : "tube"} size={14} />
          </span>
          <span className="sub-src-name">{s.name}</span>
          {s.unread > 0 ? <span className="cnt">{s.unread}</span> : null}
        </button>
        <button
          type="button"
          className="sub-src-more"
          aria-label={`${s.name} 的操作`}
          title="更多操作"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            actions.openMenu(s.id, r.left - 160, r.bottom + 4);
          }}
        >
          <Icon name="more" size={16} />
        </button>
      </div>
    );
  };

  return (
    <div className="subs-layout">
      <aside className="subs-side" aria-label="订阅频道">
        <div className="subs-side-head">
          <span className="subs-side-t">订阅</span>
          <span className="cnt">{rail.sourceCount}</span>
          <button
            type="button"
            className="iconbtn"
            onClick={() => actions.openAddSource()}
            title="添加订阅源"
            aria-label="添加订阅源"
          >
            <Icon name="plus" size={16} />
          </button>
        </div>
        <div className="subs-filter">
          <Icon name="search" size={14} />
          <input
            className="subs-filter-in"
            value={q}
            onChange={(e) => actions.setRailQuery(e.target.value)}
            placeholder="筛选频道 / 视频"
            aria-label="筛选订阅频道与视频"
          />
          {q ? (
            <button type="button" className="iconbtn" onClick={() => actions.setRailQuery("")} aria-label="清除筛选" title="清除筛选">
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
        <div className="subs-list">
          <button
            type="button"
            className={`sub-src-main sub-all${state.srcId === null && (view === "inbox") ? " on" : ""}`}
            onClick={() => actions.selectView("inbox")}
          >
            <span className="av av-xs a1" aria-hidden="true">
              <Icon name="inbox" size={14} />
            </span>
            <span className="sub-src-name">全部更新</span>
            {rail.unreadTotal > 0 ? <span className="cnt">{rail.unreadTotal}</span> : null}
          </button>
          {rail.channels.map(renderSrc)}
          {rail.playlists.length > 0 ? <div className="subs-grp">播放列表</div> : null}
          {rail.playlists.map(renderSrc)}
          {rail.sources.length === 0 ? (
            <div className="subs-empty">
              <b>还没有订阅</b>
              <span>添加频道 / 播放列表链接，或登录 YouTube 导入订阅</span>
              <button type="button" className="btn btn-sm ok" onClick={() => actions.openAddSource()}>
                添加订阅源
              </button>
            </div>
          ) : null}
        </div>
        <div className="subs-side-foot">
          <button type="button" className="btn btn-sm" onClick={() => void actions.refreshAll()} disabled={ui.refreshing} aria-busy={ui.refreshing}>
            <Icon name="refresh" size={14} />
            {ui.refreshing ? "刷新中…" : "刷新全部"}
          </button>
          {auth.logged_in ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.importSubs()} title="从 YouTube 账号导入订阅频道">
              <Icon name="users" size={14} />
              导入订阅
            </button>
          ) : null}
        </div>
      </aside>

      <section className="subs-main">
        <div className="subs-main-head">
          <div className="page-head-t">
            <h1>{title}</h1>
            <div className="page-sub">{sub}</div>
          </div>
          <div className="page-tools">
            {view === "channel" || view === "playlist" ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => actions.selectView("inbox")}>
                <Icon name="arrowLeft" size={14} />
                全部订阅
              </button>
            ) : null}
            <div className="seg" role="group" aria-label="筛选未读">
              <button type="button" className={!state.unreadOnly ? "on" : ""} aria-pressed={!state.unreadOnly} onClick={() => actions.setUnreadOnly(false)}>
                全部
              </button>
              <button type="button" className={state.unreadOnly ? "on" : ""} aria-pressed={state.unreadOnly} onClick={() => actions.setUnreadOnly(true)}>
                仅看未读
              </button>
            </div>
          </div>
        </div>

        {stage.loading && rows.length === 0 ? (
          <GridSkeleton n={12} />
        ) : rows.length === 0 ? (
          <PageEmpty
            icon={q ? "search" : "inbox"}
            title={q ? "没有匹配的视频" : "这里还没有视频"}
            sub={q ? "换个关键词试试" : state.unreadOnly ? "已经全部看完了，切回「全部」看看" : "添加订阅源，或点「刷新全部」拉取最新视频"}
            action={
              q
                ? { label: "清除筛选", onClick: () => actions.setRailQuery("") }
                : { label: "添加订阅源", onClick: () => actions.openAddSource() }
            }
          />
        ) : (
          <FeedGrid items={rows.map((r) => rowItem(r, "subs", nowTick))} onPlay={play} />
        )}
      </section>
    </div>
  );
}
