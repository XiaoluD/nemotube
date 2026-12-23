// Mhead4：四栏壳中栏头（§24 / §26 拍板：搜索从顶栏移入中栏；面包屑 + 居中搜索框 + 账号胶囊）
//   · 面包屑：平台名 › 当前页（首页 / 搜索：关键词 / 频道 › 频道名 / 观看历史 / 收藏 / 稍后观看 / 订阅 › 源名）
//   · 搜索框：回车 → actions.submitSearch（11 位 ID / YouTube 链接直接播；频道链接进频道页；
//     B 站 / 抖音链接与分享文案走 yt_resolve_link 解析后直接播；其余按当前来源进搜索页）
//   · ⌘F 聚焦（ui.searchTick 信号）；输入框里按 Esc 先关联想 / 清空 / 失焦，不触发全局返回。
//   · 联想下拉：B 站（yt_bili_suggest）/ 抖音（yt_dy_suggest）输入 ≥1 字防抖 220ms 拉取；YouTube 无联想。
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { Avatar } from "./FeedGrid";
import { selectRail } from "../store/selectors";
import { PLATFORM_LABEL } from "../store/state";
import * as api from "../core/ipc";

const SUG_DEBOUNCE_MS = 220;

export function Mhead4() {
  const { state, actions } = useStore();
  const { ui, play, view, auth, ytchannel, searches, knownSources, catalog, playlistTotals, platAuth } = state;
  // 搜索状态按平台各自独立（state.searches[youtube|bili|douyin]），中栏头只读当前平台那一份
  const search = searches[ui.platform];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const sugSeq = useRef(0);
  const sugTimer = useRef<number | null>(null);
  const [q, setQ] = useState("");
  const [sugs, setSugs] = useState<string[]>([]);
  const [sugOpen, setSugOpen] = useState(false);

  // 打开搜索页（ui.searchTick 变化）→ 聚焦并选中搜索框
  useEffect(() => {
    if (ui.searchTick > 0) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [ui.searchTick]);

  // 搜索页：输入框跟随当前平台自己的关键词（切平台 → 换成该平台的关键词，没有就清空）
  useEffect(() => {
    if (ui.page === "search") setQ(search.q);
  }, [ui.page, ui.platform, search.q]);

  // 搜索建议：仅 B 站 / 抖音（按当前来源决定走哪条命令）；点外部 / 切来源 / 清空都收起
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

  const backOverlay = play.overlay;
  const canBack = backOverlay || ui.page !== "home";
  const pLabel = PLATFORM_LABEL[ui.platform];
  const sourceName = (() => {
    if (ui.page !== "list") return "";
    if (view === "history") return "观看历史";
    if (view === "favorites") return "收藏";
    if (view === "watchlater") return "稍后观看";
    if (view !== "channel" && view !== "playlist") return "订阅";
    const rail = selectRail({ catalog, knownSources, playlistTotals });
    return rail.sources.find((s) => s.id === state.srcId)?.name ?? "订阅";
  })();

  /** 面包屑各段：末段高亮（.mc.on） */
  const crumbs: string[] = (() => {
    if (backOverlay) return [pLabel, state.watch.detail?.title ?? play.title ?? "正在播放"];
    if (ui.page === "home") return [pLabel, "首页"];
    if (ui.page === "search") return [pLabel, search.q ? `搜索：${search.q}` : "搜索"];
    if (ui.page === "ytchannel") return [pLabel, "频道", ytchannel.data?.name ?? "频道"];
    if (view === "channel" || view === "playlist") return [pLabel, "订阅", sourceName || "订阅"];
    return [pLabel, sourceName || "订阅"];
  })();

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

  // 账号胶囊：三平台各读各的登录态（YouTube = auth；B站 / 抖音 = platAuth，与 Rail4 / ListCol 同源）
  const ytOn = ui.platform === "youtube";
  const platAuthCur = ui.platform === "bili" ? platAuth.bili : ui.platform === "douyin" ? platAuth.dy : null;
  const logged = ytOn ? auth.logged_in && !!auth.account : !!platAuthCur?.logged_in && !!platAuthCur.account;
  const acctName = ytOn ? (auth.account?.name ?? "") : (platAuthCur?.account?.name ?? "");
  const acctTip = logged ? `${pLabel} 账号：${acctName}` : `登录 ${pLabel} 账号`;

  return (
    <header className="mhead4">
      <div className="mh-left">
        {canBack ? (
          <button
            type="button"
            className="mh-back"
            onClick={() => actions.goBack()}
            aria-label="返回"
            title="返回（Esc）"
          >
            <Icon name="arrowLeft" size={18} />
          </button>
        ) : null}
        <div className="mh-crumb" aria-label="当前位置">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={`${i}-${c}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                {i > 0 ? (
                  <span className="msep" aria-hidden="true">
                    <Icon name="chevronRight" size={12} />
                  </span>
                ) : null}
                <span className={last ? "mc on" : "mc"} title={c}>
                  {c}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="mh-search-wrap" ref={wrapRef}>
        <form
          className="mh-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            className="mh-input"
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
          <button type="submit" className="mh-go" aria-label="搜索">
            搜索
          </button>
        </form>
        {sugOpen && sugs.length > 0 ? (
          <div className="mh-sug" role="listbox" aria-label="搜索建议">
            {sugs.map((w) => (
              <button
                key={w}
                type="button"
                role="option"
                aria-selected={false}
                className="mh-sug-item"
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

      <div className="mh-right">
        <button
          type="button"
          className="tb2-user"
          onClick={() => actions.openSettings("account")}
          title={acctTip}
          aria-label={acctTip}
        >
          {logged && acctName ? (
            <>
              <Avatar name={acctName} size="xs" />
              <span className="tb2-uname">{acctName}</span>
            </>
          ) : (
            <>
              <span className="av av-xs a1" aria-hidden="true">
                <Icon name="user" size={14} />
              </span>
              <span className="tb2-uname">未登录</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
