// HomeSearch：首页搜索框（需求 15：搜索框从中栏头移到首页；中栏头只留面包屑 + 账号胶囊）
//   · 回车 → actions.submitSearch（11 位 ID / YouTube 链接直接播；频道链接进频道页；
//     B 站 / 抖音链接与分享文案走 yt_resolve_link 解析后直接播；其余按当前平台进搜索页）
//   · 联想下拉：B 站（yt_bili_suggest）/ 抖音（yt_dy_suggest）输入 ≥1 字防抖 220ms 拉取；YouTube 无联想。
//   · ⌘F 聚焦（ui.searchTick 信号，只消费一次）；输入框里按 Esc 先关联想 / 清空 / 失焦，不触发全局返回。
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import * as api from "../core/ipc";

const SUG_DEBOUNCE_MS = 220;
/** 已消费的 ⌘F 信号（模块级：切走再回首页时不重复抢焦点） */
let focusedTick = 0;

export function HomeSearch() {
  const { state, actions } = useStore();
  const { ui, searches } = state;
  // 搜索状态按平台各自独立（state.searches[youtube|bili|douyin]），首页搜索框只读当前平台那一份
  const search = searches[ui.platform];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const sugSeq = useRef(0);
  const sugTimer = useRef<number | null>(null);
  const searchRef = useRef(search);
  searchRef.current = search;
  const [q, setQ] = useState(search.q);
  const [sugs, setSugs] = useState<string[]>([]);
  const [sugOpen, setSugOpen] = useState(false);

  // ⌘F：ui.searchTick 变化 → 聚焦并选中搜索框（只消费一次，避免回首页又抢焦点）
  useEffect(() => {
    if (ui.searchTick > 0 && ui.searchTick !== focusedTick) {
      focusedTick = ui.searchTick;
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [ui.searchTick]);

  // 切平台 → 输入框换成该平台已有关键词（没有就清空），并收起旧平台的建议
  useEffect(() => {
    setQ(searchRef.current.q);
    sugSeq.current += 1;
    if (sugTimer.current !== null) {
      window.clearTimeout(sugTimer.current);
      sugTimer.current = null;
    }
    setSugs([]);
    setSugOpen(false);
  }, [ui.platform]);

  // 搜索建议：仅 B 站 / 抖音（按当前平台决定走哪条命令）；点外部 / 切平台 / 清空都收起
  useEffect(() => {
    if (sugTimer.current !== null) {
      window.clearTimeout(sugTimer.current);
      sugTimer.current = null;
    }
    const seq = ++sugSeq.current;
    const text = q.trim();
    if (ui.platform === "youtube" || !text) {
      setSugs([]);
      setSugOpen(false);
      return;
    }
    sugTimer.current = window.setTimeout(() => {
      sugTimer.current = null;
      const p = ui.platform === "bili" ? api.ytBiliSuggest(text) : api.ytDySuggest(text);
      void p.then((r) => {
        if (seq !== sugSeq.current) return;
        if (r.ok) {
          const items = r.value.items.slice(0, 8);
          setSugs(items);
          setSugOpen(items.length > 0);
        } else {
          setSugs([]);
          setSugOpen(false);
        }
      });
    }, SUG_DEBOUNCE_MS);
    return () => {
      if (sugTimer.current !== null) {
        window.clearTimeout(sugTimer.current);
        sugTimer.current = null;
      }
    };
  }, [q, ui.platform]);

  // 点搜索框外面 → 收起建议
  useEffect(() => {
    if (!sugOpen) return;
    const onDoc = (e: PointerEvent): void => {
      if (wrapRef.current && e.target instanceof Node && wrapRef.current.contains(e.target)) return;
      setSugOpen(false);
    };
    window.addEventListener("pointerdown", onDoc);
    return () => window.removeEventListener("pointerdown", onDoc);
  }, [sugOpen]);

  const closeSug = (): void => {
    sugSeq.current += 1;
    if (sugTimer.current !== null) {
      window.clearTimeout(sugTimer.current);
      sugTimer.current = null;
    }
    setSugOpen(false);
  };

  const placeholder =
    ui.platform === "bili"
      ? "搜索 B 站视频，或粘贴 B 站链接 / 分享文案"
      : ui.platform === "douyin"
        ? "输入关键词看抖音搜索联想，或粘贴抖音链接"
        : "搜索 YouTube 视频、频道或粘贴链接 / ID";

  const pickSug = (w: string): void => {
    closeSug();
    setQ(w);
    void actions.submitSearch(w);
  };

  const onSubmit = (): void => {
    closeSug();
    void actions.submitSearch(q);
    inputRef.current?.blur();
  };

  return (
    <div className="home4-search">
      <div className="hsearch-wrap" ref={wrapRef}>
        <form
          className="hsearch"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="hsearch-input"
            type="search"
            placeholder={placeholder}
            aria-label={placeholder}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => {
              if (sugs.length > 0 && ui.platform !== "youtube") setSugOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                if (sugOpen) setSugOpen(false);
                else if (q) setQ("");
                else (e.target as HTMLInputElement).blur();
              }
            }}
          />
          {q ? (
            <button
              type="button"
              className="hsearch-clear"
              aria-label="清空搜索词"
              title="清空"
              onClick={() => {
                setQ("");
                inputRef.current?.focus();
              }}
            >
              <Icon name="close" size={13} />
            </button>
          ) : (
            <span className="kbd hsearch-kbd" aria-hidden="true">
              ⌘F
            </span>
          )}
          <button type="submit" className="hsearch-go" aria-label="搜索">
            搜索
          </button>
        </form>
        {sugOpen && sugs.length > 0 ? (
          <div className="hsearch-sug" role="listbox" aria-label="搜索建议">
            {sugs.map((w) => (
              <button
                key={w}
                type="button"
                role="option"
                aria-selected={false}
                className="hsearch-sug-item"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickSug(w)}
              >
                <Icon name="search" size={14} />
                <span>{w}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
