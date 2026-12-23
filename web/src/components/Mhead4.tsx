// Mhead4：四栏壳中栏头（§24 / §26 → 需求 15：搜索框已移到首页 HomeSearch，这里只留面包屑 + 账号胶囊）
//   · 面包屑：平台名 › 当前页（首页 / 搜索：关键词 / 频道 › 频道名 / 观看历史 / 收藏 / 稍后观看 / 订阅 › 源名）
//   · 账号胶囊：三平台各读各的登录态（YouTube = auth；B站 / 抖音 = platAuth），点开设置 → 账号
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";
import { selectRail } from "../store/selectors";
import { PLATFORM_LABEL } from "../store/state";

export function Mhead4() {
  const { state, actions } = useStore();
  const { ui, play, view, auth, ytchannel, searches, knownSources, catalog, playlistTotals, platAuth } = state;
  // 搜索状态按平台各自独立（state.searches[youtube|bili|douyin]），面包屑只读当前平台那一份
  const search = searches[ui.platform];

  const backOverlay = play.overlay;
  const canBack = backOverlay || ui.page !== "home";
  const pLabel = PLATFORM_LABEL[ui.platform];
  const sourceName = (() => {
    if (ui.page !== "list") return "";
    if (view === "history") return "观看历史";
    if (view === "favorites") return "收藏";
    if (view === "watchlater") return "稍后观看";
    if (view !== "channel" && view !== "playlist") return "订阅";
    const rail = selectRail({ catalog, knownSources, playlistTotals });
    return rail.sources.find((s) => s.id === state.srcId)?.name ?? "订阅";
  })();

  /** 面包屑各段：末段高亮（.mc.on） */
  const crumbs: string[] = (() => {
    if (backOverlay) return [pLabel, state.watch.detail?.title ?? play.title ?? "正在播放"];
    if (ui.page === "home") return [pLabel, "首页"];
    if (ui.page === "search") return [pLabel, search.q ? `搜索：${search.q}` : "搜索"];
    if (ui.page === "ytchannel") return [pLabel, "频道", ytchannel.data?.name ?? "频道"];
    if (ui.page === "likes") return [pLabel, "喜欢"];
    if (ui.page === "downloads") return [pLabel, "下载"];
    if (ui.page === "playlist") return ["全局播放清单"];
    if (view === "channel" || view === "playlist") return [pLabel, "订阅", sourceName || "订阅"];
    return [pLabel, sourceName || "订阅"];
  })();

  // 账号胶囊：三平台各读各的登录态（YouTube = auth；B站 / 抖音 = platAuth，与 Rail4 / ListCol 同源）
  const ytOn = ui.platform === "youtube";
  const platAuthCur = ui.platform === "bili" ? platAuth.bili : ui.platform === "douyin" ? platAuth.dy : null;
  const logged = ytOn ? auth.logged_in && !!auth.account : !!platAuthCur?.logged_in && !!platAuthCur.account;
  const acctName = ytOn ? (auth.account?.name ?? "") : (platAuthCur?.account?.name ?? "");
  const acctTip = logged ? `${pLabel} 账号：${acctName}` : `登录 ${pLabel} 账号`;

  return (
    <header className="mhead4">
      <div className="mh-left">
        {canBack ? (
          <button
            type="button"
            className="mh-back"
            onClick={() => actions.goBack()}
            aria-label="返回"
            title="返回（Esc）"
          >
            <Icon name="arrowLeft" size={18} />
          </button>
        ) : null}
        <div className="mh-crumb" aria-label="当前位置">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={`${i}-${c}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                {i > 0 ? (
                  <span className="msep" aria-hidden="true">
                    <Icon name="chevronRight" size={12} />
                  </span>
                ) : null}
                <span className={last ? "mc on" : "mc"} title={c}>
                  {c}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="mh-right">
        <button
          type="button"
          className="tb2-user"
          onClick={() => actions.openSettings("account")}
          title={acctTip}
          aria-label={acctTip}
        >
          {logged && acctName ? (
            <>
              <Avatar name={acctName} size="xs" />
              <span className="tb2-uname">{acctName}</span>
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
