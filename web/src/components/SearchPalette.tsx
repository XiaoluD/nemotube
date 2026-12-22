// SearchPalette（⌘K）：搜索 YouTube，或粘贴链接直接播。
//  • 粘贴的是可播链接（video / shorts / live）→ 首条固定「立即播放」（yt_parse_url 判定），不再搜 YouTube
//  • 粘贴的是频道 / 播放列表链接 → 首条「订阅这个频道 / 播放列表」（yt_add_source）
//  • 普通关键词 → 本地订阅库命中（标「本地」）在上 + yt_search 结果（标「YouTube」）在下
//  • yt_search 3 秒未回只把状态切成「搜索中…（慢）」，不取消请求；旧响应按 seq 丢弃
//  • 外壳走统一弹层（.settings-scrim > .settings.palette），常驻挂载只翻 hidden；关闭只走 closeDrawer("palette")
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { errorToastText } from "../core/errors";
import { fmtDur, gradientClass } from "../core/format";
import * as api from "../core/ipc";
import type { ParsedUrl, Video } from "../core/types";

type RState = "idle" | "loading" | "slow" | "done" | "error";

interface PalItem {
  key: string;
  kind: "play" | "sub" | "video";
  badge: string;
  title: string;
  sub: string;
  vid?: string;
  url?: string;
  dur: number;
  channel: string;
}

