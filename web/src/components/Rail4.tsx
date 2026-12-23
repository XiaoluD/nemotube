// Rail4：四栏壳第一栏 —— 64px 图标轨（§26 拍板：左轨 = 平台 ×3 + 导航 5 + 设置 + 账号）
//   · 平台键：role="tablist" + role="tab" aria-selected，点击 → actions.switchPlatform（各平台独立用户体系）
//   · 导航键：首页 / 订阅 / 历史 / 收藏 / 稍后看（全部作用于当前平台）+ 抖音「喜欢」+ 全平台「下载」；aria-current="page"
//   · 全局播放清单（需求 12）：独立组，用 .rl-sep 横线与导航隔开；角标 = 清单条数
//   · 平台键右下角状态点：绿 = 已登录，灰 = 匿名（三平台各自独立账号：YouTube TV 设备码；B站 扫码/Cookie；抖音 内置登录窗/Cookie）
//   · 选中配方照小丑鱼图标轨：brand-soft 底 + brand 字 + 左缘 3px 光条（.rl-btn.on::before）
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";
import { PLATFORMS, PLATFORM_LABEL, type Platform } from "../store/state";

type NavKey = "home" | "subs" | "history" | "favorites" | "watchlater" | "likes" | "downloads";

const PLAT_ICON: Record<Platform, IconName> = { youtube: "tube", bili: "monitor", douyin: "live" };

export function Rail4() {
  const { state, actions } = useStore();
  const { ui, view, auth, platAuth } = state;
  const platform = ui.platform;

  let active: NavKey | null = null;
  if (ui.page === "home") active = "home";
  else if (ui.page === "likes") active = "likes";
  else if (ui.page === "downloads") active = "downloads";
  else if (ui.page === "list")
    active = view === "history" ? "history" : view === "favorites" ? "favorites" : view === "watchlater" ? "watchlater" : "subs";
  const plOn = ui.page === "playlist";

  const items: { key: NavKey; icon: IconName; label: string; go: () => void; num?: number }[] = [
    { key: "home", icon: "home", label: "首页", go: () => actions.openHome() },
    {
      key: "subs",
      icon: "inbox",
      label: "订阅",
      go: () => actions.openSubs(),
      num: platform === "youtube" ? state.catalog.reduce((n, v) => n + (v.unread && !v.gone ? 1 : 0), 0) : 0,
    },
    { key: "history", icon: "history", label: "历史", go: () => actions.openHistory() },
    { key: "favorites", icon: "star", label: "收藏", go: () => actions.openFavorites() },
    { key: "watchlater", icon: "clock", label: "稍后看", go: () => actions.openWatchLater() },
    /* 需求 9：抖音专门的「喜欢」 */
    ...(platform === "douyin"
      ? [{ key: "likes" as NavKey, icon: "heart" as IconName, label: "喜欢", go: () => actions.openDyLikes() }]
      : []),
    /* 需求 10：全平台「下载」 */
    { key: "downloads", icon: "download", label: "下载", go: () => actions.openDownloads() },
  ];

  const settingsOn = ui.settingsTab !== null;
  const ytLogged = auth.logged_in && !!auth.account;
  const biliLogged = platAuth.bili.logged_in && !!platAuth.bili.account;
  const dyLogged = platAuth.dy.logged_in && !!platAuth.dy.account;
  /** 平台登录态（三平台各自独立账号：P4 起 B站 / 抖音 也真实登录） */
  const loggedOf = (p: Platform): boolean => (p === "youtube" ? ytLogged : p === "bili" ? biliLogged : dyLogged);

  const curLogged = loggedOf(platform);
  const curName =
    platform === "youtube" ? (auth.account?.name ?? "") : platform === "bili" ? (platAuth.bili.account?.name ?? "") : (platAuth.dy.account?.name ?? "");
  const acctLabel = curLogged ? "账号" : "登录";
  const acctTitle = curLogged ? `${PLATFORM_LABEL[platform]} 账号：${curName}` : `登录 ${PLATFORM_LABEL[platform]} 账号`;

  return (
    <nav className="rail4" aria-label="主导航">
      <span className="rl-logo" title="NemoTube" aria-hidden="true">
        <Icon name="play" size={18} />
      </span>

      <div className="rl-grp" role="tablist" aria-label="平台切换">
        {PLATFORMS.map((p) => {
          const on = platform === p;
          const logged = loggedOf(p);
          const tip = `${PLATFORM_LABEL[p]} · ${logged ? "已登录" : "匿名浏览（登录后在各自账号里同步）"}`;
          return (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={on}
              className={`rl-btn${on ? " on" : ""}`}
              aria-label={`切换到 ${PLATFORM_LABEL[p]}`}
              title={tip}
              onClick={() => actions.switchPlatform(p)}
            >
              <Icon name={PLAT_ICON[p]} size={20} />
              <span className={`rl-dot${logged ? " ok" : ""}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <span className="rl-sep" aria-hidden="true" />

      <div className="rl-grp">
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            className={`rl-btn${active === it.key ? " on" : ""}`}
            aria-current={active === it.key ? "page" : undefined}
            aria-label={`${PLATFORM_LABEL[platform]} ${it.label}`}
            title={`${it.label}（${PLATFORM_LABEL[platform]}）`}
            onClick={it.go}
          >
            <Icon name={it.icon} size={20} />
            {it.num && it.num > 0 ? (
              <span className="rl-num" aria-hidden="true">
                {it.num > 99 ? "99+" : it.num}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* 需求 12：全局播放清单 —— 横线隔开的独立组 */}
      <span className="rl-sep" aria-hidden="true" />
      <div className="rl-grp">
        <button
          type="button"
          className={`rl-btn${plOn ? " on" : ""}`}
          aria-current={plOn ? "page" : undefined}
          aria-label="全局播放清单"
          title={`全局播放清单${state.playlist.length > 0 ? ` · ${state.playlist.length} 条` : ""}`}
          onClick={() => actions.openPlaylist()}
        >
          <Icon name="list" size={20} />
          {state.playlist.length > 0 ? (
            <span className="rl-num" aria-hidden="true">
              {state.playlist.length > 99 ? "99+" : state.playlist.length}
            </span>
          ) : null}
        </button>
      </div>

      <span className="rl-sp" />

      <button
        type="button"
        className={`rl-btn${settingsOn ? " on" : ""}`}
        aria-pressed={settingsOn}
        aria-label="设置"
        title="设置（⌘,）"
        onClick={() => {
          if (settingsOn) actions.closeDrawer("settings");
          else actions.openSettings("appearance");
        }}
      >
        <Icon name="gear" size={20} />
      </button>
      <button
        type="button"
        className="rl-user"
        aria-label={acctTitle}
        title={`${acctLabel} · ${acctTitle}`}
        onClick={() => actions.openSettings("account")}
      >
        {curLogged && curName ? (
          <Avatar name={curName} size="xs" />
        ) : (
          <Icon name="user" size={16} />
        )}
      </button>
    </nav>
  );
}
