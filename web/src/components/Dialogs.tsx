// 浮动层：订阅源右键/更多菜单（刷新 · 重命名 · 删除）· 确认对话框 · 重命名对话框
// 打开状态都在 store（state.menu / state.dialog）；Esc 由 store 的 escape 优先级统一关闭。
// 契约 §4：确认/重命名两个弹层常驻挂载、只翻 hidden；外壳 .settings-scrim > .settings.dialog；关闭只走 actions.closeDrawer("dialog")。
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { selectRail } from "../store/selectors";
import type { ConfirmDialog, RenameDialog } from "../store/state";

export function OverlayHost() {
  const { state } = useStore();
  const dialog = state.dialog;
  // 常驻挂载：关闭后保留最后一次内容（只翻 hidden），避免收起瞬间闪空 / 焦点丢失
  const lastConfirm = useRef<ConfirmDialog | null>(null);
  const lastRename = useRef<RenameDialog | null>(null);
  if (dialog?.kind === "confirm") lastConfirm.current = dialog;
  if (dialog?.kind === "rename") lastRename.current = dialog;
  return (
    <>
      {state.menu && <SourceMenu />}
      <ConfirmDialogView open={dialog?.kind === "confirm"} dialog={dialog?.kind === "confirm" ? dialog : lastConfirm.current} />
      <RenameDialogView open={dialog?.kind === "rename"} dialog={dialog?.kind === "rename" ? dialog : lastRename.current} />
    </>
  );
}

/* ══════════════ 订阅源菜单 ══════════════ */

function SourceMenu() {
  const { state, actions } = useStore();
  const menu = state.menu;
  const rail = useMemo(
    () => selectRail({ catalog: state.catalog, knownSources: state.knownSources, playlistTotals: state.playlistTotals }),
    [state.catalog, state.knownSources, state.playlistTotals],
  );
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onBlur = (): void => actions.closeDrawer("menu");
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onBlur);
    };
  }, [actions]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button.ctx-item")?.focus();
  }, [menu?.srcId]);

  if (!menu) return null;
  const src = rail.sources.find((s) => s.id === menu.srcId);
  if (!src) return null;

  const W = 196;
  const H = 132;
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - W - 8));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - H - 8));

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button.ctx-item") ?? []);
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      actions.closeDrawer("menu");
    }
  };

  const onScrim = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) actions.closeDrawer("menu");
  };

  return (
    <div className="menu-scrim" onMouseDown={onScrim} onContextMenu={(e) => { e.preventDefault(); actions.closeDrawer("menu"); }}>
      <div
        className="ctx-menu"
        role="menu"
        aria-label={`${src.name} 的操作`}
        ref={ref}
        style={{ left, top }}
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="ctx-head" title={src.url || src.id}>
          {src.name}
        </div>
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={() => {
            actions.closeDrawer("menu");
            void actions.refreshSource(src);
          }}
        >
          <Icon name="refresh" size={14} />
          刷新这个源
        </button>
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={() => {
            actions.closeDrawer("menu");
            actions.openRenameSource(src);
          }}
        >
          <Icon name="copy" size={14} />
          重命名…
        </button>
        <button
          type="button"
          role="menuitem"
          className="ctx-item danger"
          onClick={() => {
            actions.closeDrawer("menu");
            actions.openRemoveSource(src);
          }}
        >
          <Icon name="close" size={14} />
          删除订阅源…
        </button>
      </div>
    </div>
  );
}

/* ══════════════ 确认对话框 ══════════════ */

function ConfirmDialogView({ open, dialog }: { open: boolean; dialog: ConfirmDialog | null }) {
  const { actions } = useStore();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  // 默认焦点放「取消」（危险操作防误触 Enter）；只在打开时抢焦点
  useEffect(() => {
    if (open) cancelRef.current?.focus();
  }, [open]);

  const close = (): void => actions.closeDrawer("dialog");

  const confirm = (): void => {
    close();
    dialog?.onConfirm();
  };

  return (
    <div
      className="settings-scrim"
      hidden={!open}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className="settings dialog"
        role="alertdialog"
        aria-labelledby="confirm-title"
        aria-describedby={dialog?.body ? "confirm-body" : undefined}
      >
        <div className="settings-head">
          <h2 id="confirm-title" className="settings-title">
            {dialog?.title ?? ""}
          </h2>
          <button type="button" className="iconbtn" onClick={close} aria-label="关闭" title="关闭（Esc）">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="settings-body">
          {dialog?.body && (
            <p id="confirm-body" className="dialog-body">
              {dialog.body}
            </p>
          )}
          <div className="dlg-actions">
            <button ref={cancelRef} type="button" className="btn" onClick={close}>
              取消
            </button>
            <button type="button" className={`btn ${dialog?.danger ? "danger solid" : "ok"}`} onClick={confirm}>
              {dialog?.confirmLabel ?? "确定"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ══════════════ 重命名对话框 ══════════════ */

function RenameDialogView({ open, dialog }: { open: boolean; dialog: RenameDialog | null }) {
  const { actions } = useStore();
  const [name, setName] = useState(dialog?.initial ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const srcId = dialog?.srcId ?? "";
  const initial = dialog?.initial ?? "";

  // 每次打开（或换源）重置输入并聚焦全选
  useEffect(() => {
    if (!open) return;
    setName(initial);
    setBusy(false);
    setErr(null);
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [open, srcId, initial]);

  const close = (): void => actions.closeDrawer("dialog");

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (busy || !dialog) return;
    setBusy(true);
    setErr(null);
    const res = await actions.renameSource(dialog.srcId, name);
    setBusy(false);
    if (res.ok) {
      close();
      return;
    }
    // 契约 §5③ / §8 ⑦c：弹窗内校验/失败提示走行内 .form-err（toast z90 会被 scrim z100 压暗）→ 不关框，焦点回输入框
    setErr(res.error ?? "重命名失败");
    inputRef.current?.focus();
  };

  return (
    <div
      className="settings-scrim"
      hidden={!open}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <form
        className="settings dialog"
        role="dialog"
        aria-labelledby="rename-title"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <div className="settings-head">
          <h2 id="rename-title" className="settings-title">
            重命名订阅源
          </h2>
          <button type="button" className="iconbtn" onClick={close} disabled={busy} aria-label="关闭" title="关闭（Esc）">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="settings-body">
          <p className="dialog-body">只改显示名字；源 id 与已抓取的视频不变。最长 80 个字符。</p>
          <input
            ref={inputRef}
            className="input"
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              if (err) setErr(null);
            }}
            aria-label="订阅源名称"
            aria-invalid={!!err}
            aria-describedby={err ? "rename-err" : undefined}
            placeholder="输入新名字"
            autoComplete="off"
            spellCheck={false}
          />
          {err && (
            <div className="form-err" id="rename-err" role="alert">
              <Icon name="warn" size={14} />
              <span>{err}</span>
            </div>
          )}
          <div className="dlg-actions">
            <button type="button" className="btn" onClick={close} disabled={busy}>
              取消
            </button>
            <button type="submit" className="btn ok" disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