export function SearchPalette() {
  const { state, actions } = useStore();
  const catalog = state.catalog;
  const open = state.ui.paletteOpen;

  const [q, setQ] = useState("");
  const [parsed, setParsed] = useState<ParsedUrl | null>(null);
  const [remote, setRemote] = useState<Video[]>([]);
  const [rstate, setRstate] = useState<RState>("idle");
  const [rerr, setRerr] = useState("");
  const [sel, setSel] = useState(0);
  const [retryN, setRetryN] = useState(0);

  const seqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // 每次打开：清空上次搜索词并聚焦输入框（外壳常驻挂载，不在关闭时卸载）
  useEffect(() => {
    if (!open) return;
    setQ("");
    inputRef.current?.focus();
  }, [open]);

  const text = q.trim();
  const low = text.toLowerCase();

  // 本地订阅库命中（同步、即时）
  const local = useMemo<Video[]>(() => {
    if (!low) return [];
    return catalog
      .filter((v) => !v.gone && (v.title.toLowerCase().includes(low) || v.channel.toLowerCase().includes(low)))
      .slice(0, 6);
  }, [catalog, low]);

  useEffect(() => {
    const seq = ++seqRef.current;
    setParsed(null);
    setRemote([]);
    setRerr("");
    setRstate("idle");
    setSel(0);
    if (!text) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        // ① 先问后端这是不是链接（yt_parse_url）
        const p = await api.ytParseUrl(text);
        if (seq !== seqRef.current) return;
        if (p.ok && p.value.url && p.value.kind !== "unknown") {
          setParsed(p.value);
          // 频道 / 播放列表链接：只给「订阅」；可播链接：只给「立即播放」+ 本地命中
          return;
        }
        // ② 普通关键词：搜 YouTube（慢也不取消）
        setRstate("loading");
        const slowTimer = window.setTimeout(() => {
          if (seq === seqRef.current) setRstate((s) => (s === "loading" ? "slow" : s));
        }, 3000);
        const r = await api.ytSearch(text);
        window.clearTimeout(slowTimer);
        if (seq !== seqRef.current) return;
        if (r.ok) {
          setRemote(r.value.items);
          setRstate("done");
        } else {
          setRemote([]);
          setRerr(errorToastText(r.error));
          setRstate("error");
        }
      })();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, retryN]);

  // 扁平结果：链接行（若有）→ 本地 → YouTube
  const items = useMemo<PalItem[]>(() => {
    const out: PalItem[] = [];
    if (parsed && parsed.url && parsed.kind !== "unknown") {
      const isSub = parsed.kind === "channel" || parsed.kind === "playlist";
      out.push({
        key: `parsed-${parsed.kind}`,
        kind: isSub ? "sub" : "play",
        badge: "链接",
        title: isSub ? (parsed.kind === "channel" ? "订阅这个频道" : "订阅这个播放列表") : "立即播放",
        sub: parsed.url,
        url: parsed.url,
        dur: 0,
        channel: "",
      });
    }
    for (const v of local) {
      out.push({
        key: `l-${v.vid}`,
        kind: "video",
        badge: "本地",
        title: v.title,
        sub: `${v.channel} · ${fmtDur(v.dur)}`,
        vid: v.vid,
        dur: v.dur,
        channel: v.channel,
      });
    }
    if (!parsed) {
      for (const v of remote) {
        if (local.some((l) => l.vid === v.vid)) continue;
        out.push({
          key: `r-${v.vid}`,
          kind: "video",
          badge: "YouTube",
          title: v.title,
          sub: `${v.channel} · ${fmtDur(v.dur)}`,
          vid: v.vid,
          dur: v.dur,
          channel: v.channel,
        });
      }
    }
    return out;
  }, [parsed, local, remote]);

  const parsedItem = parsed && items[0] && (items[0].kind === "play" || items[0].kind === "sub") ? items[0] : null;
  const localStart = parsedItem ? 1 : 0;
  const remoteStart = localStart + local.length;
  const localItems = items.slice(localStart, remoteStart);
  const remoteItems = parsed ? [] : items.slice(remoteStart);

  // 选中项滚入视野
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [sel, items.length]);

  const choose = (it: PalItem | undefined): void => {
    if (!it) return;
    if (it.kind === "play" && it.url) {
      const url = it.url;
      actions.closeDrawer("palette");
      void actions.playUrl(url);
      return;
    }
    if (it.kind === "sub" && it.url) {
      const url = it.url;
      actions.closeDrawer("palette");
      void (async () => {
        const r = await actions.addSource(url);
        if (!r.ok) actions.toast(r.text ?? "添加订阅源失败", { kind: "error", ttl: 5000 });
      })();
      return;
    }
    if (it.kind === "video" && it.vid) {
      const t = { vid: it.vid, title: it.title, channel: it.channel, dur: it.dur };
      actions.closeDrawer("palette");
      void actions.playVideo(t);
    }
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSel((s) => (s + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) setSel((s) => (s - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rstate === "error" && items.length === 0) {
        setRetryN((n) => n + 1);
        return;
      }
      choose(items[sel]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      actions.closeDrawer("palette");
    }
  };

  const renderRow = (it: PalItem, idx: number) => (
    <button
      key={it.key}
      type="button"
      role="option"
      id={`pal-opt-${idx}`}
      data-idx={idx}
      aria-selected={sel === idx}
      className={`pal-row${sel === idx ? " on" : ""}`}
      onMouseMove={() => {
        if (sel !== idx) setSel(idx);
      }}
      onClick={() => choose(it)}
      title={it.title}
    >
      <span className={`pal-thumb ${gradientClass(it.kind === "video" ? (it.vid ?? it.key) : (it.url ?? it.key))}`} aria-hidden="true">
        <Icon name={it.kind === "play" ? "play" : it.kind === "sub" ? "plus" : "playOutline"} size={it.kind === "video" ? 18 : 15} />
      </span>
      <span className="pal-main">
        <span className="pal-t">{it.title}</span>
        <span className="pal-s">{it.sub}</span>
      </span>
      <span className={`chip pal-badge${it.kind === "play" ? " on" : ""}`}>{it.badge}</span>
    </button>
  );

  const onScrimDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) actions.closeDrawer("palette");
  };

  return (
    <div className="settings-scrim" hidden={!open} onMouseDown={onScrimDown}>
      <div className="settings palette" role="dialog" aria-label="搜索或粘贴链接">
        <div className="pal-head">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="pal-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="搜索 YouTube，或粘贴链接直接播…"
            aria-label="搜索 YouTube，或粘贴视频链接"
            aria-controls="pal-list"
            aria-activedescendant={items[sel] ? `pal-opt-${sel}` : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          {rstate === "loading" || rstate === "slow" ? (
            <span className="spinner sm" aria-hidden="true" />
          ) : (
            q !== "" && (
              <button
                type="button"
                className="iconbtn pal-clear"
                onClick={() => {
                  setQ("");
                  inputRef.current?.focus();
                }}
                aria-label="清空输入"
                title="清空"
              >
                <Icon name="close" size={14} />
              </button>
            )
          )}
          <span className="kbd">esc</span>
        </div>

        <div className="pal-body" id="pal-list" role="listbox" aria-label="搜索结果" ref={listRef}>
          {!text ? (
            <div className="pal-tips">
              <p className="pal-tips-h">输入关键词搜索 YouTube；或直接粘贴链接</p>
              <ul>
                <li>
                  <span className="kbd">⌘V</span> 粘贴 <code>youtube.com/watch?v=…</code> / <code>youtu.be/…</code> → 首条「立即播放」
                </li>
                <li>
                  粘贴 <code>@handle</code>、频道或播放列表链接 → 首条「订阅」
                </li>
                <li>
                  <span className="kbd">↑</span> <span className="kbd">↓</span> 选择 · <span className="kbd">↵</span> 播放 · <span className="kbd">esc</span> 关闭
                </li>
              </ul>
            </div>
          ) : (
            <>
              {parsedItem && (
                <div className="pal-sec">
                  <div className="pal-sec-h">
                    <span>链接</span>
                    <span className="pal-sec-n">{parsedItem.kind === "play" ? "yt_parse_url → 可播放" : "可添加为订阅源"}</span>
                  </div>
                  {renderRow(parsedItem, 0)}
                </div>
              )}

              {localItems.length > 0 && (
                <div className="pal-sec">
                  <div className="pal-sec-h">
                    <span>本地订阅库</span>
                    <span className="pal-sec-n">{localItems.length} 条命中</span>
                  </div>
                  {localItems.map((it, i) => renderRow(it, localStart + i))}
                </div>
              )}

              {!parsed && (
                <div className="pal-sec">
                  <div className="pal-sec-h">
                    <span>YouTube</span>
                    <span className="pal-sec-n">
                      {rstate === "loading" && "搜索中…"}
                      {rstate === "slow" && "搜索中…（较慢，仍在等待）"}
                      {rstate === "done" && (remoteItems.length > 0 ? `${remoteItems.length} 条结果` : "没有结果")}
                      {rstate === "error" && "请求失败"}
                      {rstate === "idle" && ""}
                    </span>
                  </div>

                  {(rstate === "loading" || rstate === "slow") && (
                    <>
                      {rstate === "slow" && (
                        <div className="pal-hint" role="status">
                          <span className="spinner sm" aria-hidden="true" />
                          搜索中…（已超过 3 秒，请求仍在进行，不会自动取消）
                        </div>
                      )}
                      <div className="pal-skel" aria-hidden="true">
                        <span className="sk pal-sk-thumb" />
                        <span className="sk-lines">
                          <span className="sk sk-t" />
                          <span className="sk sk-m" />
                        </span>
                      </div>
                      <div className="pal-skel" aria-hidden="true">
                        <span className="sk pal-sk-thumb" />
                        <span className="sk-lines">
                          <span className="sk sk-t" />
                          <span className="sk sk-m" />
                        </span>
                      </div>
                      <div className="pal-skel" aria-hidden="true">
                        <span className="sk pal-sk-thumb" />
                        <span className="sk-lines">
                          <span className="sk sk-t" />
                          <span className="sk sk-m" />
                        </span>
                      </div>
                    </>
                  )}

                  {rstate === "error" && (
                    <div className="pal-err" role="alert">
                      <Icon name="alert" size={16} />
                      <span>{rerr}</span>
                      <button type="button" className="btn btn-sm" onClick={() => setRetryN((n) => n + 1)}>
                        重试
                      </button>
                    </div>
                  )}

                  {remoteItems.map((it, i) => renderRow(it, remoteStart + i))}

                  {rstate === "done" && remoteItems.length === 0 && (
                    <div className="pal-none">
                      <Icon name="search" size={20} />
                      <b>YouTube 上没有找到「{text}」</b>
                      <span>{localItems.length > 0 ? "上面的本地订阅库里有一些相近的结果；" : ""}也可以直接粘贴视频链接立即播放</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="pal-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> 选择
          </span>
          <span>
            <span className="kbd">↵</span> 播放
          </span>
          <span>
            <span className="kbd">esc</span> 关闭
          </span>
          <span>
            <span className="kbd">⌘⇧V</span> 粘贴播放
          </span>
        </div>
      </div>
    </div>
  );
}
