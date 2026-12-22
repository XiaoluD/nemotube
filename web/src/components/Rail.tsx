// Rail（300px）：订阅源轨道 —— 订阅头（N 源 · M 有更新 + ＋）· 全部更新 / 历史 / 收藏 · 频道 · 播放列表 · 底部代理 + yt-dlp chip
import { useMemo, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { selectRail, type SourceView } from "../store/selectors";
import { avatarClass, initialOf } from "../core/format";
import type { ViewKind } from "../store/state";

export function Rail() {
  const { state, actions } = useStore();
  const rail = useMemo(
    () => selectRail({ catalog: state.catalog, knownSources: state.knownSources, playlistTotals: state.playlistTotals }),
    [state.catalog, state.knownSources, state.playlistTotals],
  );
  const probe = state.probe;
  const hasProxy = state.settings.tube.proxy.trim() !== "";

  let proxyChip: { cls: string; text: string; title: string };
  if (!probe) proxyChip = { cls: "", text: "代理检测中…", title: "正在检测代理与引擎" };
  else if (!probe.proxy.ok) proxyChip = { cls: "chip-danger", text: hasProxy ? "代理不通" : "直连异常", title: "代理 preflight 失败 · 点击打开设置" };
  else if (!hasProxy) proxyChip = { cls: "chip-ok", text: "直连", title: "未配置代理，直连 · 点击打开设置" };
  else if (probe.proxy.ms > 800) proxyChip = { cls: "chip-warn", text: `代理 ${probe.proxy.ms}ms`, title: "代理延迟偏高（> 800ms）· 点击打开设置" };
  else proxyChip = { cls: "chip-ok", text: `代理 ${probe.proxy.ms}ms`, title: "代理连通（preflight 缓存 60s）· 点击打开设置" };

  let ytdlpChip: { cls: string; text: string; title: string };
  if (!probe) ytdlpChip = { cls: "", text: "yt-dlp …", title: "正在探测 yt-dlp" };
  else if (!probe.ytdlp.ok) ytdlpChip = { cls: "chip-danger", text: "yt-dlp 未找到", title: "没有找到 yt-dlp · 点击打开设置并复制安装命令" };
  else ytdlpChip = { cls: "", text: `yt-dlp ${probe.ytdlp.version || "ok"}`, title: `${probe.ytdlp.path}\n点击打开设置；或复制升级命令 yt-dlp -U` };

  return (
    <aside className="rail" aria-label="订阅">
      <div className="rail-head">
        <span className="rail-title">订阅</span>
        <span className="rail-sub">
          {rail.sourceCount} 源 · {rail.updatedSourceCount} 有更新
        </span>
        <button
          type="button"
          className="btn btn-icon btn-ghost rail-add"
          onClick={actions.openAddSource}
          title="添加订阅源（@handle / 频道 / 播放列表）"
          aria-label="添加订阅源"
        >
          <Icon name="plus" size={16} />
        </button>
      </div>

      <div className="rail-body" role="navigation" aria-label="视图与订阅源">
        <RailNav
          icon="inbox"
          label="全部更新"
          count={rail.unreadTotal}
          active={state.view === "inbox"}
          onClick={() => actions.selectView("inbox")}
        />
        <RailNav
          icon="clock"
          label="历史"
          count={state.historyTotal}
          active={state.view === "history"}
          onClick={() => actions.selectView("history")}
        />
        <RailNav
          icon="star"
          label="收藏"
          count={state.favTotal}
          active={state.view === "favorites"}
          onClick={() => actions.selectView("favorites")}
        />

        {rail.channels.length > 0 && <div className="rail-grp">频道</div>}
        {rail.channels.map((s) => (
          <SourceItem key={s.id} src={s} view="channel" active={state.view === "channel" && state.srcId === s.id} />
        ))}

        {rail.playlists.length > 0 && <div className="rail-grp">播放列表</div>}
        {rail.playlists.map((s) => (
          <SourceItem key={s.id} src={s} view="playlist" active={state.view === "playlist" && state.srcId === s.id} />
        ))}

        {rail.sourceCount === 0 && (
          <div className="rail-empty">
            <p className="rail-empty-b">还没有订阅源</p>
            <p>点左侧「订阅」栏右上角的 ＋，粘贴频道、@handle 或播放列表链接</p>
            <button type="button" className="btn btn-brand btn-sm rail-empty-act" onClick={actions.openAddSource}>
              <Icon name="plus" size={14} />
              添加订阅源
            </button>
          </div>
        )}
      </div>

      <div className="rail-foot">
        <button
          type="button"
          className={`chip ${proxyChip.cls}`}
          onClick={() => actions.openSettings("network")}
          title={proxyChip.title}
          aria-label={`${proxyChip.text}，打开网络设置`}
        >
          <Icon name="link" size={12} />
          {proxyChip.text}
        </button>
        <button
          type="button"
          className={`chip ${ytdlpChip.cls}`}
          onClick={() => actions.openSettings("network")}
          title={ytdlpChip.title}
          aria-label={`${ytdlpChip.text}，打开引擎设置`}
        >
          {ytdlpChip.text}
        </button>
      </div>
    </aside>
  );
}

function RailNav(props: { icon: "inbox" | "clock" | "star"; label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`rail-item${props.active ? " on" : ""}`}
      onClick={props.onClick}
      aria-current={props.active ? "page" : undefined}
    >
      <Icon name={props.icon} size={16} className="ic-sm" />
      <span className="rail-label">{props.label}</span>
      {props.count > 0 && <span className="cnt">{props.count}</span>}
    </button>
  );
}

function SourceItem({ src, view, active }: { src: SourceView; view: Extract<ViewKind, "channel" | "playlist">; active: boolean }) {
  const { actions } = useStore();
  const select = (): void => actions.selectView(view, src.id);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select();
    }
  };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    actions.openMenu(src.id, e.clientX, e.clientY);
  };
  const badge = view === "channel" ? src.unread : src.total;
  const errTip = src.last_error ? `上次刷新失败：${src.last_error}` : null;

  return (
    <div
      className={`rail-item rail-src${active ? " on" : ""}${src.last_error ? " warn" : ""}`}
      role="button"
      tabIndex={0}
      aria-current={active ? "page" : undefined}
      aria-label={`${src.name}${badge > 0 ? `，${view === "channel" ? `${badge} 个未读` : `${badge} 条`}` : ""}${errTip ? `，${errTip}` : ""}。右键或按菜单键更多操作`}
      title={errTip ? `${src.name} · ${errTip}` : `${src.name}\n右键：刷新 / 重命名 / 删除`}
      onClick={select}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
    >
      {view === "channel" ? (
        <span className={`av ${avatarClass(src.name)}`} aria-hidden="true">
          {initialOf(src.name)}
        </span>
      ) : (
        <Icon name="list" size={16} className="ic-sm" />
      )}
      <span className="rail-label">{src.name}</span>
      {src.last_error && <span className="dot-warn" aria-hidden="true" />}
      {badge > 0 && <span className="cnt">{badge}</span>}
      <button
        type="button"
        className="rail-more"
        aria-label={`${src.name} 的更多操作（刷新 / 重命名 / 删除）`}
        title="更多操作"
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          actions.openMenu(src.id, r.left - 4, r.bottom + 4);
        }}
      >
        <Icon name="more" size={14} />
      </button>
    </div>
  );
}
