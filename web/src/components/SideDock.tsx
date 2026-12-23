// SideDock：左侧浮动 Dock —— 顶部「平台切换卡」（YouTube / B站 / 抖音 同级，各有独立用户体系）
//   + 导航（首页 / 订阅 / 搜索 / 历史 / 收藏 / 稍后看，全部作用于当前平台）+ 沉底账号 / 设置
// 契约：图标 + 11px 文字上下排；`.on` + aria-current="page"；设置键是开关型（.on + aria-pressed）。
// 切换卡：role="tablist" + 每平台 role="tab" aria-selected，点击 → actions.switchPlatform（保留当前页，切到该平台数据）。
// 不叫 vrail、不用 vbtn（contract.lint 规则 1 只管 Vrail.tsx，这里是全新组件）。
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";
import { PLATFORMS, PLATFORM_LABEL, type Platform } from "../store/state";

type NavKey = "home" | "subs" | "search" | "history" | "favorites" | "watchlater";

const PLAT_ICON: Record<Platform, IconName> = { youtube: "tube", bili: "monitor", douyin: "live" };
/** 切换卡上的短名（60px 宽按钮里 YouTube 用全名，其余用中文短名） */
const PLAT_LABEL_SHORT: Record<Platform, string> = { youtube: "YouTube", bili: "B站", douyin: "抖音" };

export function SideDock() {
  const { state, actions } = useStore();
  const { ui, view, auth } = state;
  const platform = ui.platform;

  let active: NavKey | null = null;
  if (ui.page === "home") active = "home";
  else if (ui.page === "search") active = "search";
  else if (ui.page === "list")
    active = view === "history" ? "history" : view === "favorites" ? "favorites" : view === "watchlater" ? "watchlater" : "subs";

  const items: { key: NavKey; icon: IconName; label: string; go: () => void }[] = [
    { key: "home", icon: "home", label: "首页", go: () => actions.openHome() },
    { key: "subs", icon: "users", label: "订阅", go: () => actions.openSubs() },
    { key: "search", icon: "search", label: "搜索", go: () => actions.openSearch() },
    { key: "history", icon: "history", label: "历史", go: () => actions.openHistory() },
    { key: "favorites", icon: "star", label: "收藏", go: () => actions.openFavorites() },
    { key: "watchlater", icon: "clock", label: "稍后看", go: () => actions.openWatchLater() },
  ];

  const settingsOn = ui.settingsTab !== null;
  /** 订阅红点：仅 YouTube 有本地源 / 账号订阅动态，其它平台不显示 */
  const unread = platform === "youtube" ? state.catalog.reduce((n, v) => n + (v.unread && !v.gone ? 1 : 0), 0) : 0;

  // 沉底账号键：按当前平台各自的用户体系显示（YouTube = 账号/登录；B站/抖音 = 匿名）
  const ytLogged = auth.logged_in && !!auth.account;
  const acctLabel = platform === "youtube" ? (ytLogged ? "账号" : "登录") : "匿名";
  const acctTitle =
    platform === "youtube"
      ? ytLogged && auth.account
        ? `YouTube 账号：${auth.account.name}`
        : "登录 YouTube 账号"
      : `${PLATFORM_LABEL[platform]} · 匿名浏览（无需登录）`;

  return (
    <nav className="side-dock" aria-label="主导航">
      <div className="plat-switch" role="tablist" aria-label="平台切换">
        <div className="plat-cap" aria-hidden="true">
          平台
        </div>
        {PLATFORMS.map((p) => {
          const on = platform === p;
          return (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={on}
              className={`plat-btn${on ? " on" : ""}`}
              aria-label={`切换到 ${PLATFORM_LABEL[p]}`}
              title={`切换到 ${PLATFORM_LABEL[p]}（独立的订阅 · 搜索 · 历史 · 收藏 · 稍后看）`}
              onClick={() => actions.switchPlatform(p)}
            >
              <span className="dock-ico">
                <Icon name={PLAT_ICON[p]} size={20} />
              </span>
              <span className="dock-lbl">{PLAT_LABEL_SHORT[p]}</span>
            </button>
          );
        })}
      </div>
      <div className="dock-list">
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            className={`dock-btn${active === it.key ? " on" : ""}`}
            aria-current={active === it.key ? "page" : undefined}
            aria-label={`${PLATFORM_LABEL[platform]} ${it.label}`}
            title={`${it.label}（${PLATFORM_LABEL[platform]}）`}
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
          aria-label={acctTitle}
          title={acctTitle}
        >
          {platform === "youtube" && ytLogged && auth.account ? (
            <Avatar name={auth.account.name} size="xs" />
          ) : (
            <span className="dock-ico">
              <Icon name="user" size={22} />
            </span>
          )}
          <span className="dock-lbl">{acctLabel}</span>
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
