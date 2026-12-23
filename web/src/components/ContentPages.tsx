// 内容页三张：首页推荐（HomePage）/ 搜索结果（SearchPage）/ 频道页（ChannelPage）
// 数据全部来自 Rust 直连 InnerTube（yt_home_feed / yt_search_page / yt_channel_page），
// 封面走 ntimg://；加载 / 失败重试 / 空态都在页内联，不弹错误面板。
import { useEffect, useState, type UIEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { PLATFORM_LABEL, type BiliTab, type DyTab } from "../store/state";
import { errorToastText } from "../core/errors";
import { imgSrc, localAgo, localViews } from "../core/format";
import { YT_CHIPS } from "../core/chips";
import { FeedGrid, GridSkeleton, PageEmpty, PageError, type GridItem } from "./FeedGrid";
import { HomeSearch } from "./HomeSearch";
import type { FeedVideo } from "../core/types";

function toGrid(items: FeedVideo[]): GridItem[] {
  return items.map((v) => ({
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
  }));
}

/* ══════════════ 首页（按来源分派：YouTube / B站 / 抖音） ══════════════ */

export function HomePage() {
  const { state } = useStore();
  /* 需求 15：搜索框只挂在首页（顶部通栏）——中栏头不再有搜索框；内容页各自带 .page-scroll，放进 .home4-body 里滚动 */
  return (
    <div className="home4">
      <HomeSearch />
      <div className="home4-body">
        {state.ui.platform === "bili" ? <BiliPage /> : state.ui.platform === "douyin" ? <DouyinPage /> : <YouTubeHome />}
      </div>
    </div>
  );
}

/* ══════════════ 首页 · 为你推荐（YouTube） ══════════════ */

function YouTubeHome() {
  const { state } = useStore();
  const chip = state.ui.ytChip;
  if (chip === "recent") return <YouTubeRecent />;
  if (chip === "watched") return <YouTubeWatched />;
  if (chip !== "all" && chip !== "discover") return <YouTubeTopic chip={chip} />;
  return <YouTubeFeed chip={chip} />;
}

function YouTubeFeed({ chip }: { chip: string }) {
  const { state, actions } = useStore();
  const { home } = state;
  const discover = chip === "discover";

  useEffect(() => {
    if (!home.loaded && !home.loading) void actions.loadHome();
  }, [home.loaded, home.loading, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!home.cursor || home.loading || home.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.loadHome(true);
  };

  const sub =
    home.source === "account"
      ? "按你的账号观看兴趣推荐 · 自动避开刚看过的 · 下滑自动加载更多"
      : home.source === "topic"
        ? "音乐 · 新闻 · 课程 · 体育 · 直播 混排 · 在「设置 → 账号」登录后变成个性化推荐"
        : "点击封面立即播放";

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{discover ? "发现新视频" : "为你推荐"}</h1>
            <div className="page-sub">{discover ? "按你的兴趣换一批新推荐 · 下滑自动加载更多" : sub}</div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => actions.refreshYtChip()}
              disabled={home.loading}
              aria-busy={home.loading}
            >
              <Icon name="refresh" size={14} />
              {home.loading ? "刷新中…" : discover ? "换一批" : "刷新"}
            </button>
          </div>
        </div>

        {home.items.length === 0 && home.loading ? (
          <GridSkeleton n={15} />
        ) : home.items.length === 0 && home.error ? (
          <PageError text={errorToastText(home.error)} onRetry={() => void actions.loadHome()} />
        ) : home.items.length === 0 ? (
          <PageEmpty
            icon="film"
            title="还没有推荐"
            sub="点「换一批」重新拉取，或在上方搜索框搜索想看的视频"
            action={{ label: "刷新推荐", onClick: () => void actions.loadHome() }}
          />
        ) : (
          <>
            {home.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(home.error)}</span>
                <button type="button" className="btn btn-sm" onClick={() => void actions.loadHome()}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid
              items={toGrid(home.items)}
              onPlay={play}
              onChannel={(cid, name) => actions.openChannel(cid, name)}
              onHide={(it) => void actions.hideVideo(it.vid)}
              onHideChannel={(it) => {
                if (it.channel_id || it.channel) void actions.hideChannel(it.channel_id ?? "", it.channel);
              }}
            />
            {home.cursor ? (
              <div className="page-foot">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void actions.loadHome(true)}
                  disabled={home.loadingMore}
                  aria-busy={home.loadingMore}
                >
                  {home.loadingMore ? "加载中…" : "加载更多"}
                </button>
              </div>
            ) : (
              <div className="page-foot">
                <span className="page-end">已经到底了 · 点「换一批」看成批新推荐</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════ 首页 · YouTube 栏目 chips（需求 5）：主题类 / 最近上传 / 已观看 ══════════════ */

/** 主题类栏目（播客 / 游戏 / 音乐 / 合辑 / 直播 / 旅游 / 足球）：读 searches.youtube 切片（kind 过滤） */
function YouTubeTopic({ chip }: { chip: string }) {
  const { state, actions } = useStore();
  const s = state.searches.youtube;
  const def = YT_CHIPS.find((c) => c.id === chip);
  const label = def?.label ?? "栏目";
  const q = def?.query ?? "";
  const kind = def?.kind ?? "";

  useEffect(() => {
    if (!q) return;
    if (s.loading) return;
    if (s.q === q && s.kind === kind && s.searched) return;
    void actions.runSearch(q, { platform: "youtube", kind: def?.kind });
  }, [q, kind, def?.kind, s.q, s.kind, s.searched, s.loading, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };
  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!s.cursor || s.loading || s.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.searchMore();
  };

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{label}</h1>
            <div className="page-sub">
              YouTube · 按「{label}」筛选{s.items.length > 0 ? ` · 已加载 ${s.items.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.runSearch(q, { platform: "youtube", kind: def?.kind })}
              disabled={s.loading}
              aria-busy={s.loading}
            >
              <Icon name="refresh" size={14} />
              {s.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>
        {s.loading && s.items.length === 0 ? (
          <GridSkeleton n={15} />
        ) : s.error && s.items.length === 0 ? (
          <PageError text={errorToastText(s.error)} onRetry={() => void actions.runSearch(q, { platform: "youtube", kind: def?.kind })} />
        ) : s.items.length === 0 ? (
          <PageEmpty icon="film" title={`还没有「${label}」的视频`} sub="点「刷新」重新拉取" />
        ) : (
          <>
            {s.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(s.error)}</span>
              </div>
            ) : null}
            <FeedGrid items={toGrid(s.items)} onPlay={play} onChannel={(cid, name) => actions.openChannel(cid, name)} />
            {s.loadingMore ? (
              <div className="page-foot">
                <span className="spinner sm" aria-hidden="true" />
                <span className="page-end">加载中…</span>
              </div>
            ) : s.cursor ? (
              <div className="page-foot">
                <button type="button" className="btn btn-sm" onClick={() => void actions.searchMore()} disabled={s.loadingMore}>
                  加载更多
                </button>
              </div>
            ) : (
              <div className="page-foot">
                <span className="page-end">已经到底了</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 最近上传（订阅频道最新上传混排）：读 subs 切片；未登录 = 登录引导 */
function YouTubeRecent() {
  const { state, actions } = useStore();
  const { subs, auth } = state;
  const logged = auth.logged_in;

  useEffect(() => {
    if (logged && !subs.loaded && !subs.loading) actions.loadSubs(subs.params, subs.channelId);
  }, [logged, subs.loaded, subs.loading, subs.params, subs.channelId, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };
  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!subs.cursor || subs.loading || subs.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.subsMore();
  };

  if (!logged) {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>最近上传</h1>
              <div className="page-sub">YouTube · 你订阅频道的最新上传</div>
            </div>
          </div>
          <PageEmpty
            icon="inbox"
            title="登录 YouTube 查看最近上传"
            sub="登录后同步你的订阅频道，按时间查看它们的最新上传。"
            action={{ label: "去登录", onClick: () => actions.openSettings("account") }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>最近上传</h1>
            <div className="page-sub">
              YouTube · 订阅频道的最新上传{subs.items.length > 0 ? ` · 已加载 ${subs.items.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button type="button" className="btn btn-sm" onClick={() => actions.loadSubs(subs.params, subs.channelId)} disabled={subs.loading} aria-busy={subs.loading}>
              <Icon name="refresh" size={14} />
              {subs.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>
        {subs.loading && subs.items.length === 0 ? (
          <GridSkeleton n={15} />
        ) : subs.error && subs.items.length === 0 ? (
          <PageError text={errorToastText(subs.error)} onRetry={() => actions.loadSubs(subs.params, subs.channelId)} />
        ) : subs.items.length === 0 ? (
          <PageEmpty icon="inbox" title="订阅频道还没有上传" sub="去订阅几个频道，这里会按时间显示它们的最新视频" />
        ) : (
          <>
            <FeedGrid items={toGrid(subs.items)} onPlay={play} onChannel={(cid, name) => actions.openChannel(cid, name)} />
            {subs.loadingMore ? (
              <div className="page-foot">
                <span className="spinner sm" aria-hidden="true" />
                <span className="page-end">加载中…</span>
              </div>
            ) : subs.cursor ? (
              <div className="page-foot">
                <button type="button" className="btn btn-sm" onClick={() => actions.subsMore()} disabled={subs.loadingMore}>
                  加载更多
                </button>
              </div>
            ) : (
              <div className="page-foot">
                <span className="page-end">已经到底了</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 已观看：读账号观看记录 lib 切片（kind = "history"）；未登录 = 登录引导 */
function YouTubeWatched() {
  const { state, actions } = useStore();
  const { lib, auth } = state;
  const logged = auth.logged_in;

  useEffect(() => {
    if (!logged) return;
    if (lib.kind !== "history" || (!lib.loaded && !lib.loading)) void actions.loadLib("history", false);
  }, [logged, lib.kind, lib.loaded, lib.loading, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };
  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!lib.cursor || lib.loading || lib.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.libMore();
  };
  const mine = lib.kind === "history" ? lib.items : [];

  if (!logged) {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>已观看</h1>
              <div className="page-sub">YouTube · 账号观看记录</div>
            </div>
          </div>
          <PageEmpty
            icon="clock"
            title="登录 YouTube 查看已观看"
            sub="登录后同步你在 YouTube 上看过的视频，方便接着看。"
            action={{ label: "去登录", onClick: () => actions.openSettings("account") }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>已观看</h1>
            <div className="page-sub">
              YouTube · 账号观看记录{mine.length > 0 ? ` · 已加载 ${mine.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button type="button" className="btn btn-sm" onClick={() => void actions.loadLib("history", false)} disabled={lib.loading} aria-busy={lib.loading}>
              <Icon name="refresh" size={14} />
              {lib.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>
        {lib.loading && mine.length === 0 ? (
          <GridSkeleton n={15} />
        ) : lib.error && mine.length === 0 ? (
          <PageError text={errorToastText(lib.error)} onRetry={() => void actions.loadLib("history", false)} />
        ) : mine.length === 0 ? (
          <PageEmpty icon="clock" title="还没有观看记录" sub="在 YouTube 上看过的视频会出现在这里" />
        ) : (
          <>
            <FeedGrid items={toGrid(mine)} onPlay={play} onChannel={(cid, name) => actions.openChannel(cid, name)} />
            {lib.loadingMore ? (
              <div className="page-foot">
                <span className="spinner sm" aria-hidden="true" />
                <span className="page-end">加载中…</span>
              </div>
            ) : lib.cursor ? (
              <div className="page-foot">
                <button type="button" className="btn btn-sm" onClick={() => void actions.libMore()} disabled={lib.loadingMore}>
                  加载更多
                </button>
              </div>
            ) : (
              <div className="page-foot">
                <span className="page-end">已经到底了</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════ B 站（推荐 / 热门 / 排行 · 匿名公开接口） ══════════════ */

const BILI_TABS: { v: BiliTab; l: string }[] = [
  { v: "feed", l: "推荐" },
  { v: "popular", l: "热门" },
  { v: "ranking", l: "排行" },
];

const BILI_RIDS: { v: number; l: string }[] = [
  { v: 0, l: "全站" },
  { v: 1, l: "动画" },
  { v: 3, l: "音乐" },
  { v: 4, l: "游戏" },
  { v: 36, l: "知识" },
  { v: 188, l: "科技" },
  { v: 160, l: "生活" },
  { v: 211, l: "美食" },
  { v: 181, l: "影视" },
  { v: 119, l: "鬼畜" },
];

function BiliPage() {
  const { state, actions } = useStore();
  const b = state.bili;

  useEffect(() => {
    const cur = state.bili;
    if (!cur.loaded && !cur.loading) void actions.loadBili("replace");
    // 只在进入 B 站页时兜底拉一次；切换栏目 / 换一批都走显式 action
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (b.tab !== "popular" || !b.hasMore || b.loading || b.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.loadBili("more");
  };

  const sub =
    b.tab === "feed"
      ? "B 站首页推荐 · 匿名公开接口 · 点「换一批」看新的一批"
      : b.tab === "popular"
        ? "B 站热门 · 下滑或点「加载更多」继续"
        : "B 站排行 · 按分区查看（每分区最多 100 条）";

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>哔哩哔哩</h1>
            <div className="page-sub">{sub}</div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.biliNext()}
              disabled={b.loading}
              aria-busy={b.loading}
            >
              <Icon name="refresh" size={14} />
              {b.loading ? "加载中…" : b.tab === "feed" ? "换一批" : "刷新"}
            </button>
          </div>
        </div>

        <div className="filters" role="group" aria-label="B 站栏目">
          <div className="filter-row">
            <span className="filter-lbl">栏目</span>
            {BILI_TABS.map((t) => (
              <button
                key={t.v}
                type="button"
                className={`pill${b.tab === t.v ? " on" : ""}`}
                aria-pressed={b.tab === t.v}
                onClick={() => actions.setBiliTab(t.v)}
              >
                {t.l}
              </button>
            ))}
          </div>
          {b.tab === "ranking" ? (
            <div className="filter-row">
              <span className="filter-lbl">分区</span>
              {BILI_RIDS.map((r) => (
                <button
                  key={r.v}
                  type="button"
                  className={`pill${b.rid === r.v ? " on" : ""}`}
                  aria-pressed={b.rid === r.v}
                  onClick={() => void actions.biliRid(r.v)}
                >
                  {r.l}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {b.items.length === 0 && b.loading ? (
          <GridSkeleton n={15} />
        ) : b.items.length === 0 && b.error ? (
          <PageError text={errorToastText(b.error)} onRetry={() => void actions.loadBili("replace")} />
        ) : b.items.length === 0 ? (
          <PageEmpty
            icon="film"
            title="暂时没有内容"
            sub="点「刷新」重试，或到首页搜索框搜 B 站视频"
            action={{ label: "刷新", onClick: () => void actions.loadBili("replace") }}
          />
        ) : (
          <>
            {b.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>加载失败：{errorToastText(b.error)}</span>
                <button type="button" className="btn btn-sm" onClick={() => void actions.loadBili("replace")}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid items={toGrid(b.items)} onPlay={play} />
            <div className="page-foot">
              {b.tab === "popular" ? (
                b.hasMore ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void actions.loadBili("more")}
                    disabled={b.loadingMore}
                    aria-busy={b.loadingMore}
                  >
                    {b.loadingMore ? "加载中…" : "加载更多"}
                  </button>
                ) : (
                  <span className="page-end">已经到底了</span>
                )
              ) : b.tab === "feed" ? (
                <span className="page-end">已经到底了 · 点「换一批」看新的一批</span>
              ) : (
                <span className="page-end">共 {b.items.length} 条</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════ 抖音（推荐流 / 热榜 · 匿名公开接口） ══════════════ */

const DY_TABS: { v: DyTab; l: string }[] = [
  { v: "feed", l: "推荐" },
  { v: "hot", l: "热榜" },
];

/** 热榜词条角标：抖音 label 1=新 / 3=热 / 4=爆；其它值不显示（不臆造）。 */
function hotTag(label: number): string | null {
  if (label === 1) return "新";
  if (label === 3) return "热";
  if (label === 4) return "爆";
  return null;
}

function DouyinPage() {
  const { state, actions } = useStore();
  const d = state.dy;

  useEffect(() => {
    const cur = state.dy;
    if (cur.tab === "hot") {
      if (!cur.hotLoaded && !cur.hotLoading) void actions.loadDyHot();
    } else if (!cur.loaded && !cur.loading) {
      void actions.loadDyFeed();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const loading = d.tab === "hot" ? d.hotLoading : d.loading;
  const retry = (): void => {
    if (d.tab === "hot") void actions.loadDyHot();
    else void actions.loadDyFeed();
  };

  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>抖音</h1>
            <div className="page-sub">
              {d.tab === "feed"
                ? "抖音推荐流 · 匿名公开接口 · 点「换一批」拉取新推荐"
                : "抖音热榜 · 点词条查看搜索联想（匿名不开放视频搜索）"}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.dyNext()}
              disabled={loading}
              aria-busy={loading}
            >
              <Icon name="refresh" size={14} />
              {loading ? "加载中…" : d.tab === "feed" ? "换一批" : "刷新"}
            </button>
          </div>
        </div>

        <div className="filters" role="group" aria-label="抖音栏目">
          <div className="filter-row">
            <span className="filter-lbl">栏目</span>
            {DY_TABS.map((t) => (
              <button
                key={t.v}
                type="button"
                className={`pill${d.tab === t.v ? " on" : ""}`}
                aria-pressed={d.tab === t.v}
                onClick={() => actions.setDyTab(t.v)}
              >
                {t.l}
              </button>
            ))}
          </div>
        </div>

        {d.tab === "hot" ? (
          d.hot.length === 0 && d.hotLoading ? (
            <GridSkeleton n={8} />
          ) : d.hot.length === 0 && d.hotError ? (
            <PageError text={errorToastText(d.hotError)} onRetry={retry} />
          ) : d.hot.length === 0 ? (
            <PageEmpty icon="film" title="热榜暂时为空" sub="稍后点「刷新」再试" action={{ label: "刷新", onClick: retry }} />
          ) : (
            <>
              {d.hotError ? (
                <div className="inline-err" role="alert">
                  <Icon name="warn" size={14} />
                  <span>刷新失败：{errorToastText(d.hotError)}</span>
                  <button type="button" className="btn btn-sm" onClick={retry}>
                    重试
                  </button>
                </div>
              ) : null}
              <ol className="hot-list">
                {d.hot.map((h) => {
                  const tag = hotTag(h.label);
                  return (
                    <li key={`${h.rank}:${h.word}`}>
                      <button
                        type="button"
                        className="hot-item"
                        onClick={() => void actions.submitSearch(h.word)}
                        title={`查看「${h.word}」的搜索联想`}
                      >
                        <span className={`hot-rank${h.rank <= 3 ? " top" : ""}`}>{h.rank}</span>
                        <span className="hot-word">{h.word}</span>
                        {tag ? <span className="hot-tag">{tag}</span> : null}
                        {h.hot_text ? <span className="hot-meta">{h.hot_text}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )
        ) : d.items.length === 0 && d.loading ? (
          <GridSkeleton n={15} />
        ) : d.items.length === 0 && d.error ? (
          <PageError text={errorToastText(d.error)} onRetry={retry} />
        ) : d.items.length === 0 ? (
          <PageEmpty
            icon="film"
            title="还没有推荐"
            sub="点「换一批」重新拉取推荐流"
            action={{ label: "换一批", onClick: retry }}
          />
        ) : (
          <>
            {d.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(d.error)}</span>
                <button type="button" className="btn btn-sm" onClick={retry}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid items={toGrid(d.items)} onPlay={play} />
            <div className="page-foot">
              <span className="page-end">已经到底了 · 点「换一批」拉取新推荐</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════ 搜索页（来源：YouTube / B站 / 抖音） ══════════════ */

const SORTS: { v: string; l: string }[] = [
  { v: "", l: "相关" },
  { v: "views", l: "播放量" },
  { v: "date", l: "最新" },
  { v: "rating", l: "评分" },
];
const UPLOADS: { v: string; l: string }[] = [
  { v: "", l: "不限时间" },
  { v: "hour", l: "1 小时内" },
  { v: "today", l: "今天" },
  { v: "week", l: "本周" },
  { v: "month", l: "本月" },
  { v: "year", l: "今年" },
];
const KINDS: { v: string; l: string }[] = [
  { v: "", l: "全部" },
  { v: "video", l: "视频" },
  { v: "channel", l: "频道" },
  { v: "playlist", l: "播放列表" },
  { v: "live", l: "直播" },
];
/** B 站搜索排序（order 值域见 IPC.md #56） */
const BILI_ORDERS: { v: string; l: string }[] = [
  { v: "", l: "综合" },
  { v: "click", l: "播放" },
  { v: "pubdate", l: "最新" },
  { v: "dm", l: "弹幕" },
  { v: "stow", l: "收藏" },
];

export function SearchPage() {
  const { state, actions } = useStore();
  // 搜索按平台各自独立：当前平台读自己那份切片（关键词 / 结果 / 排序 / 联想互不影响）
  const platform = state.ui.platform;
  const s = state.searches[platform];

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  const sub = (() => {
    if (platform === "douyin") {
      if (!s.q) return "抖音 · 输入关键词获取搜索联想（匿名不开放视频搜索）";
      if (s.suggestLoading) return "正在获取搜索联想…";
      if (s.suggestErr) return "搜索联想加载失败";
      return s.suggest.length > 0
        ? `抖音 · “${s.q}” 的相关搜索词 · 抖音视频搜索需登录，可先去首页刷推荐`
        : "没有找到相关搜索词";
    }
    if (s.searched && !s.loading) return `${PLATFORM_LABEL[platform]} · ${s.items.length > 0 ? `找到 ${s.items.length} 条结果` : "没有找到结果"}`;
    if (platform === "bili") return "B 站 · 搜索视频（匿名公开接口），或粘贴 B 站链接 / 分享文案直接播放";
    return "YouTube · 搜索视频、频道，或粘贴链接 / ID 直接播放";
  })();

  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{s.q ? `“${s.q}”` : "搜索"}</h1>
            <div className="page-sub">{sub}</div>
          </div>
        </div>

        <div className="filters" role="group" aria-label={`${PLATFORM_LABEL[platform]} 搜索筛选`}>
          {platform === "youtube" ? (
            <>
              <div className="filter-row">
                <span className="filter-lbl">排序</span>
                {SORTS.map((o) => (
                  <button
                    key={o.v || "rel"}
                    type="button"
                    className={`pill${s.sort === o.v ? " on" : ""}`}
                    aria-pressed={s.sort === o.v}
                    onClick={() => void actions.setSearchFilter({ sort: o.v })}
                  >
                    {o.l}
                  </button>
                ))}
              </div>
              <div className="filter-row">
                <span className="filter-lbl">时间</span>
                {UPLOADS.map((o) => (
                  <button
                    key={o.v || "any"}
                    type="button"
                    className={`pill${s.upload === o.v ? " on" : ""}`}
                    aria-pressed={s.upload === o.v}
                    onClick={() => void actions.setSearchFilter({ upload: o.v })}
                  >
                    {o.l}
                  </button>
                ))}
              </div>
              <div className="filter-row">
                <span className="filter-lbl">类型</span>
                {KINDS.map((o) => (
                  <button
                    key={o.v || "all"}
                    type="button"
                    className={`pill${s.kind === o.v ? " on" : ""}`}
                    aria-pressed={s.kind === o.v}
                    onClick={() => void actions.setSearchFilter({ kind: o.v })}
                  >
                    {o.l}
                  </button>
                ))}
              </div>
            </>
          ) : platform === "bili" ? (
            <div className="filter-row">
              <span className="filter-lbl">排序</span>
              {BILI_ORDERS.map((o) => (
                <button
                  key={o.v || "all"}
                  type="button"
                  className={`pill${s.sort === o.v ? " on" : ""}`}
                  aria-pressed={s.sort === o.v}
                  onClick={() => void actions.setSearchFilter({ sort: o.v })}
                >
                  {o.l}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {platform === "douyin" ? (
          !s.q ? (
            <PageEmpty
              icon="search"
              title="搜点什么"
              sub="输入关键词获取抖音搜索联想；抖音匿名接口不开放关键词搜索，可直接在抖音首页刷推荐流"
            />
          ) : s.suggestErr ? (
            <PageError text={errorToastText(s.suggestErr)} onRetry={() => void actions.runSearch(s.q, { platform: "douyin" })} />
          ) : s.suggestLoading && s.suggest.length === 0 ? (
            <GridSkeleton n={6} />
          ) : s.suggest.length === 0 ? (
            <PageEmpty icon="search" title="没有相关搜索词" sub="换个关键词试试，或切换到 YouTube / B站 搜索" />
          ) : (
            <>
              <div className="filters" role="group" aria-label="相关搜索词">
                <div className="filter-row">
                  <span className="filter-lbl">相关词</span>
                  {s.suggest.map((w) => (
                    <button
                      key={w}
                      type="button"
                      className="pill"
                      onClick={() => void actions.runSearch(w, { platform: "douyin" })}
                      title={`用「${w}」继续找相关词`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
              <div className="page-foot">
                <span className="page-end">
                  {s.suggestLoading ? "正在更新联想词…" : "抖音视频搜索需要登录（接口 2483）· 匿名只能看搜索联想"}
                </span>
              </div>
            </>
          )
        ) : !s.searched && !s.loading ? (
          <PageEmpty
            icon="search"
            title="搜点什么"
            sub={platform === "bili" ? "回首页，在上方搜索框输入关键词回车即可搜索 B 站" : "回首页，在上方搜索框输入关键词回车即可搜索 YouTube"}
          />
        ) : s.loading && s.items.length === 0 ? (
          <GridSkeleton n={platform === "bili" ? 15 : 10} />
        ) : s.error && s.items.length === 0 ? (
          <PageError text={errorToastText(s.error)} onRetry={() => void actions.runSearch(s.q)} />
        ) : s.items.length === 0 ? (
          <PageEmpty
            icon="search"
            title="没有找到结果"
            sub={platform === "bili" ? "换个关键词或排序试试" : "换个关键词，或放宽时间 / 类型筛选试试"}
          />
        ) : (
          <>
            <FeedGrid
              items={toGrid(s.items)}
              onPlay={play}
              onChannel={platform === "youtube" ? (cid, name) => actions.openChannel(cid, name) : undefined}
              onHide={platform === "youtube" ? (it) => void actions.hideVideo(it.vid) : undefined}
              onHideChannel={
                platform === "youtube"
                  ? (it) => {
                      if (it.channel_id || it.channel) void actions.hideChannel(it.channel_id ?? "", it.channel);
                    }
                  : undefined
              }
            />
            <div className="page-foot">
              {s.error ? (
                <div className="inline-err" role="alert">
                  <Icon name="warn" size={14} />
                  <span>{errorToastText(s.error)}</span>
                  <button type="button" className="btn btn-sm" onClick={() => void actions.searchMore()}>
                    重试
                  </button>
                </div>
              ) : platform === "bili" ? (
                s.hasMore ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void actions.searchMore()}
                    disabled={s.loadingMore}
                    aria-busy={s.loadingMore}
                  >
                    {s.loadingMore ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="chevronDown" size={14} />}
                    {s.loadingMore ? "加载中…" : "加载更多"}
                  </button>
                ) : (
                  <span className="page-end">没有更多结果了</span>
                )
              ) : s.cursor ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void actions.searchMore()}
                  disabled={s.loadingMore}
                  aria-busy={s.loadingMore}
                >
                  {s.loadingMore ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="chevronDown" size={14} />}
                  {s.loadingMore ? "加载中…" : "加载更多"}
                </button>
              ) : (
                <span className="page-end">没有更多结果了</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════ 频道页 ══════════════ */

function RemoteImg({ url, alt, className, fallback }: { url: string; alt: string; className: string; fallback?: React.ReactNode }) {
  const [failed, setFailed] = useState(false);
  const src = imgSrc(url);
  if (!src || failed) return <>{fallback ?? null}</>;
  return <img className={className} src={src} alt={alt} onError={() => setFailed(true)} />;
}

export function ChannelPage() {
  const { state, actions } = useStore();
  const c = state.ytchannel;
  const d = c.data;

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  return (
    <div className="page-scroll">
      <div className="page-in page-in-wide">
        {!d && c.loading ? (
          <>
            <div className="ch-head ch-headload">
              <span className="sk sk-t" />
              <span className="sk sk-m" />
            </div>
            <GridSkeleton n={10} />
          </>
        ) : !d && c.error ? (
          <PageError text={errorToastText(c.error)} onRetry={() => actions.openChannel(c.cid)} />
        ) : d ? (
          <>
            <div className="ch-banner" aria-hidden="true">
              <RemoteImg url={d.banner} alt="" className="ch-banner-img" />
            </div>
            <div className="ch-head">
              <span className="ch-av">
                <RemoteImg
                  url={d.avatar}
                  alt={d.name}
                  className="ch-av-img"
                  fallback={<span className="ch-av-fb">{d.name.slice(0, 1)}</span>}
                />
              </span>
              <div className="ch-info">
                <h1 className="ch-name">{d.name}</h1>
                <div className="ch-meta">
                  {[d.handle, d.subs_text, d.videos_text].filter(Boolean).join(" · ")}
                </div>
                {d.description ? <p className="ch-desc">{d.description}</p> : null}
              </div>
              <div className="ch-acts">
                <button
                  type="button"
                  className={`btn${c.subscribed ? "" : " ok"}`}
                  aria-pressed={c.subscribed}
                  title={c.subscribed ? "已订阅（点击取消订阅）" : "订阅该频道（需登录 YouTube 账号）"}
                  onClick={() => void actions.toggleSubscribe(d.id, c.subscribed)}
                >
                  <Icon name={c.subscribed ? "check" : "plus"} size={14} />
                  {c.subscribed ? "已订阅" : "订阅"}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const url = d.id ? `https://www.youtube.com/channel/${d.id}` : "";
                    if (url) void actions.copyText(url, "已复制频道链接");
                  }}
                >
                  <Icon name="link" size={14} />
                  复制频道链接
                </button>
              </div>
            </div>

            {c.error && c.items.length > 0 ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>{errorToastText(c.error)}</span>
              </div>
            ) : null}

            {c.items.length === 0 && c.loading ? (
              <GridSkeleton n={10} />
            ) : c.items.length === 0 ? (
              <PageEmpty icon="film" title="这个频道还没有视频" sub="稍后再来看看" />
            ) : (
              <>
                <FeedGrid items={toGrid(c.items)} onPlay={play} onHide={(it) => void actions.hideVideo(it.vid)} />
                <div className="page-foot">
                  {c.cursor ? (
                    <button type="button" className="btn" onClick={() => void actions.channelMore()} disabled={c.loadingMore} aria-busy={c.loadingMore}>
                      {c.loadingMore ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="chevronDown" size={14} />}
                      {c.loadingMore ? "加载中…" : "加载更多"}
                    </button>
                  ) : (
                    <span className="page-end">没有更多视频了</span>
                  )}
                </div>
              </>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
