// 视频行（列表视图）：整行可点 → yt_play{vid}；点正在播的那行 = 暂停/继续；行尾 ☆ 收藏（hover / focus 可见）
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { rowProgress } from "../store/selectors";
import type { StageRow, UiPhase, ViewKind } from "../store/state";
import { fmtDur, fmtMetaLine, fmtPos, fmtRelative, gradientClass } from "../core/format";

export function VideoRow({ row, view, playing, phase }: { row: StageRow; view: ViewKind; playing: boolean; phase: UiPhase }) {
  const { state, actions } = useStore();
  const v = row.video;
  const faved = state.favIds.includes(v.vid);
  const isHistory = view === "history";
  const isFav = view === "favorites";

  const play = (): void => {
    void actions.playVideo({ vid: v.vid, title: v.title, channel: v.channel, dur: v.dur });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      play();
    }
  };
  const onFav = (e: MouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    void actions.toggleFav(v.vid);
  };

  const metaLine = fmtMetaLine({ pub: v.pub, view_count: v.view_count, live: v.live, unread: v.unread && !row.missing, now: state.nowTick });
  const channelLine = row.missing ? "订阅库里已没有这条视频（仍保留记录）" : v.channel;

  let line3: ReactNode;
  if (isHistory && row.missing) {
    line3 = (
      <>
        看到 {fmtPos(row.watched_s ?? 0)}
        <span className="badge-gone">已失效</span>
      </>
    );
  } else if (isHistory) {
    const total = row.hist_dur && row.hist_dur > 0 ? row.hist_dur : v.dur;
    line3 = (
      <>
        看到 {fmtPos(row.watched_s ?? 0)}
        {total > 0 ? ` / 共 ${fmtDur(total)}` : ""}
        {row.at ? ` · ${fmtRelative(row.at, state.nowTick)}` : ""}
      </>
    );
  } else {
    line3 = (
      <>
        {metaLine.text}
        {metaLine.unread && (
          <>
            {metaLine.text ? " · " : ""}
            <span className="new-flag">新</span>
          </>
        )}
        {isFav && row.at ? ` · 收藏于 ${fmtRelative(row.at, state.nowTick)}` : ""}
      </>
    );
  }

  return (
    <article
      className={`vrow${playing ? " on" : ""}${row.missing ? " missing" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`${playing ? (phase === "paused" ? "继续播放" : phase === "resolving" ? "正在解析" : "正在播放") : "播放"}：${v.title}${v.channel ? ` · ${v.channel}` : ""}${v.unread && !row.missing ? " · 未读" : ""}`}
      aria-current={playing ? "true" : undefined}
      onClick={play}
      onKeyDown={onKeyDown}
    >
      <div className={`thumb ${gradientClass(v.vid)}`} aria-hidden="true">
        {playing ? (
          <span className="thumb-state">
            {phase === "resolving" ? (
              <>
                <span className="spinner sm" />
                解析中
              </>
            ) : phase === "paused" ? (
              <>
                <Icon name="pause" size={12} />
                已暂停
              </>
            ) : (
              <span className="eq" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
        ) : (
          <span className="glyph">
            <Icon name="playOutline" size={28} />
          </span>
        )}
        {v.live && <span className="badge-live tag">直播</span>}
        <span className="dur">{v.live ? "LIVE" : fmtDur(v.dur)}</span>
      </div>

      <div className="meta">
        <div className="t">{v.title}</div>
        <div className="s">{channelLine}</div>
        <div className="m">{line3}</div>
        {isHistory && !row.missing && (
          <div className="row-progress" aria-hidden="true">
            <i style={{ width: `${Math.round(rowProgress(row) * 100)}%` }} />
          </div>
        )}
      </div>

      <button
        type="button"
        className={`fav${faved ? " on" : ""}`}
        aria-pressed={faved}
        aria-label={faved ? `取消收藏：${v.title}` : `收藏：${v.title}`}
        title={faved ? "取消收藏" : "收藏"}
        onClick={onFav}
      >
        <Icon name="star" size={16} />
      </button>
    </article>
  );
}
