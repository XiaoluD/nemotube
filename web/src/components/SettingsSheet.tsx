// SettingsSheet：设置视图（内容区整页视图 · 契约 §4 的 .settings-scrim > .settings 外壳，body.settings-view 由 store 投影）
//  外壳常驻挂载，开合只翻 hidden；关闭只走 actions.closeDrawer("settings")（Esc 由 store 管）。
//  外观 appearance：5 皮肤 / 3 明暗 / 4 应用图标（shell · yt_set_app_icon）
//  播放 playback：max_height / 音量 / 连播 / engine
//  快捷键 shortcuts：读 components/shortcuts.ts 的 SHORTCUT_GROUPS（唯一展示源）
//  网络与引擎 network / 账号 account / 关于 about 在 SettingsAdvanced.tsx
import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { AccountTab, AboutTab, NetworkTab, PlatformAccountTab } from "./SettingsAdvanced";
import { SHORTCUT_GROUPS } from "./shortcuts";
import { APP_ICON_LABEL, APP_ICONS, SKIN_LABEL, SKINS, THEME_LABEL, THEMES, type SettingsTab } from "../store/state";
import type { Skin, Theme } from "../core/types";

interface TabDef {
  id: SettingsTab;
  label: string;
  icon: IconName;
  /** 设置搜索的关键词（label 本身也会被匹配，这里补同义词 / 控件名） */
  keys: string[];
}

const TABS: TabDef[] = [
  { id: "appearance", label: "外观", icon: "palette", keys: ["皮肤", "明暗", "主题", "深色", "浅色", "跟随系统", "图标", "skin", "theme", "app icon"] },
  { id: "playback", label: "播放", icon: "play", keys: ["分辨率", "清晰度", "高度", "音量", "静音", "连播", "自动下一条", "引擎", "yt-dlp", "直连", "max_height", "volume", "autoplay", "engine"] },
  { id: "shortcuts", label: "快捷键", icon: "list", keys: ["键盘", "键位", "热键", "shortcut", "keys", "空格", "全屏"] },
  { id: "network", label: "网络与引擎", icon: "link", keys: ["网络", "代理", "proxy", "环境", "检测", "探测", "命令", "安装", "yt-dlp", "路径", "mpv"] },
  { id: "account", label: "账号", icon: "user", keys: ["登录", "退出", "导入订阅", "标准档", "account", "youtube", "oauth"] },
  { id: "about", label: "关于", icon: "info", keys: ["版本", "内核", "数据目录", "日志", "更新", "about", "version"] },
];

const GROUPS: { cap: string; ids: SettingsTab[] }[] = [
  { cap: "偏好", ids: ["appearance", "playback", "shortcuts"] },
  { cap: "系统", ids: ["network", "account", "about"] },
];

