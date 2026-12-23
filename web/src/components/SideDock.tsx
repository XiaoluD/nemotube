// SideDock：左侧浮动 Dock（MyDouyin 式）—— 首页 / B站 / 抖音 / 订阅 / 搜索 / 历史 / 收藏 / 稍后看 + 沉底设置
// 契约：图标 + 11px 文字上下排；`.on` + aria-current="page"；设置键是开关型（.on + aria-pressed）。
// 不叫 vrail、不用 vbtn（contract.lint 规则 1 只管 Vrail.tsx，这里是全新组件）。
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";

type NavKey = "home" | "bili" | "douyin" | "subs" | "search" | "history" | "favorites" | "watchlater";

export function SideDock() {
  const { state, actions } = useStore();
  const { ui, view, auth } = state;
  const onList = ui.page === "list";
  let active: NavKey | null = null;
  if (ui.page === "home") active = ui.platform === "bili" ? "bili" : ui.platform === "douyin" ? "douyin" : "home";
  else if (ui.page === "search") active = "search";
  else if (onList)
    active = view === "history" ? "history" : view === "favorites" ? "favorites" : view === "watchlater" ? "watchlater" : "subs";

  const items: { key: NavKey; icon: IconName; label: string; go: () => void }[] = [
    { key: "home", icon: "home", label: "首页", go: () => actions.openHome() },
    { key: "bili", icon: "tube", label: "B站", go: () => actions.openBili() },
    { key: "douyin", icon: "live", label: "抖音", go: () => actions.openDouyin() },
    { key: "subs", icon: "users", label: "订阅", go: () => actions.openSubs() },
    { key: "search", icon: "search", label: "搜索", go: () => actions.openSearch() },
    { key: "history", icon: "history", label: "历史", go: () => actions.openHistory() },
    { key: "favorites", icon: "star", label: "收藏", go: () => actions.openFavorites() },
    { key: "watchlater", icon: "clock", label: "稍后看", go: () => actions.openWatchLater() },
  ];

  const settingsOn = ui.settingsTab !== null;
  const unread = state.catalog.reduce((n, v) => n + (v.unread && !v.gone ? 1 : 0), 0);

  return (
    <nav className="side-dock" aria-label="主导航">
      <div className="dock-brand" aria-hidden="true">
        <Icon name="tube" size={22} />
      </div>
      <div className="dock-list">
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            className={`dock-btn${active === it.key ? " on" : ""}`}
            aria-current={active === it.key ? "page" : undefined}
            aria-label={it.label}
            title={it.label}
            onClick={it.go}
          >
            <span className="dock-ico">
              <Icon name={it.icon} size={22} />
              {it.key === "subs" && unread > 0 ? <span className="dock-dot" aria-hidden="true" /> : null}
            </span>
            <span className="dock-lbl">{it.label}</span>
          </button>
        ))}
      </div>
      <div className="dock-foot">
        <button
          type="button"
          className="dock-btn dock-user"
          onClick={() => actions.openSettings("account")}
          aria-label={auth.logged_in && auth.account ? `账号：${auth.account.name}` : "账号（未登录）"}
          title={auth.logged_in && auth.account ? `账号：${auth.account.name}` : "登录 YouTube 账号"}
        >
          {auth.logged_in && auth.account ? (
            <Avatar name={auth.account.name} size="xs" />
          ) : (
            <span className="dock-ico">
              <Icon name="user" size={22} />
            </span>
          )}
          <span className="dock-lbl">{auth.logged_in && auth.account ? "账号" : "登录"}</span>
        </button>
        <button
          type="button"
          className={`dock-btn${settingsOn ? " on" : ""}`}
          aria-pressed={settingsOn}
          aria-label="设置"
          title="设置（⌘,）"
          onClick={() => {
            if (settingsOn) actions.closeDrawer("settings");
            else actions.openSettings("appearance");
          }}
        >
          <span className="dock-ico">
            <Icon name="gear" size={22} />
          </span>
          <span className="dock-lbl">设置</span>
        </button>
      </div>
    </nav>
  );
}
