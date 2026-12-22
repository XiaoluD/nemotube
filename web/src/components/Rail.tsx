// Rail（契约 --rail-w：300px；≤960 为 236px · 收起 = 0）：
//   rail-head  品牌字标「NemoTube」+ 版本胶囊 + ＋（加订阅源）+ 图钉（收起 / 展开）
//   rail-search-row  inline 过滤框 #q（⌘F 聚焦；输入即过滤本栏源列表 + 舞台列表行）
//   rail-body   频道 / 播放列表 两组源（导航三项「全部更新/收藏/历史」已搬去 64 轨 Vrail）
//   rail-foot   只读读数「N 源 · M 有更新」+ 第二行代理 / yt-dlp 两枚 chip
import { useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { filterSources, railQueryOf, selectRail, type SourceView } from "../store/selectors";
import { avatarClass, initialOf } from "../core/format";
import type { ViewKind } from "../store/state";

/** 版本胶囊：取 web/package.json 的 version（M1 · v0.1.0） */
const APP_VERSION = "v0.1.0";

export function Rail() {
  const { state, actions } = useStore();
  const rail = useMemo(
    () => selectRail({ catalog: state.catalog, knownSources: state.knownSources, playlistTotals: state.playlistTotals }),
    [state.catalog, state.knownSources, state.playlistTotals],
  );
  const probe = state.probe;
  const hasProxy = state.settings.tube.proxy.trim() !== "";
  const { railQuery, railFocusTick, railCollapsed } = state.ui;

  const searchRef = useRef<HTMLInputElement | null>(null);
  // ⌘F：railFocusTick 每次 +1 当聚焦信号（>0 才 focus，避开首屏抢焦）
  useEffect(() => {
    if (railFocusTick > 0) {
      const el = searchRef.current;
      if (el) {
        el.focus();
        if (el.value) el.select();
      }
    }
  }, [railFocusTick]);

  const q = railQueryOf(railQuery);
  const channels = filterSources(rail.channels, railQuery);
  const playlists = filterSources(rail.playlists, railQuery);
  const shownSources = channels.length + playlists.length;
  const noMatch = q !== "" && rail.sourceCount > 0 && shownSources === 0;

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
    <aside className={`rail${railCollapsed ? " collapsed" : ""}`} aria-label="订阅">
      <div className="rail-head">
        <span className="rht" title="NemoTube">
          <span className="rht-en">Nemo</span>
          <span className="rht-cn">Tube</span>
        </span>
        <span className="rht-ver" title={`NemoTube ${APP_VERSION}`}>
          {APP_VERSION}
        </span>
        <button
          type="button"
          className="iconbtn rail-add"
          onClick={actions.openAddSource}
          title="添加订阅源（@handle / 频道 / 播放列表）"
          aria-label="添加订阅源"
        >
          <Icon name="plus" size={16} />
        </button>
        <button
          type="button"
          className={`iconbtn rail-toggle${railCollapsed ? " on" : ""}`}
          onClick={actions.toggleRailCollapsed}
          aria-pressed={railCollapsed}
          aria-label={railCollapsed ? "展开侧栏" : "收起侧栏"}
          title={railCollapsed ? "展开侧栏" : "收起侧栏"}
        >
          <Icon name="panel" size={16} />
        </button>
      </div>

      <div className="rail-search-row" role="search">
        <label className="rail-search">
          <Icon name="search" size={16} />
          <input
            id="q"
            ref={searchRef}
            className="rail-search-input"
            type="search"
            placeholder="过滤订阅源…"
            value={railQuery}
            onChange={(e) => actions.setRailQuery(e.target.value)}
            aria-label="过滤订阅源"
          />
        </label>
      </div>

      <div className="rail-body" role="navigation" aria-label="订阅源">
        {channels.length > 0 && <div className="rail-grp">频道</div>}
        {channels.map((s) => (
          <SourceItem key={s.id} src={s} view="channel" active={state.view === "channel" && state.srcId === s.id} />
        ))}

        {playlists.length > 0 && <div className="rail-grp">播放列表</div>}
        {playlists.map((s) => (
          <SourceItem key={s.id} src={s} view="playlist" active={state.view === "playlist" && state.srcId === s.id} />
        ))}

        {noMatch && (
          <div className="rail-empty">
            <p className="rail-empty-b">没有匹配「{railQuery.trim()}」的订阅源</p>
            <p>换个关键词，或在下方清空过滤框</p>
            <button type="button" className="btn btn-sm rail-empty-act" onClick={() => actions.setRailQuery("")}>
              清空过滤
            </button>
          </div>
        )}

        {rail.sourceCount === 0 && (
          <div className="rail-empty">
            <p className="rail-empty-b">还没有订阅源</p>
            <p>点上方右侧的 ＋，粘贴频道、@handle 或播放列表链接</p>
            <button type="button" className="btn ok btn-sm rail-empty-act" onClick={actions.openAddSource}>
              <Icon name="plus" size={14} />
              添加订阅源
            </button>
          </div>
        )}
      </div>

      <div className="rail-foot">
        <div className="foot-row">
          {rail.sourceCount} 源 · {rail.updatedSourceCount} 有更新{q !== "" ? ` · 显示 ${shownSources} / ${rail.sourceCount}` : ""}
        </div>
        <div className="foot-chips">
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
      </div>
    </aside>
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
        <Icon name="list" size={16} />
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
