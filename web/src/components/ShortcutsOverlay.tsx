// ShortcutsOverlay：`?` 快捷键浮层（对齐基准 kt-help-dlg 的「三组键位行」；数据 = shortcuts.ts 的 SHORTCUT_GROUPS）
// 外壳类名 .kbd-help-scrim > .kbd-help —— **不复用 .settings-scrim / .settings**（契约 §4：那是全站弹层的唯一壳，
// 归设置 / 评论 / 搜索面板 / 确认框 / 添加源；本浮层不是 .settings 族）。
// 常驻挂载 + hidden 开合（契约 §4 硬约束：外壳常驻、开合只翻 hidden；display 挂 :not([hidden])，别压过 UA 的 [hidden]）。
// 关闭路径：点遮罩（target === currentTarget）/ 关闭键 / 再按 ? / Esc（reducer escape）→ 全走 actions.closeShortcuts()。
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import { SHORTCUT_GROUPS } from "./shortcuts";
import { useStore } from "../store/store";

export function ShortcutsOverlay() {
  const { state, actions } = useStore();
  const open = state.ui.shortcutsOpen;
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // 打开时焦点移到关闭键（键盘用户 Tab 起点；不写 aria-modal —— 契约 §4 / §7）
  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  return (
    <div
      className="kbd-help-scrim"
      hidden={!open}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) actions.closeShortcuts();
      }}
    >
      <div className="kbd-help" role="dialog" aria-label="快捷键">
        <div className="kbd-help-head">
          <span className="kbd-help-title">快捷键</span>
          <span className="kbd-help-hint">再按 ? 或 Esc 关闭</span>
          <button
            ref={closeRef}
            type="button"
            className="iconbtn"
            onClick={actions.closeShortcuts}
            aria-label="关闭快捷键浮层"
            title="关闭（Esc）"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="kbd-help-cols">
          {SHORTCUT_GROUPS.map((g) => (
            <section className="kbd-help-grp" key={g.title} aria-label={g.title}>
              <h3 className="kbd-help-grp-t">{g.title}</h3>
              {g.rows.map((row) => (
                <div className="kbd-help-row" key={row.label}>
                  <span className="kbd-help-lb">{row.label}</span>
                  <span className="kbd-help-keys">
                    {row.keys.map((k, i) => (
                      <kbd className="kbd" key={`${k}-${i}`}>
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