export function SettingsSheet() {
  const { state, actions } = useStore();
  const tab = state.ui.settingsTab;
  const open = tab !== null;
  const [q, setQ] = useState("");
  const navRef = useRef<HTMLElement | null>(null);

  // 每次重新进入设置视图时清空搜索词（外壳常驻挂载，不会随关闭卸载）
  useEffect(() => {
    if (open) setQ("");
  }, [open]);

  const query = q.trim().toLowerCase();
  const matched = query
    ? TABS.filter((t) => t.label.toLowerCase().includes(query) || t.keys.some((k) => k.toLowerCase().includes(query)))
    : TABS;
  const hit = new Set(matched.map((t) => t.id));

  const onScrimDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) actions.closeDrawer("settings");
  };

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (matched.length > 0) actions.setSettingsTab(matched[0].id);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      navRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  };

  return (
    <div className="settings-scrim" id="settingsScrim" hidden={!open} onMouseDown={onScrimDown}>
      <div className="settings settings-tabbed" role="dialog" aria-label="设置">
        <div className="settings-head">
          <button type="button" className="btn settings-back" onClick={() => actions.closeDrawer("settings")} title="返回播放（Esc）">
            返回播放
          </button>
          <span className="settings-title">设置</span>
          <label className="set-search">
            <Icon name="search" size={14} />
            <input
              type="search"
              placeholder="搜索设置…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onSearchKey}
              aria-label="搜索设置"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <span className="settings-view-hint">点齿轮或按 ⌘, 进来，Esc 回播放 · 改动即时生效并保存</span>
        </div>

        <div className="set-shell">
          <nav className="set-nav" aria-label="设置分类" ref={navRef}>
            {GROUPS.map((g) => {
              const items = g.ids.filter((id) => hit.has(id));
              if (items.length === 0) return null;
              return (
                <Fragment key={g.cap}>
                  <div className="nav-cap">{g.cap}</div>
                  {items.map((id) => {
                    const t = TABS.find((x) => x.id === id);
                    if (!t) return null;
                    const on = tab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        className={on ? "on" : ""}
                        aria-current={on ? "page" : undefined}
                        onClick={() => actions.setSettingsTab(id)}
                      >
                        <Icon name={t.icon} size={16} />
                        {t.label}
                      </button>
                    );
                  })}
                </Fragment>
              );
            })}
            {matched.length === 0 && <div className="set-nav-empty">没有匹配的设置</div>}
          </nav>

          <div className="settings-body">
            <div className="settings-scroll" key={tab ?? "none"}>
              {tab === "appearance" && <AppearanceTab />}
              {tab === "playback" && <PlaybackTab />}
              {tab === "shortcuts" && <ShortcutsTab />}
              {tab === "network" && <NetworkTab />}
              {tab === "account" &&
                (state.ui.platform === "youtube" ? <AccountTab /> : <PlatformAccountTab platform={state.ui.platform} />)}
              {tab === "about" && <AboutTab />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ══════════════ 快捷键 ══════════════ */

function ShortcutsTab() {
  return (
    <>
      <h3 className="set-h">键盘快捷键</h3>
      {SHORTCUT_GROUPS.map((g) => (
        <section className="settings-section" key={g.title}>
          <div className="section-label">{g.title}</div>
          {g.rows.map((r) => (
            <div className="row" key={r.label}>
              <span className="row-label">{r.label}</span>
              <span className="kb-keys">
                {r.keys.map((k, i) => (
                  <kbd className="kbd" key={`${k}-${i}`}>
                    {k}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </section>
      ))}
      <p className="set-note">输入框聚焦时，裸键（空格、← / →、F、R、M）不触发；⌘K / ⌘F / ⌘⇧V / ⌘, / Esc 仍生效。</p>
    </>
  );
}

/* ══════════════ 外观 ══════════════ */

const SKIN_SWATCH: Record<Skin, { bg: string; from: string; to: string }> = {
  default: { bg: "#f5f5f7", from: "#ff9f45", to: "#ff4e6b" },
  graphite: { bg: "#e4e9f1", from: "#5f84b8", to: "#2e4668" },
  paper: { bg: "#faf3e4", from: "#b85a30", to: "#6e230a" },
  celadon: { bg: "#eef7f5", from: "#17a094", to: "#0a6b62" },
  indigo: { bg: "#eff1fd", from: "#5468e8", to: "#2c3aa8" },
};
const SKIN_NOTE: Record<Skin, string> = {
  default: "默认 · 暖橙",
  graphite: "石墨 · 蓝灰冷调",
  paper: "宣纸 · 砖红",
  celadon: "青瓷 · 青绿",
  indigo: "靛蓝 · 蓝紫",
};
const THEME_ICON: Record<Theme, IconName> = { light: "sun", dark: "moon", system: "contrast" };
const THEME_NOTE: Record<Theme, string> = { light: "始终浅色", dark: "始终深色", system: "跟随 macOS 外观" };
const APP_ICON_ICON: Record<string, IconName> = { "pipe-n": "tube", "fast-forward": "skip", collide: "live", bookmark: "bookmark" };

function AppearanceTab() {
  const { state, actions } = useStore();
  const shell = state.settings.shell;

  return (
    <>
      <section className="settings-section">
        <h3 className="section-label">皮肤</h3>
        <div className="row row-col">
          <p className="set-p">5 套皮肤共用同一组设计变量，只换色板；点选立即生效并保存。</p>
          <div className="skin-grid" role="group" aria-label="皮肤">
            {SKINS.map((s) => {
              const sw = SKIN_SWATCH[s];
              const on = shell.skin === s;
              return (
                <button
                  key={s}
                  type="button"
                  className={`skin-card${on ? " on" : ""}`}
                  aria-pressed={on}
                  title={`${SKIN_LABEL[s]}（${s}）`}
                  onClick={() => {
                    if (!on) void actions.patchShell({ skin: s });
                  }}
                >
                  <span className="skin-swatch" style={{ background: `linear-gradient(135deg, ${sw.from}, ${sw.to})` }} aria-hidden="true">
                    <i style={{ background: sw.bg }} />
                    <i style={{ background: sw.from }} />
                    <i style={{ background: sw.to }} />
                  </span>
                  <span className="skin-name">{SKIN_LABEL[s]}</span>
                  <span className="skin-key">{SKIN_NOTE[s]}</span>
                  {on && (
                    <span className="skin-check" aria-hidden="true">
                      <Icon name="check" size={12} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">明暗</h3>
        <div className="row row-col">
          <p className="set-p">浅色 / 深色固定，或跟随系统外观自动切换。</p>
          <div className="opt-row" role="group" aria-label="明暗">
            {THEMES.map((t) => {
              const on = shell.theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  className={`opt-card${on ? " on" : ""}`}
                  aria-pressed={on}
                  onClick={() => {
                    if (!on) void actions.patchShell({ theme: t });
                  }}
                >
                  <Icon name={THEME_ICON[t]} size={18} />
                  <b>{THEME_LABEL[t]}</b>
                  <span>{THEME_NOTE[t]}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">应用图标</h3>
        <div className="row row-col">
          <p className="set-p">Dock 图标。系统未能立即应用时会保留偏好，重启后生效。</p>
          <div className="opt-row opt-row-4" role="group" aria-label="应用图标">
            {APP_ICONS.map((id) => {
              const on = shell.app_icon === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`opt-card icon-card${on ? " on" : ""}`}
                  aria-pressed={on}
                  onClick={() => {
                    if (!on) void actions.setAppIcon(id);
                  }}
                >
                  <span className="icon-preview" aria-hidden="true">
                    <Icon name={APP_ICON_ICON[id] ?? "tube"} size={20} />
                  </span>
                  <b>{APP_ICON_LABEL[id]}</b>
                  <span>{id}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}

/* ══════════════ 播放 ══════════════ */

const HEIGHTS: { v: number; label: string }[] = [
  { v: 0, label: "自动" },
  { v: 480, label: "480p" },
  { v: 720, label: "720p" },
  { v: 1080, label: "1080p" },
  { v: 1440, label: "1440p" },
  { v: 2160, label: "2160p" },
];

function PlaybackTab() {
  const { state, actions } = useStore();
  const tube = state.settings.tube;
  const [volDraft, setVolDraft] = useState<number | null>(null);
  const vol = volDraft ?? tube.volume;
  const lastVolRef = useRef<number>(tube.volume > 0 ? tube.volume : 80);

  const setVol = (v: number, persist: boolean): void => {
    if (v > 0) lastVolRef.current = v;
    if (persist) setVolDraft(null);
    else setVolDraft(v);
    actions.setVolume(v, persist);
  };
  const onVolKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
  };

  return (
    <>
      <section className="settings-section">
        <h3 className="section-label">最大分辨率</h3>
        <div className="row row-col">
          <p className="set-p">选流的高度上限；「自动」= 不限制，交给播放器。</p>
          <div className="opt-row opt-row-6" role="group" aria-label="最大分辨率">
            {HEIGHTS.map((h) => {
              const on = tube.max_height === h.v;
              return (
                <button
                  key={h.v}
                  type="button"
                  className={`opt-chip${on ? " on" : ""}`}
                  aria-pressed={on}
                  onClick={() => {
                    if (!on) void actions.patchTube({ max_height: h.v });
                  }}
                >
                  {h.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">默认音量</h3>
        <div className="row">
          <div className="row-head">
            <b className="row-title">默认音量</b>
            <span className="set-p">松手即保存并应用到新的播放。</span>
          </div>
          <div className="row-vol">
            <button
              type="button"
              className="iconbtn"
              onClick={() => setVol(vol > 0 ? 0 : lastVolRef.current, true)}
              aria-label={vol > 0 ? "静音" : "恢复音量"}
              title={vol > 0 ? "静音" : "恢复音量"}
            >
              <Icon name={vol > 0 ? "volume" : "volumeX"} size={16} />
            </button>
            <input
              type="range"
              className="vol-range vol-range-lg"
              min={0}
              max={100}
              step={1}
              value={vol}
              onChange={(e) => setVol(Number(e.target.value), false)}
              onPointerUp={(e) => setVol(Number(e.currentTarget.value), true)}
              onKeyUp={(e) => setVol(Number(e.currentTarget.value), true)}
              onBlur={(e) => {
                if (volDraft != null) setVol(Number(e.currentTarget.value), true);
              }}
              onKeyDown={onVolKey}
              aria-label="默认音量"
              aria-valuetext={`${vol}%`}
            />
            <span className="val">{vol}%</span>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">播完自动下一条</h3>
        <div className="row">
          <div className="row-head">
            <b className="row-title">连播</b>
            <span className="set-p">播放结束后停在结尾 3 秒并显示倒计时提示，然后自动播放当前列表的下一行；nowbar 上也有快速开关。</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={tube.autoplay_next}
            aria-label="播完自动下一条"
            className={`switch${tube.autoplay_next ? " on" : ""}`}
            onClick={() => {
              const next = !tube.autoplay_next;
              void actions.patchTube({ autoplay_next: next }).then((ok) => {
                if (ok) actions.toast(`播完自动下一条：${next ? "开" : "关"}`);
              });
            }}
          >
            <i />
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">播放引擎</h3>
        <div className="row row-col">
          <p className="set-p">默认用 yt-dlp 解析直链后交给 mpv；直连引擎是实验选项，遇到失败可切回 yt-dlp。</p>
          <div className="opt-row" role="group" aria-label="播放引擎">
            <button
              type="button"
              className={`opt-card${tube.engine === "ytdlp" ? " on" : ""}`}
              aria-pressed={tube.engine === "ytdlp"}
              onClick={() => {
                if (tube.engine !== "ytdlp") void actions.patchTube({ engine: "ytdlp" });
              }}
            >
              <Icon name="link" size={18} />
              <b>yt-dlp</b>
              <span>默认 · 兼容性最好</span>
            </button>
            <button
              type="button"
              className={`opt-card${tube.engine === "direct" ? " on" : ""}`}
              aria-pressed={tube.engine === "direct"}
              onClick={() => {
                if (tube.engine !== "direct") void actions.patchTube({ engine: "direct" });
              }}
            >
              <Icon name="play" size={18} />
              <b>
                直连 <span className="tag-exp">实验</span>
              </b>
              <span>不经 yt-dlp 解析</span>
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
