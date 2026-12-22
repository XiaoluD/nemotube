// 视频卡片（网格视图）：同一行数据的卡片化（DATA-MODEL ui.view_mode = "grid"）
import type { KeyboardEvent, MouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { rowProgress } from "../store/selectors";
import type { StageRow, UiPhase, ViewKind } from "../store/state";
import { fmtDur, fmtMetaLine, fmtPos, gradientClass } from "../core/format";

export function VideoCard({ row, view, playing, phase }: { row: StageRow; view: ViewKind; playing: boolean; phase: UiPhase }) {
  const { state, actions } = useStore();
  const v = row.video;
  const faved = state.favIds.includes(v.vid);
  const isHistory = view === "history";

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

  const metaLine = fmtMetaLine({ pub: v.pub, view_count: v.view_count, live: v.live, unread: false, now: state.nowTick });

  return (
    <article
      className={`vcard${playing ? " on" : ""}${row.missing ? " missing" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`${playing ? "正在播放" : "播放"}：${v.title}${v.channel ? ` · ${v.channel}` : ""}`}
      aria-current={playing ? "true" : undefined}
      onClick={play}
      onKeyDown={onKeyDown}
    >
      <div className={`thumb ${gradientClass(v.vid)}`}>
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
              <span className="eq">
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
        ) : (
          <span className="glyph" aria-hidden="true">
            <Icon name="playOutline" size={30} />
          </span>
        )}
        {v.live && <span className="badge-live tag">直播</span>}
        <span className="dur" aria-hidden="true">
          {v.live ? "LIVE" : fmtDur(v.dur)}
        </span>
        <button
          type="button"
          className={`fav card-fav${faved ? " on" : ""}`}
          aria-pressed={faved}
          aria-label={faved ? `取消收藏：${v.title}` : `收藏：${v.title}`}
          title={faved ? "取消收藏" : "收藏"}
          onClick={onFav}
        >
          <Icon name="star" size={15} />
        </button>
      </div>
      <div className="t">{v.title}</div>
      <div className="s">{row.missing ? "订阅库里已没有这条视频" : v.channel}</div>
      <div className="m">
        {isHistory ? (
          <>
            看到 {fmtPos(row.watched_s ?? 0)}
            {(row.hist_dur || v.dur) > 0 ? ` / 共 ${fmtDur(row.hist_dur || v.dur)}` : ""}
          </>
        ) : (
          <>
            {metaLine.text}
            {v.unread && !row.missing && (
              <>
                {metaLine.text ? " · " : ""}
                <span className="new-flag">新</span>
              </>
            )}
          </>
        )}
      </div>
      {isHistory && !row.missing && (
        <div className="row-progress" aria-hidden="true">
          <i style={{ width: `${Math.round(rowProgress(row) * 100)}%` }} />
        </div>
      )}
    </article>
  );
}
