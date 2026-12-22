// 内容页三张：首页推荐（HomePage）/ 搜索结果（SearchPage）/ 频道页（ChannelPage）
// 数据全部来自 Rust 直连 InnerTube（yt_home_feed / yt_search_page / yt_channel_page），
// 封面走 ntimg://；加载 / 失败重试 / 空态都在页内联，不弹错误面板。
import { useEffect, useState, type UIEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { errorToastText } from "../core/errors";
import { imgSrc, localAgo, localViews } from "../core/format";
import { FeedGrid, GridSkeleton, PageEmpty, PageError, type GridItem } from "./FeedGrid";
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
  }));
}

/* ══════════════ 首页 · 为你推荐 ══════════════ */

export function HomePage() {
  const { state, actions } = useStore();
  const { home } = state;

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
            <h1>为你推荐</h1>
            <div className="page-sub">{sub}</div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => actions.openHome(true)}
              disabled={home.loading}
              aria-busy={home.loading}
            >
              <Icon name="refresh" size={14} />
              {home.loading ? "刷新中…" : "换一批"}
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
            sub="点「换一批」重新拉取，或直接在顶栏搜索想看的视频"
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

/* ══════════════ 搜索页 ══════════════ */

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

export function SearchPage() {
  const { state, actions } = useStore();
  const s = state.search;

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>{s.q ? `“${s.q}”` : "搜索"}</h1>
            <div className="page-sub">
              {s.searched && !s.loading ? (s.items.length > 0 ? `找到 ${s.items.length} 条结果` : "没有找到结果") : "在顶栏搜索 YouTube 视频、频道，或粘贴链接 / ID 直接播放"}
            </div>
          </div>
        </div>

        <div className="filters" role="group" aria-label="搜索筛选">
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
        </div>

        {!s.searched ? (
          <PageEmpty icon="search" title="搜点什么" sub="在顶部搜索框输入关键词，回车即可搜索 YouTube" />
        ) : s.loading && s.items.length === 0 ? (
          <GridSkeleton n={10} />
        ) : s.error && s.items.length === 0 ? (
          <PageError text={errorToastText(s.error)} onRetry={() => void actions.runSearch(s.q)} />
        ) : s.items.length === 0 ? (
          <PageEmpty icon="search" title="没有找到结果" sub="换个关键词，或放宽时间 / 类型筛选试试" />
        ) : (
          <>
            <FeedGrid
              items={toGrid(s.items)}
              onPlay={play}
              onChannel={(cid, name) => actions.openChannel(cid, name)}
              onHide={(it) => void actions.hideVideo(it.vid)}
              onHideChannel={(it) => {
                if (it.channel_id || it.channel) void actions.hideChannel(it.channel_id ?? "", it.channel);
              }}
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
              ) : s.cursor ? (
                <button type="button" className="btn" onClick={() => void actions.searchMore()} disabled={s.loadingMore} aria-busy={s.loadingMore}>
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
