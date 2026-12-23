// ExtraPages：本轮新增的三张内容页（§29）
//  · DyLikesPage    —— 抖音「喜欢」（第一栏 · 喜欢，需求 9）：yt_dy_likes 分页；点赞网格 + 下拉自动加载
//  · DownloadsPage  —— 下载（第一栏 · 下载，需求 10）：yt_download_list 快照 + 1.5s 轮询进度
//  · PlaylistPage   —— 全局播放清单（第一栏 · 播放清单，需求 12）：本机 localStorage；一键播放 / 连续播放 / 移除 / 清空
import { useEffect, useMemo } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { PLATFORM_LABEL, type Platform } from "../store/state";
import { errorToastText } from "../core/errors";
import { fmtDur, localAgo, localViews } from "../core/format";
import { FeedGrid, GridSkeleton, PageEmpty, PageError, Thumb, type GridItem } from "./FeedGrid";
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

/* ══════════════ 抖音 · 喜欢 ══════════════ */

export function DyLikesPage() {
  const { state, actions } = useStore();
  const { dyLikes, platAuth } = state;
  const logged = platAuth.dy.logged_in && !!platAuth.dy.account;

  useEffect(() => {
    if (!logged) return;
    if (!dyLikes.loaded && !dyLikes.loading) void actions.loadDyLikes(false);
  }, [logged, dyLikes.loaded, dyLikes.loading, actions]);

  const play = (it: GridItem): void => {
    void actions.playVideo({ vid: it.vid, title: it.title, channel: it.channel, dur: it.dur });
  };

  if (!logged) {
    return (
      <div className="page-scroll">
        <div className="page-in">
          <div className="page-head">
            <div className="page-head-t">
              <h1>喜欢</h1>
              <div className="page-sub">抖音 · 账号里点赞过的视频</div>
            </div>
          </div>
          <PageEmpty
            icon="star"
            title="登录抖音账号查看「喜欢」"
            sub="登录后可同步你在抖音里点赞过的视频；与 B站 / YouTube 的账号互相独立。"
            action={{ label: "登录抖音", onClick: () => actions.openSettings("account") }}
          />
        </div>
      </div>
    );
  }

  const onScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (!dyLikes.hasMore || dyLikes.loading || dyLikes.loadingMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 640) void actions.loadDyLikes(true);
  };

  return (
    <div className="page-scroll" onScroll={onScroll}>
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>喜欢</h1>
            <div className="page-sub">
              抖音 · 账号里点赞过的视频{dyLikes.items.length > 0 ? ` · 已加载 ${dyLikes.items.length} 条` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.loadDyLikes(false)}
              disabled={dyLikes.loading}
              aria-busy={dyLikes.loading}
            >
              <Icon name="refresh" size={14} />
              {dyLikes.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>
        {dyLikes.loading && dyLikes.items.length === 0 ? (
          <GridSkeleton n={12} />
        ) : dyLikes.error && dyLikes.items.length === 0 ? (
          <PageError text={errorToastText(dyLikes.error)} onRetry={() => void actions.loadDyLikes(false)} />
        ) : dyLikes.items.length === 0 ? (
          <PageEmpty icon="star" title="还没有喜欢的视频" sub="在抖音里给视频点个赞，它就会出现在这里" />
        ) : (
          <>
            {dyLikes.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(dyLikes.error)}</span>
                <button type="button" className="btn btn-sm" onClick={() => void actions.loadDyLikes(false)}>
                  重试
                </button>
              </div>
            ) : null}
            <FeedGrid items={toGrid(dyLikes.items)} onPlay={play} />
            {dyLikes.loadingMore ? (
              <div className="page-foot">
                <span className="spinner sm" aria-hidden="true" />
                <span className="page-end">加载中…</span>
              </div>
            ) : dyLikes.hasMore ? (
              <div className="page-foot">
                <button type="button" className="btn btn-sm" onClick={() => void actions.loadDyLikes(true)}>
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

/* ══════════════ 下载 ══════════════ */

function statusText(s: string): string {
  return s === "running" ? "下载中" : s === "done" ? "已完成" : s === "error" ? "失败" : s;
}

export function DownloadsPage() {
  const { state, actions } = useStore();
  const { downloads } = state;

  /* 打开即拉一次 + 1.5s 轮询（store 内 seq 防竞态；页面卸载停止轮询） */
  useEffect(() => {
    void actions.refreshDownloads();
    const t = window.setInterval(() => {
      void actions.refreshDownloads();
    }, 1500);
    return () => window.clearInterval(t);
  }, [actions]);

  const running = downloads.items.filter((x) => x.status === "running").length;

  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>下载</h1>
            <div className="page-sub">
              {downloads.dir ? `保存到 ${downloads.dir}` : "本机下载目录"}
              {downloads.items.length > 0 ? ` · 共 ${downloads.items.length} 个任务` : ""}
              {running > 0 ? ` · ${running} 个下载中` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.refreshDownloads()}
              disabled={downloads.loading}
              aria-busy={downloads.loading}
            >
              <Icon name="refresh" size={14} />
              {downloads.loading ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>

        {!downloads.loaded && downloads.loading ? (
          <GridSkeleton n={6} />
        ) : downloads.error && downloads.items.length === 0 ? (
          <PageError text={errorToastText(downloads.error)} onRetry={() => void actions.refreshDownloads()} />
        ) : downloads.items.length === 0 ? (
          <PageEmpty
            icon="film"
            title="还没有下载任务"
            sub="在观看页点「下载」，或从播放清单里下载；任务进度会在这里实时显示"
            action={{ label: "浏览首页", onClick: () => actions.openHome() }}
          />
        ) : (
          <div className="dl-list">
            {downloads.error ? (
              <div className="inline-err" role="alert">
                <Icon name="warn" size={14} />
                <span>刷新失败：{errorToastText(downloads.error)}</span>
              </div>
            ) : null}
            {downloads.items.map((t) => {
              const pct = t.percent >= 0 ? Math.min(100, Math.max(0, Math.round(t.percent))) : null;
              const plat = (t.platform === "bili" ? "bili" : t.platform === "douyin" ? "douyin" : "youtube") as Platform;
              return (
                <div key={t.id} className={`dl-row ${t.status}`}>
                  <span className="dl-th">
                    <Thumb vid={t.vid} dur={0} />
                  </span>
                  <span className="dl-tx">
                    <span className="dl-t" title={t.title}>
                      {t.title || t.vid}
                    </span>
                    <span className="dl-m">
                      {PLATFORM_LABEL[plat]}
                      {t.speed ? ` · ${t.speed}` : ""}
                      {t.status === "done" && t.file ? ` · ${t.file}` : ""}
                    </span>
                    {t.status === "running" ? (
                      <span
                        className={"dl-bar" + (pct == null ? " indet" : "")}
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct ?? undefined}
                        aria-label="下载进度"
                      >
                        <i style={pct == null ? undefined : { width: `${pct}%` }} />
                      </span>
                    ) : null}
                    {t.status === "error" && t.error ? <span className="dl-err">{errorToastText(t.error)}</span> : null}
                  </span>
                  <span className={"dl-st " + t.status}>{statusText(t.status)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ══════════════ 全局播放清单 ══════════════ */

export function PlaylistPage() {
  const { state, actions } = useStore();
  const { playlist, plQueue, play } = state;
  const nowOn = play.phase !== "idle" && play.phase !== "error";
  const curIdx = useMemo(() => {
    if (!plQueue) return -1;
    return plQueue.idx;
  }, [plQueue]);
  const playingVid = nowOn ? play.vid : null;

  return (
    <div className="page-scroll">
      <div className="page-in">
        <div className="page-head">
          <div className="page-head-t">
            <h1>全局播放清单</h1>
            <div className="page-sub">
              本机保存 · 三平台通用 · 共 {playlist.length} 条
              {plQueue ? ` · 连续播放中（第 ${Math.min(plQueue.vids.length, curIdx + 1)} / ${plQueue.vids.length} 条）` : ""}
            </div>
          </div>
          <div className="page-tools">
            <button
              type="button"
              className="btn btn-sm ok"
              onClick={() => void actions.playlistPlay()}
              disabled={playlist.length === 0}
              title="从第一条开始连续播放整个清单"
            >
              <Icon name="play" size={14} />
              一键播放
            </button>
            {plQueue ? (
              <button type="button" className="btn btn-sm" onClick={() => actions.playlistStopQueue()} title="停止连续播放（当前视频继续）">
                <Icon name="stop" size={14} />
                停止连续播放
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => actions.playlistClear()}
              disabled={playlist.length === 0}
              title="清空整个播放清单"
            >
              <Icon name="close" size={14} />
              清空
            </button>
          </div>
        </div>

        {playlist.length === 0 ? (
          <PageEmpty
            icon="film"
            title="播放清单是空的"
            sub="在观看页点「加入播放清单」，视频会按加入顺序排在这里；点「一键播放」即可从第一条开始连续播放。"
            action={{ label: "回首页逛逛", onClick: () => actions.openHome() }}
          />
        ) : (
          <div className="pl-list" role="list" aria-label="播放清单">
            {playlist.map((e, i) => {
              const on = playingVid === e.vid;
              return (
                <div key={e.vid} className={"pl-row" + (on ? " on" : "")} role="listitem">
                  <span className="pl-idx" aria-hidden="true">
                    {on ? <Icon name="play" size={13} /> : i + 1}
                  </span>
                  <button
                    type="button"
                    className="pl-th"
                    onClick={() => void actions.playlistPlay(e.vid)}
                    aria-label={`从这条开始连续播放：${e.title}`}
                    title="从这条开始连续播放"
                  >
                    <Thumb vid={e.vid} dur={e.dur} thumb={e.thumb} />
                  </button>
                  <button
                    type="button"
                    className="pl-tx"
                    onClick={() => void actions.playlistPlay(e.vid)}
                    title={`${e.title}\n（点击从此条开始连续播放）`}
                  >
                    <span className="pl-t">{e.title}</span>
                    <span className="pl-m">
                      {e.channel}
                      {e.channel && e.dur > 0 ? " · " : ""}
                      {e.dur > 0 ? fmtDur(e.dur) : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="lh-btn"
                    onClick={() => actions.playlistRemove(e.vid)}
                    aria-label={`移出播放清单：${e.title}`}
                    title="移出播放清单"
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
