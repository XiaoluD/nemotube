// 提示层：自动连播倒计时（3s）· SponsorBlock 跳过提示（8s，可撤销）· 通用 toast（info / ok / error，可带动作按钮）
// 全部堆叠在 .toast-stack（P0-9：右下角 20/20，z = var(--z-toast)）；pointer-events 只在单个 toast 上开启。
// 注意：toast-ok / toast-error 只作语义标记，不再换底色（P0-9 统一深底白字）。
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";

const SKIP_LABEL: Record<string, string> = {
  sponsor: "赞助",
  intro: "片头",
  selfpromo: "自我推广",
  interaction: "互动提醒",
  outro: "片尾",
  music_offtopic: "非音乐片段",
  preview: "预览片段",
  padding: "填充片段",
  poi_highlight: "精彩片段",
  filler: "凑数片段",
  exclusive_access: "会员推广",
  jumpscare: "惊吓片段",
};

function AutoplayToast() {
  const { state, actions } = useStore();
  const ap = state.autoplay;
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!ap) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [ap]);

  if (!ap) return null;
  const remain = Math.max(0, Math.ceil((ap.deadline - now) / 1000));
  return (
    <div className="toast toast-autonext" role="status" aria-live="polite">
      <Icon name="list" size={14} />
      <span className="toast-text">
        即将播放：{ap.title} · {remain}s
      </span>
      <button type="button" className="btn toast-act" onClick={actions.cancelAutoplay}>
        取消
      </button>
    </div>
  );
}

function SkipToast() {
  const { state, actions } = useStore();
  const ev = state.skip;
  if (!ev) return null;
  const label = SKIP_LABEL[ev.category] ?? ev.category;
  const secs = Math.max(1, Math.round(ev.to - ev.from));
  return (
    <div className="toast toast-skip" role="status" aria-live="polite">
      <Icon name="skipIntro" size={14} />
      <span className="toast-text">
        已跳过{label} {secs}s
      </span>
      <button type="button" className="btn toast-act" onClick={() => actions.undoSkip(ev.from)} title={`恢复到 ${Math.round(ev.from)}s`}>
        撤销
      </button>
    </div>
  );
}

export function ToastLayer() {
  const { state } = useStore();
  return (
    <div className="toast-stack" aria-label="通知">
      <AutoplayToast />
      <SkipToast />
      {state.toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role="status" aria-live="polite">
          <Icon name={t.kind === "ok" ? "check" : t.kind === "error" ? "alert" : "info"} size={14} />
          <span className="toast-text">{t.text}</span>
          {t.actionLabel && t.onAction && (
            <button
              type="button"
              className="btn toast-act"
              onClick={() => {
                const fn = t.onAction;
                if (fn) fn();
              }}
            >
              {t.actionLabel}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
