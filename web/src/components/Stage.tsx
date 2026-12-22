// Stage（弹性）：stage 头（标题 + 排序副标 + 工具：只看未读 / 刷新 / 清空历史 / 列表-网格）+ 列表或网格 + 空态
// 覆盖态（PlayerOverlay）与 ErrorPanel 以绝对定位盖在 .stage-wrap 上：Stage 始终挂载 → 返回列表时滚动位置天然保留。
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";
import { VideoRow } from "./VideoRow";
import { VideoCard } from "./VideoCard";
import { useStore } from "../store/store";
import { selectRail, selectViewMeta } from "../store/selectors";
import { ACTION_LABEL, ACTION_PAYLOAD } from "../core/errors";

export function Stage() {
  const { state, actions } = useStore();
  const scrollRef = useRef<HTMLElement | null>(null);
  const rail = useMemo(
    () => selectRail({ catalog: state.catalog, knownSources: state.knownSources, playlistTotals: state.playlistTotals }),
    [state.catalog, state.knownSources, state.playlistTotals],
  );
  const meta = selectViewMeta(state, rail);
  const { view, unreadOnly, stage, play, ui } = state;
  const mode = state.settings.tube.ui.view_mode;
  const isInbox = view === "inbox";
  const isHistory = view === "history";
  const currentSrc = state.srcId ? rail.sources.find((s) => s.id === state.srcId) : undefined;

  // 切视图 / 切源：回到列表顶部（覆盖态返回列表不走这里，滚动位置保留）
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [view, state.srcId]);

  const canRefresh = isInbox || view === "channel" || view === "playlist";
  const refreshing = ui.refreshing;
  const onRefresh = (): void => {
    if (view === "channel" || view === "playlist") {
      if (currentSrc) void actions.refreshSource(currentSrc);
      else void actions.refreshAll();
    } else {
      void actions.refreshAll();
    }
  };
  const refreshTitle = view === "channel" || view === "playlist" ? `刷新「${currentSrc?.name ?? "当前源"}」` : `刷新全部订阅（${rail.sources.length} 个源；只刷 30 分钟内没刷过的）`;
  const activePlay = play.phase === "resolving" || play.phase === "playing" || play.phase === "paused";

  return (
    <section className="stage" aria-label={meta.title} ref={scrollRef}>
      <div className="stage-inner">
        <div className="stage-h">
          <h2>{meta.title}</h2>
          <span className="meta">{meta.subtitle}</span>
          <div className="stage-tools">
            {isInbox && (
              <button
                type="button"
                className={`chip pill-toggle${unreadOnly ? " on" : ""}`}
                aria-pressed={unreadOnly}
                onClick={() => actions.setUnreadOnly(!unreadOnly)}
                title={unreadOnly ? "只看未读（点击看全部）" : "只看未读（yt_list_videos filter=unread）"}
              >
                <Icon name="dot" size={10} />
                只看未读
              </button>
            )}
            {isHistory && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void actions.clearHistory()}
                title="清空观看历史（先确认）"
                aria-label="清空观看历史"
                disabled={state.historyTotal === 0}
              >
                <Icon name="close" size={14} />
                清空历史
              </button>
            )}
            {canRefresh && (
              <button
                type="button"
                className={`btn btn-icon btn-ghost refresh${refreshing ? " spinning" : ""}`}
                onClick={onRefresh}
                title={refreshTitle}
                aria-label={refreshTitle}
                aria-busy={refreshing}
                disabled={refreshing}
              >
                <Icon name="refresh" size={16} className="ic-sm" />
              </button>
            )}
            <div className="seg" role="group" aria-label="列表 / 网格">
              <button
                type="button"
                className={`btn btn-icon btn-ghost${mode === "list" ? " on" : ""}`}
                aria-pressed={mode === "list"}
                onClick={() => actions.setViewMode("list")}
                title="列表视图"
                aria-label="列表视图"
              >
                <Icon name="list" size={16} />
              </button>
              <button
                type="button"
                className={`btn btn-icon btn-ghost${mode === "grid" ? " on" : ""}`}
                aria-pressed={mode === "grid"}
                onClick={() => actions.setViewMode("grid")}
                title="网格视图"
                aria-label="网格视图"
              >
                <Icon name="grid" size={16} />
              </button>
            </div>
          </div>
        </div>

        {stage.loading && stage.rows.length === 0 ? (
          <div className="list-wrap" aria-busy="true" aria-label="加载中">
            {Array.from({ length: 5 }, (_, i) => (
              <div className="vrow-skel" key={i}>
                <span className="sk sk-thumb" />
                <span className="sk-lines">
                  <span className="sk sk-t" />
                  <span className="sk sk-s" />
                  <span className="sk sk-m" />
                </span>
              </div>
            ))}
          </div>
        ) : stage.rows.length === 0 ? (
          <EmptyStage view={view} unreadOnly={unreadOnly} hasSources={rail.sourceCount > 0} />
        ) : mode === "grid" ? (
          <div className="grid-wrap">
            {stage.rows.map((row) => (
              <VideoCard
                key={row.video.vid}
                row={row}
                view={view}
                playing={activePlay && play.vid === row.video.vid}
                phase={play.phase}
              />
            ))}
          </div>
        ) : (
          <div className="list-wrap">
            {stage.rows.map((row) => (
              <VideoRow
                key={row.video.vid}
                row={row}
                view={view}
                playing={activePlay && play.vid === row.video.vid}
                phase={play.phase}
              />
            ))}
          </div>
        )}

        {!stage.loading && stage.total > stage.rows.length && stage.rows.length > 0 && (
          <div className="stage-more">仅显示前 {stage.rows.length} 条，共 {stage.total} 条</div>
        )}
      </div>
    </section>
  );
}

