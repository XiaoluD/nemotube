// Topbar（52px）：只有在播面包屑 —— 24px 圆形台标 + 当前播放标题（未播显示「未播放」）+ 已播% 胶囊
// 对齐基准 TopBar.vue：顶栏可见控件 0 个（搜索在 rail 的 .rail-search；「播放链接」已删，⌘⇧V 仍可用）。
// 整条顶栏都是 Tauri 拖拽区（data-tauri-drag-region 写在每个会吃到鼠标的直接/后代元素上；Tauri v2 只认 e.target 自身）。
import { Icon } from "./Icon";
import { useStore } from "../store/store";

export function Topbar() {
  const { state } = useStore();
  const { play } = state;
  const hasPlay = !!play.vid && play.phase !== "idle" && play.phase !== "error";
  const title = hasPlay ? play.title ?? play.vid ?? "正在播放" : "未播放";
  const pct =
    hasPlay && play.duration > 0 ? Math.min(100, Math.max(0, Math.round((play.pos / play.duration) * 100))) : null;

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <span className="tb-logo" aria-hidden="true" data-tauri-drag-region>
          <Icon name="tube" size={16} />
        </span>
        <span className={hasPlay ? "tb-chan" : "tb-chan idle"} title={title} data-tauri-drag-region>
          {title}
        </span>
        {pct !== null && (
          <>
            <span className="tb-sep" aria-hidden="true" data-tauri-drag-region>
              ·
            </span>
            <span className="tb-pct" data-tauri-drag-region>
              已播 {pct}%
            </span>
          </>
        )}
      </div>
    </header>
  );
}
