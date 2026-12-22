// 浮动层：订阅源右键/更多菜单（刷新 · 重命名 · 删除）· 确认对话框 · 重命名对话框
// 打开状态都在 store（state.menu / state.dialog）；Esc 由 store 的 escape 优先级统一关闭。
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { selectRail } from "../store/selectors";
import type { ConfirmDialog, RenameDialog } from "../store/state";

export function OverlayHost() {
  const { state } = useStore();
  return (
    <>
      {state.menu && <SourceMenu />}
      {state.dialog?.kind === "confirm" && <ConfirmDialogView dialog={state.dialog} />}
      {state.dialog?.kind === "rename" && <RenameDialogView key={state.dialog.srcId} dialog={state.dialog} />}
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
    const onBlur = (): void => actions.closeMenu();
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
      actions.closeMenu();
    }
  };

  const onScrim = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) actions.closeMenu();
  };

  return (
    <div className="menu-scrim" onMouseDown={onScrim} onContextMenu={(e) => { e.preventDefault(); actions.closeMenu(); }}>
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
            actions.closeMenu();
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
            actions.closeMenu();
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
            actions.closeMenu();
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

function ConfirmDialogView({ dialog }: { dialog: ConfirmDialog }) {
  const { actions } = useStore();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  // 默认焦点放「取消」（危险操作防误触 Enter）
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const confirm = (): void => {
    actions.closeDialog();
    dialog.onConfirm();
  };

  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) actions.closeDialog();
      }}
    >
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={dialog.body ? "confirm-body" : undefined}>
        <h2 id="confirm-title">{dialog.title}</h2>
        {dialog.body && (
          <p id="confirm-body" className="dialog-body">
            {dialog.body}
          </p>
        )}
        <div className="dlg-actions">
          <button ref={cancelRef} type="button" className="btn" onClick={actions.closeDialog}>
            取消
          </button>
          <button type="button" className={`btn ${dialog.danger ? "btn-danger" : "btn-brand"}`} onClick={confirm}>
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ══════════════ 重命名对话框 ══════════════ */

function RenameDialogView({ dialog }: { dialog: RenameDialog }) {
  const { actions } = useStore();
  const [name, setName] = useState(dialog.initial);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const ok = await actions.renameSource(dialog.srcId, name);
    setBusy(false);
    if (ok) actions.closeDialog();
  };

  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) actions.closeDialog();
      }}
    >
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-title"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <h2 id="rename-title">重命名订阅源</h2>
        <p className="dialog-body">只改显示名字；源 id 与已抓取的视频不变。最长 80 个字符。</p>
        <input
          ref={inputRef}
          className="input"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          aria-label="订阅源名称"
          placeholder="输入新名字"
          autoComplete="off"
          spellCheck={false}
        />
        <div className="dlg-actions">
          <button type="button" className="btn" onClick={actions.closeDialog} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-brand" disabled={busy}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </div>
  );
}
