// PlayerOverlay：播放覆盖态 —— 绝对定位盖在 .stage-wrap 上（Stage 不卸载 → 返回列表时滚动位置保留）。
// M1：视频画面由后端 mpv 独立窗口输出，这里显示封面占位 / 标题 / 状态 / 控制条 +「评论」抽屉按钮 +「返回列表」。
// 状态机严格按 P01 §02：phase 只由 yt-play-state / yt-time-pos / yt-error 推进，本组件只读 state.play，不猜。
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { errorToastText } from "../core/errors";
import { fmtPos, gradientClass } from "../core/format";
import * as api from "../core/ipc";
import type { AppError } from "../core/types";

export function PlayerOverlay() {
  const { state, actions } = useStore();
  const { play, ui, settings } = state;
  const vid = play.vid ?? "";
  const phase = play.phase;
  const tube = settings.tube;

  // 标准档 UI 占位（点赞 / 稍后看）：本地态，换视频即重置；未登录时后端回 AUTH_REQUIRED → toast 引导登录
  const [liked, setLiked] = useState(false);
  const [watchLater, setWatchLater] = useState(false);
  useEffect(() => {
    setLiked(false);
    setWatchLater(false);
  }, [vid]);

  if (!vid) return null;

  const dur = play.duration > 0 ? play.duration : play.durHint;
  const pos = Math.min(play.pos, dur > 0 ? dur : play.pos);
  const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;
  const resolving = phase === "resolving";
  const playing = phase === "playing";
  const canCtl = playing || phase === "paused";
  const canComment = canCtl || phase === "stopped";
  const autoplayPending = !!state.autoplay;
  const fav = state.favIds.includes(vid);

  const phaseLabel = resolving ? "解析中" : playing ? "正在播放" : phase === "paused" ? "已暂停" : "已停止";

  const mainPlay = (): void => {
    if (resolving) return;
    if (phase === "stopped") {
      void actions.playVideo({ vid, title: play.title, channel: play.channel, dur: play.durHint });
      return;
    }
    void actions.togglePause();
  };

  const authAware = (err: AppError): void => {
    if (err.code === "AUTH_REQUIRED") {
      actions.toast("这个操作需要先登录 YouTube 账号（标准档）", {
        kind: "error",
        actionLabel: "去登录",
        onAction: () => actions.openSettings("account"),
        ttl: 6000,
      });
      return;
    }
    actions.toast(errorToastText(err), { kind: "error" });
  };

  const onLike = async (): Promise<void> => {
    const next = !liked;
    const r = await api.ytAccountSetLike(vid, next);
    if (!r.ok) {
      authAware(r.error);
      return;
    }
    setLiked(r.value.liked);
    actions.toast(r.value.liked ? "已点赞" : "已取消点赞", { kind: "ok" });
  };

  const onWatchLater = async (): Promise<void> => {
    const r = await api.ytAccountAddWatchLater(vid);
    if (!r.ok) {
      authAware(r.error);
      return;
    }
    setWatchLater(true);
    actions.toast("已加入「稍后观看」", { kind: "ok" });
  };

  return (
    <div className="player-overlay" role="region" aria-label="播放画面">
      <div className="po-top">
        <button type="button" className="btn btn-ghost" onClick={actions.backToList} title="返回列表（Esc）" aria-label="返回列表（Esc）">
          <Icon name="arrowLeft" size={16} />
          返回列表
        </button>
        <span className={`po-state ${phase}`} role="status" aria-live="polite">
          <i aria-hidden="true" />
          {phaseLabel}
        </span>
        <div className="grow" />
        <button
          type="button"
          className={`btn btn-ghost${ui.commentOpen ? " on" : ""}`}
          onClick={() => actions.toggleCommentDrawer()}
          disabled={!canComment}
          aria-pressed={ui.commentOpen}
          aria-label={ui.commentOpen ? "收起评论抽屉" : "打开评论抽屉"}
          title={canComment ? "评论（右侧抽屉，不阻断播放）" : "起播后可查看评论"}
        >
          <Icon name="comment" size={16} />
          评论
        </button>
      </div>

      <div className="po-screen-wrap">
        <div className={`po-screen ${gradientClass(vid)}${resolving ? " is-resolving" : ""}`} aria-hidden="true">
          <div className="po-screen-inner">
            {resolving && (
              <>
                <span className="spinner lg" />
                <b>解析中…</b>
                <span>正在通过 {tube.engine === "direct" ? "直连引擎" : "yt-dlp"} 解析视频直链</span>
              </>
            )}
            {playing && (
              <>
                <span className="eq eq-lg">
                  <i />
                  <i />
                  <i />
                </span>
                <b>正在播放</b>
                <span>视频画面由 mpv 独立窗口输出（libmpv）</span>
              </>
            )}
            {phase === "paused" && (
              <>
                <Icon name="pause" size={40} />
                <b>已暂停</b>
                <span>按空格继续播放</span>
              </>
            )}
            {phase === "stopped" && (
              <>
                <Icon name="film" size={40} />
                <b>{autoplayPending ? "播放结束 · 即将播下一条" : "已停止"}</b>
                <span>
                  看到 {fmtPos(play.pos)}
                  {dur > 0 ? ` / ${fmtPos(dur)}` : ""}
                </span>
              </>
            )}
          </div>
          <span className="po-screen-tag">mpv 画面窗口</span>
        </div>
      </div>

      <div className="po-info">
        <h1 className="po-title">{play.title ?? vid}</h1>
        <div className="po-meta">
          <span>{play.channel ?? "YouTube"}</span>
          {play.media && (
            <>
              <span className="dot-sep">·</span>
              <span>
                {play.media.width}×{play.media.height} · {play.media.vcodec}/{play.media.acodec}
              </span>
            </>
          )}
          {play.first_frame_ms != null && (
            <>
              <span className="dot-sep">·</span>
              <span>首帧 {play.first_frame_ms}ms</span>
            </>
          )}
          <span className="dot-sep">·</span>
          <span>{tube.proxy.trim() ? "经代理" : "直连"}</span>
        </div>

        <div className="po-progress">
          <span className="time">{fmtPos(pos)}</span>
          <div
            className={`track${resolving ? " indeterminate" : ""}${canCtl ? "" : " disabled"}`}
            role="progressbar"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(dur)}
            aria-valuenow={Math.round(pos)}
            aria-valuetext={`${fmtPos(pos)} / ${dur > 0 ? fmtPos(dur) : "未知"}`}
          >
            <span className="track-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="time">{dur > 0 ? fmtPos(dur) : "--:--"}</span>
        </div>

        <div className="po-ctl">
          <button
            type="button"
            className="btn po-jump"
            onClick={() => void actions.seekBy(-10)}
            disabled={!canCtl}
            title="后退 10 秒（←）"
            aria-label="后退 10 秒"
          >
            −10s
          </button>
          <button
            type="button"
            className="btn btn-brand btn-icon po-play"
            onClick={mainPlay}
            disabled={resolving}
            title={resolving ? "正在解析" : playing ? "暂停（空格）" : phase === "paused" ? "继续播放（空格）" : "重新播放（空格）"}
            aria-label={resolving ? "正在解析" : playing ? "暂停" : "播放"}
            aria-busy={resolving}
          >
            {resolving ? <span className="spinner sm" /> : <Icon name={playing ? "pause" : "play"} size={20} />}
          </button>
          <button
            type="button"
            className="btn po-jump"
            onClick={() => void actions.seekBy(10)}
            disabled={!canCtl}
            title="前进 10 秒（→）"
            aria-label="前进 10 秒"
          >
            +10s
          </button>

          <span className="po-sep" aria-hidden="true" />

          <button
            type="button"
            className={`btn btn-icon btn-ghost${fav ? " on" : ""}`}
            onClick={() => void actions.toggleFav(vid)}
            aria-pressed={fav}
            title={fav ? "取消收藏" : "收藏"}
            aria-label={fav ? "取消收藏" : "收藏"}
          >
            <Icon name="star" size={18} />
          </button>
          <button
            type="button"
            className={`btn btn-icon btn-ghost${liked ? " on" : ""}`}
            onClick={() => void onLike()}
            aria-pressed={liked}
            title="点赞（标准档 · 需登录）"
            aria-label={liked ? "取消点赞" : "点赞"}
          >
            <Icon name="thumbsUp" size={18} />
          </button>
          <button
            type="button"
            className={`btn btn-icon btn-ghost${watchLater ? " on" : ""}`}
            onClick={() => void onWatchLater()}
            aria-pressed={watchLater}
            title="稍后观看（标准档 · 需登录）"
            aria-label="加入稍后观看"
          >
            <Icon name="bookmark" size={18} />
          </button>

          <div className="grow" />

          <button type="button" className="btn btn-ghost" onClick={actions.backToList} title="返回列表（Esc）">
            <Icon name="arrowLeft" size={16} />
            返回列表
          </button>
        </div>
      </div>
    </div>
  );
}
