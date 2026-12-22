// Vrail（64px · 契约 --vrail-w：≥961 为 64、≤960 为 0 并由 CSS display:none 收起）：
// 应用导航图标轨（对齐基准 19-railbar.js 的应用导航语义，不是域切换）：
//   全部更新 ｜（分隔线）收藏 · 历史 ｜（沉底）设置
// 契约 C-1：图标键 = `nav.vrail > button.iconbtn`（不再用 .vbtn / .domain）；纯图标无文字；
// `.on` + `aria-current="page"`（导航项）成对；设置键是开关型 → `.on` + `aria-pressed`。
// 已退场：品牌 mark（品牌字标进 rail-head）、皮肤/明暗轮转两键（回设置 › 外观）、视频/直播域键。
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import type { ViewKind } from "../store/state";

const NAV: { view: Extract<ViewKind, "inbox" | "favorites" | "history">; icon: IconName; label: string }[] = [
  { view: "favorites", icon: "star", label: "收藏" },
  { view: "history", icon: "clock", label: "历史" },
];

export function Vrail() {
  const { state, actions } = useStore();
  const { view, ui } = state;
  // 选中某个源（view = channel / playlist）时轨道不亮任何键；设置打开时设置键亮
  const inboxOn = view === "inbox";
  const settingsOn = ui.settingsTab !== null;

  return (
    <nav className="vrail" aria-label="主导航">
      <button
        type="button"
        className={`iconbtn${inboxOn ? " on" : ""}`}
        aria-current={inboxOn ? "page" : undefined}
        title={ui.railCollapsed ? "展开侧栏并看全部更新" : "全部更新"}
        aria-label="全部更新"
        onClick={() => {
          // 收起态下侧栏内的图钉键不可见：点轨上这颗先展开（基准轨道第一键同样兼作侧栏开关）
          if (ui.railCollapsed) actions.toggleRailCollapsed();
          actions.selectView("inbox");
        }}
      >
        <Icon name="inbox" size={20} />
      </button>

      <div className="vrail-div" aria-hidden="true" />

      {NAV.map((it) => {
        const on = view === it.view;
        return (
          <button
            key={it.view}
            type="button"
            className={`iconbtn${on ? " on" : ""}`}
            aria-current={on ? "page" : undefined}
            title={it.label}
            aria-label={it.label}
            onClick={() => actions.selectView(it.view)}
          >
            <Icon name={it.icon} size={20} />
          </button>
        );
      })}

      <div className="spacer" />

      <button
        type="button"
        className={`iconbtn${settingsOn ? " on" : ""}`}
        aria-pressed={settingsOn}
        title="设置（⌘,）"
        aria-label="设置"
        onClick={() => actions.openSettings("appearance")}
      >
        {/* 基准 #rb-settings：16px、描边略加粗（2.25） */}
        <Icon name="settings" size={16} strokeWidth={2.25} />
      </button>
    </nav>
  );
}
