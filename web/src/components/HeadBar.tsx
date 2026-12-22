// HeadBar：顶栏（返回键 + 页面标题 + 居中大搜索框 + 账号胶囊）—— MyDouyin 式内容客户端顶栏
// 搜索框：回车 → actions.submitSearch（11 位 ID / YouTube 链接直接播；频道链接进频道页；其它进搜索页）
// ⌘F 聚焦（ui.searchTick 信号）；输入框里按 Esc 先清空 / 失焦，不触发全局返回。
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";
import { selectRail } from "../store/selectors";

export function HeadBar() {
  const { state, actions } = useStore();
  const { ui, play, view, auth, ytchannel, search, knownSources, catalog, playlistTotals } = state;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [q, setQ] = useState("");

  // 打开搜索页（ui.searchTick 变化）→ 聚焦并选中搜索框
  useEffect(() => {
    if (ui.searchTick > 0) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [ui.searchTick]);

  useEffect(() => {
    if (ui.page === "search" && search.q) setQ(search.q);
  }, [ui.page, search.q]);

  const backOverlay = play.overlay;
  const canBack = backOverlay || ui.page !== "home";
  const onChannelPage = ui.page === "ytchannel";
  const sourceName = (() => {
    if (ui.page !== "list") return "";
    if (view === "history") return "观看历史";
    if (view === "favorites") return "收藏";
    if (view !== "channel" && view !== "playlist") return "订阅";
    const rail = selectRail({ catalog, knownSources, playlistTotals });
    return rail.sources.find((s) => s.id === state.srcId)?.name ?? "订阅";
  })();
  const title = backOverlay
    ? state.watch.detail?.title ?? play.title ?? "正在播放"
    : ui.page === "home"
      ? "首页"
      : ui.page === "search"
        ? search.q
          ? `搜索：${search.q}`
          : "搜索"
        : onChannelPage
          ? ytchannel.data?.name ?? "频道"
          : sourceName || "订阅";

  const onSubmit = (): void => {
    void actions.submitSearch(q);
    inputRef.current?.blur();
  };

  return (
    <header className="topbar tb2">
      <div className="tb2-left">
        {canBack ? (
          <button
            type="button"
            className="iconbtn tb2-back"
            onClick={() => actions.goBack()}
            aria-label="返回"
            title="返回（Esc）"
          >
            <Icon name="arrowLeft" size={20} />
          </button>
        ) : null}
        <div className="tb2-title" title={title}>
          {title}
        </div>
      </div>

      <form
        className="tb2-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <Icon name="search" size={18} />
        <input
          ref={inputRef}
          className="tb2-input"
          type="search"
          placeholder="搜索 YouTube 视频、频道或粘贴链接 / ID"
          aria-label="搜索 YouTube 视频、频道或粘贴链接或 ID"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              if (q) setQ("");
              else (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <button type="submit" className="tb2-go" aria-label="搜索">
          搜索
        </button>
      </form>

      <div className="tb2-right">
        <button
          type="button"
          className="tb2-user"
          onClick={() => actions.openSettings("account")}
          title={auth.logged_in && auth.account ? `账号：${auth.account.name}` : "登录 YouTube 账号"}
          aria-label={auth.logged_in && auth.account ? `账号：${auth.account.name}` : "登录 YouTube 账号"}
        >
          {auth.logged_in && auth.account ? (
            <>
              <Avatar name={auth.account.name} size="xs" />
              <span className="tb2-uname">{auth.account.name}</span>
            </>
          ) : (
            <>
              <span className="av av-xs a1" aria-hidden="true">
                <Icon name="user" size={14} />
              </span>
              <span className="tb2-uname">未登录</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
