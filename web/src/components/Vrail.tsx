// Vrail（64px）：域轨道 —— logo · 视频域（选中）· 直播域（Phase A 置灰）· 皮肤 / 明暗 / 设置
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { SKIN_LABEL, THEME_LABEL } from "../store/state";

export function Vrail() {
  const { state, actions } = useStore();
  const { skin, theme } = state.settings.shell;
  const themeIcon = theme === "dark" ? "moon" : theme === "light" ? "sun" : "contrast";

  return (
    <nav className="vrail" aria-label="域切换">
      <div className="mark" title="NemoTube" aria-hidden="true">
        <Icon name="tube" size={20} />
      </div>

      <button type="button" className="domain on" title="视频域" aria-current="page" aria-label="视频域（当前）">
        <Icon name="tube" size={22} />
        <span>视频</span>
      </button>

      <button
        type="button"
        className="domain"
        disabled
        aria-disabled="true"
        title="直播域 · 融合后开放（Phase C）"
        aria-label="直播域（融合后开放，Phase C）"
      >
        <Icon name="live" size={22} />
        <span>直播</span>
      </button>

      <div className="spacer" />

      <button
        type="button"
        className="vbtn"
        onClick={actions.cycleSkin}
        title={`切换皮肤（当前：${SKIN_LABEL[skin]}）`}
        aria-label={`切换皮肤，当前 ${SKIN_LABEL[skin]}`}
      >
        <Icon name="palette" />
      </button>
      <button
        type="button"
        className="vbtn"
        onClick={actions.cycleTheme}
        title={`切换明暗（当前：${THEME_LABEL[theme]}）`}
        aria-label={`切换明暗，当前 ${THEME_LABEL[theme]}`}
      >
        <Icon name={themeIcon} />
      </button>
      <button
        type="button"
        className="vbtn"
        onClick={() => actions.openSettings("appearance")}
        title="设置"
        aria-label="打开设置"
      >
        <Icon name="settings" />
      </button>
    </nav>
  );
}