function EmptyStage({ view, unreadOnly, hasSources }: { view: string; unreadOnly: boolean; hasSources: boolean }) {
  const { state, actions } = useStore();
  const ytdlpMissing = state.probe?.ytdlp.ok === false;
  let icon: "inbox" | "clock" | "star" | "film" = "film";
  let title = "这里还没有内容";
  let sub: ReactNode = "";
  let action: { label: string; onClick: () => void } | null = null;

  // A2（design-m1 改-2 / pm W6）：空库首启 —— 三步清单（真 <ol>，序号由 CSS 计数器生成）
  if (view === "inbox" && !hasSources) {
    return (
      <div className="empty">
        <Icon name="inbox" size={28} />
        <b>还没有订阅源</b>
        <span>点左侧「订阅」栏右上角的 ＋，粘贴频道、@handle 或播放列表链接</span>
        <ol className="empty-steps">
          <li className={`empty-step${ytdlpMissing ? " empty-step-warn" : ""}`}>
            <b>{ytdlpMissing ? "先装 yt-dlp（当前没找到）" : "装好 yt-dlp"}</b>
            <span>抓取订阅和视频直链都靠它；终端执行一次即可。</span>
            <button
              type="button"
              className="btn btn-sm empty-step-act"
              onClick={() => actions.handleAction("copy_install_cmd")}
              title={ACTION_PAYLOAD.copy_install_cmd?.toast}
            >
              {ACTION_LABEL.copy_install_cmd}
            </button>
          </li>
          <li className="empty-step">
            <b>添加订阅源</b>
            <span>频道主页、@handle 或播放列表链接都行。</span>
            <button type="button" className="btn btn-brand empty-act empty-step-act" onClick={actions.openAddSource}>
              添加订阅源
            </button>
          </li>
          <li className="empty-step">
            <b>或者直接搜一条播</b>
            <span>按 ⌘K 搜标题，或粘贴视频链接，选中即开始播放。</span>
          </li>
        </ol>
      </div>
    );
  }

  if (view === "inbox") {
    icon = "inbox";
    if (unreadOnly) {
      title = "没有未读视频";
      sub = "切到「全部」看看已经读过的；或者点 ↻ 刷新订阅";
      action = { label: "看全部", onClick: () => actions.setUnreadOnly(false) };
    } else {
      title = "订阅库里还没有视频";
      sub = "点 stage 头的 ↻ 刷新订阅，或者用 ⌘K 搜索 / 粘贴链接直接播";
    }
  } else if (view === "history") {
    icon = "clock";
    title = "还没看过视频";
    sub = "点开任意一条视频，就会出现在这里（起播即写）";
  } else if (view === "favorites") {
    icon = "star";
    title = "还没有收藏";
    sub = (
      <>
        把鼠标移到列表行尾，点 <Icon name="star" size={12} /> 收藏
      </>
    );
  } else {
    icon = "film";
    title = "这个源还没有视频";
    sub = "点 stage 头的 ↻ 刷新一下；若后端首次拉取较慢，请稍候";
  }

  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <b>{title}</b>
      {sub && <span>{sub}</span>}
      {action && (
        <button type="button" className="btn btn-brand empty-act" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
