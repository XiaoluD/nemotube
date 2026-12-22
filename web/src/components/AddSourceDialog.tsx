// AddSourceDialog：添加订阅源 —— yt_add_source({url})；成功刷新列表并 toast（store.addSource 负责），失败只在对话框内联显示原因
import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";

export function AddSourceDialog() {
  const { actions } = useStore();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const clean = url.trim();
    if (!clean || busy) return;
    setBusy(true);
    setErr(null);
    const r = await actions.addSource(clean);
    setBusy(false);
    if (r.ok) {
      actions.closeAddSource();
      return;
    }
    setErr(r.text ?? "添加失败，请检查链接后重试");
    inputRef.current?.focus();
  };

  const onScrimDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget && !busy) actions.closeAddSource();
  };

  return (
    <div className="scrim" onMouseDown={onScrimDown}>
      <form
        className="dialog add-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-title"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <div className="add-head">
          <h2 id="add-title">添加订阅源</h2>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-sm"
            onClick={actions.closeAddSource}
            disabled={busy}
            aria-label="关闭"
            title="关闭（Esc）"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <p className="dialog-body">粘贴频道、@handle 或播放列表链接；NemoTube 会抓取清单并在刷新时增量更新。</p>

        <input
          ref={inputRef}
          className="input"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (err) setErr(null);
          }}
          placeholder="@handle 或 https://www.youtube.com/@handle"
          aria-label="频道或播放列表链接"
          aria-invalid={!!err}
          aria-describedby={err ? "add-err" : "add-hint"}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
        />

        {err && (
          <div className="form-err" id="add-err" role="alert">
            <Icon name="alert" size={14} />
            <span>{err}</span>
          </div>
        )}

        <div className="add-hint" id="add-hint">
          <div>
            <b>支持</b>
          </div>
          <ul>
            <li>
              <code>@handle</code>（如 <code>@veritasium</code>）
            </li>
            <li>
              频道链接 <code>youtube.com/channel/UC…</code> 或 <code>youtube.com/@handle</code>
            </li>
            <li>
              播放列表 <code>youtube.com/playlist?list=…</code>
            </li>
          </ul>
          <div className="add-hint-sub">最多 200 个订阅源；播放列表不计未读。</div>
        </div>

        <div className="dlg-actions">
          <button type="button" className="btn" onClick={actions.closeAddSource} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-brand" disabled={busy || url.trim() === ""}>
            {busy ? (
              <>
                <span className="spinner sm" aria-hidden="true" />
                解析中…
              </>
            ) : (
              "添加"
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
