// ErrorPanel：播放阶段 error 时盖在 stage 上的错误面板（不遮 rail，可继续切视图 / 改设置）。
// 错误码 + 中文一句 + 动作按钮全部由 core/errors.ts 的映射生成（Rust 只回 {code, detail?}）。
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { ACTION_LABEL, describeError, errorActions, specOf } from "../core/errors";

export function ErrorPanel() {
  const { state, actions } = useStore();
  const err = state.play.error;
  const boxRef = useRef<HTMLDivElement | null>(null);

  // 错误出现时把焦点移到主按钮（键盘可直接 Enter 重试 / 返回）
  useEffect(() => {
    if (!err) return;
    const el = boxRef.current?.querySelector<HTMLButtonElement>(".err-actions .btn-brand, .err-actions .btn");
    el?.focus();
  }, [err]);

  // QA P2-3：alertdialog 是模态 —— Tab / Shift+Tab 在面板内循环，不逃到背后的列表
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== "Tab") return;
    const box = boxRef.current;
    if (!box) return;
    const items = Array.from(box.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (e.shiftKey) {
      if (!active || active === first || !box.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !box.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!err || state.play.phase !== "error") return null;

  const spec = specOf(err.code);
  const text = describeError(err);
  const acts = errorActions(err.code);
  const showDetail = !!err.detail && !(err.detail.startsWith("limit:") && err.code === "YTDLP_FAIL_UNKNOWN");

  return (
    <div className="error-panel">
      <div
        className="err-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="err-title"
        aria-describedby="err-desc"
        ref={boxRef}
        onKeyDown={onKeyDown}
      >
        <div className="err-head">
          <span className="err-ic" aria-hidden="true">
            <Icon name="alert" size={22} />
          </span>
          <div className="err-heading">
            <h2 id="err-title">播放失败</h2>
            <code className="err-code" title="错误码（对照日志）">
              {err.code}
            </code>
          </div>
          <button type="button" className="btn btn-icon btn-ghost err-close" onClick={actions.dismissError} aria-label="关闭错误面板" title="关闭（Esc）">
            <Icon name="close" size={16} />
          </button>
        </div>

        <p className="err-text" id="err-desc">
          {text}
        </p>

        {showDetail && <p className="err-detail">详情：{err.detail}</p>}
        {state.play.title && <p className="err-target">目标：{state.play.title}</p>}

        <div className="err-actions">
          {acts.map((a, i) => (
            <button
              key={a}
              type="button"
              className={`btn${i === 0 ? " btn-brand" : ""}`}
              onClick={() => actions.handleAction(a)}
            >
              {ACTION_LABEL[a]}
            </button>
          ))}
          <button type="button" className="btn btn-ghost" onClick={actions.dismissError}>
            关闭
          </button>
        </div>

        {spec.unrecoverable && <p className="err-hint">这类错误通常重试也无法恢复：可以换一条视频，或去设置里检查 yt-dlp / mpv。</p>}
      </div>
    </div>
  );
}
