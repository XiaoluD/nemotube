// SettingsSheet：设置弹层（模态，左侧分区导航 + 右侧内容）
//  外观 appearance：5 皮肤 / 3 明暗 / 4 应用图标（yt_settings_set "shell" · yt_set_app_icon）
//  播放 playback：max_height / 音量 / 连播 / engine（yt_settings_set "tube"）
//  网络与引擎 network / 账号 account / 关于 about 在 SettingsAdvanced.tsx
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { AccountTab, AboutTab, NetworkTab } from "./SettingsAdvanced";
import { APP_ICON_LABEL, APP_ICONS, SKIN_LABEL, SKINS, THEME_LABEL, THEMES, type SettingsTab } from "../store/state";
import type { Skin, Theme } from "../core/types";

const TABS: { id: SettingsTab; label: string; icon: IconName }[] = [
  { id: "appearance", label: "外观", icon: "palette" },
  { id: "playback", label: "播放", icon: "play" },
  { id: "network", label: "网络与引擎", icon: "link" },
  { id: "account", label: "账号", icon: "user" },
  { id: "about", label: "关于", icon: "info" },
];

export function SettingsSheet() {
  const { state, actions } = useStore();
  const tab = state.ui.settingsTab;
  const sheetRef = useRef<HTMLDivElement | null>(null);

  // 打开时把焦点移进弹层（当前分区 tab）
  useEffect(() => {
    sheetRef.current?.querySelector<HTMLButtonElement>(".sheet-tab.on, .sheet-close")?.focus();
  }, []);

  if (!tab) return null;

  const onScrimDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) actions.closeSettings();
  };

  return (
    <div className="scrim sheet-scrim" onMouseDown={onScrimDown}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="设置" ref={sheetRef}>
        <nav className="sheet-nav" aria-label="设置分区">
          <div className="sheet-brand">
            <span className="mark sm" aria-hidden="true">
              <Icon name="tube" size={16} />
            </span>
            <div>
              <b>设置</b>
              <span>NemoTube</span>
            </div>
          </div>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`sheet-tab${tab === t.id ? " on" : ""}`}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => actions.setSettingsTab(t.id)}
            >
              <Icon name={t.icon} size={16} className="ic-sm" />
              {t.label}
            </button>
          ))}
          <div className="sheet-spacer" />
          <div className="sheet-ver">
            contract {state.kernelInfo?.contract ?? "—"} · v{state.kernelInfo?.version ?? "—"}
          </div>
        </nav>

        <div className="sheet-main">
          <button type="button" className="btn btn-icon btn-ghost sheet-close" onClick={actions.closeSettings} aria-label="关闭设置" title="关闭（Esc）">
            <Icon name="close" size={16} />
          </button>
          <div className="sheet-scroll" key={tab}>
            {tab === "appearance" && <AppearanceTab />}
            {tab === "playback" && <PlaybackTab />}
            {tab === "network" && <NetworkTab />}
            {tab === "account" && <AccountTab />}
            {tab === "about" && <AboutTab />}
          </div>
        </div>
      </div>
    </div>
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
  default: "Day Glass · 暖橙",
  graphite: "蓝灰 · 冷调",
  paper: "暖纸底 · 砖红",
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
      <h3 className="set-h">皮肤</h3>
      <p className="set-p">5 套皮肤共用同一组设计 tokens，只换色板；切换立即写入 settings.json（data-skin 挂在 &lt;html&gt;）。</p>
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

      <h3 className="set-h">明暗</h3>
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

      <h3 className="set-h">应用图标</h3>
      <p className="set-p">Dock 图标（yt_set_app_icon）。系统未能立即应用时会保留偏好，重启后生效。</p>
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
      <h3 className="set-h">最大分辨率</h3>
      <p className="set-p">yt-dlp 选流的高度上限（tube.max_height）；「自动」= 不限制，交给播放器。</p>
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

      <h3 className="set-h">默认音量</h3>
      <div className="row-vol">
        <button
          type="button"
          className="btn btn-icon"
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
      <p className="set-p">松手即写入 settings.json 并调用 yt_set_volume（新的播放会从这个音量开始）。</p>

      <h3 className="set-h">播完自动下一条</h3>
      <div className="sw-row">
        <div>
          <b>连播</b>
          <span>播放结束（eof）后停在结尾 3 秒并显示倒计时 toast，然后自动播放当前列表的下一行；nowbar 上也有快速开关。</span>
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

      <h3 className="set-h">播放引擎</h3>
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
          <span>direct · 不经 yt-dlp 解析</span>
        </button>
      </div>
    </>
  );
}
