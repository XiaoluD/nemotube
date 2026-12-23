// WatchPage：观看页（MyDouyin 式）—— 盖在内容页之上（play.overlay 驱动；返回即回原页面，滚动位置保留）
//   左列：16:9 播放画面（.screen 透明洞 → 原生视频视图垫底下，rAF 量几何上报内核）
//         + HUD（可拖进度条 · 播放/暂停 · 音量 · 时间 · 倍速 · 字幕 · 画质 · 全屏；2.6s 自动隐藏，指针在底部条上不隐藏）
//         + 标题 / 频道行 / 操作胶囊（赞·收藏·稍后看·评论·复制链接·重试）/ 简介（可展开）
//   右列：相关推荐（点击即播）+ 自动连播开关
//   评论：复用 CommentDrawer（右侧抽屉，真 InnerTube 数据）
// 状态机仍严格按 P01 §02：phase 只由 yt-play-state / yt-time-pos / yt-error 推进，本组件只读 state.play。
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { errorToastText } from "../core/errors";
import { fmtCount, fmtPos, initialOf } from "../core/format";
import * as api from "../core/ipc";
import type { CaptionsResult } from "../core/types";
import { Thumb } from "./FeedGrid";

const PB_IDLE_MS = 2600;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function speedLabel(v: number): string {
  if (Math.abs(v - 1) < 0.001) return "倍速";
  return `${String(v).replace(/\.0+$/, "")}x`;
}

export function WatchPage() {
  const { state, actions } = useStore();
  const { play, watch, ui, settings, favIds, autoplay, playlist } = state;
  const vid = play.vid ?? "";
  const phase = play.phase;
  const tube = settings.tube;
  const detail = watch.detail && watch.detail.vid === vid ? watch.detail : null;
  const external = vid.startsWith("bili:") || vid.startsWith("dy:");
  const isDy = vid.startsWith("dy:");
  /** 分享链接：B 站 / 抖音用后端给的规范网页地址（详情未到时按前缀兜底） */
  const shareUrl = external
    ? detail?.web_url ||
      (vid.startsWith("bili:") ? `https://www.bilibili.com/video/${vid.slice(5)}` : `https://www.douyin.com/video/${vid.slice(3)}`)
    : `https://www.youtube.com/watch?v=${vid}`;
  const showQuality = !isDy;
  const drawerOpen =
    ui.commentOpen ||
    ui.settingsTab !== null ||
    !!state.dialog ||
    !!state.menu ||
    ui.paletteOpen ||
    ui.addOpen ||
    ui.shortcutsOpen;

  /* ── 观看详情：vid 变化即拉 yt_watch_detail（标题 / 频道 / 简介 / 相关推荐 / 画质档 / 字幕轨） ── */
  useEffect(() => {
    if (vid) void actions.loadWatchDetail(vid);
  }, [vid, actions]);

  /* ── 画面几何：rAF 量 .screen 四边内缩 → ytPlayerGeometry（窗口缩放 / 全屏 / 滚动都跟上） ── */
  const screenRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = screenRef.current;
    if (!el || !vid) return;
    let raf = 0;
    let last = "";
    let epoch = 0;
    const tick = (): void => {
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const l = Math.max(0, Math.round(r.left));
      const t = Math.max(0, Math.round(r.top));
      const rr = Math.max(0, Math.round(vw - r.right));
      const b = Math.max(0, Math.round(vh - r.bottom));
      const key = `${l},${t},${rr},${b},${vw},${vh}`;
      if (key !== last) {
        last = key;
        epoch += 1;
        void api.ytPlayerGeometry(l, t, rr, b, vw, vh, epoch);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      epoch += 1;
      void api.ytPlayerGeometry(0, 0, 0, 0, 0, 0, epoch);
    };
  }, [vid]);

  /* ── HUD 自动隐藏：播放中 + 无弹层才隐藏；指针停在底部条 / 焦点在条内不隐藏 ── */
  const [idle, setIdle] = useState(false);
  const idleRef = useRef(false);
  const idleTimer = useRef<number | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const canHideRef = useRef(false);
  const hoverBottomRef = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<"speed" | "quality" | null>(null);
  canHideRef.current = phase === "playing" && !drawerOpen && menu === null;

  const wake = useCallback((): void => {
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    if (idleRef.current) {
      idleRef.current = false;
      setIdle(false);
    }
    idleTimer.current = window.setTimeout(() => {
      idleTimer.current = null;
      if (!canHideRef.current || hoverBottomRef.current) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && hudRef.current?.contains(active)) return;
      idleRef.current = true;
      setIdle(true);
    }, PB_IDLE_MS);
  }, []);

  useEffect(() => {
    wake();
    const nearHud = (x: number, y: number): boolean => {
      const h = hudRef.current?.getBoundingClientRect();
      if (!h) return false;
      return y >= h.top - 16 && x >= h.left - 16 && x <= h.right + 16;
    };
    const onAct = (e: MouseEvent): void => {
      hoverBottomRef.current = nearHud(e.clientX, e.clientY);
      wake();
    };
    const onDown = (e: MouseEvent): void => {
      hoverBottomRef.current = nearHud(e.clientX, e.clientY);
      wake();
    };
    const onKey = (): void => wake();
    window.addEventListener("pointermove", onAct);
    window.addEventListener("mousemove", onAct);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onAct);
      window.removeEventListener("mousemove", onAct);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      if (idleTimer.current !== null) {
        window.clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [wake, phase, vid, drawerOpen, menu]);

  // 弹出菜单（倍速 / 画质）：点外面关闭
  useEffect(() => {
    if (!menu) return;
    const onDoc = (e: PointerEvent): void => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", onDoc);
    return () => window.removeEventListener("pointerdown", onDoc);
  }, [menu]);

  // 切视频：关菜单
  useEffect(() => {
    setMenu(null);
  }, [vid]);

  /* ── 字幕：点字幕键才拉 yt_captions（json3 → cues）；「译」键加 translate=true 译成中文；新视频自动重拉 ── */
  const [capOn, setCapOn] = useState(false);
  const [capTr, setCapTr] = useState(false);
  const [caps, setCaps] = useState<CaptionsResult | null>(null);
  const [capLoading, setCapLoading] = useState(false);
  const [capErr, setCapErr] = useState<string | null>(null);
  useEffect(() => {
    if (!capOn || !vid) return;
    let dead = false;
    setCapLoading(true);
    setCapErr(null);
    setCaps(null);
    void api.ytCaptions(vid, undefined, capTr || undefined).then((r) => {
      if (dead) return;
      setCapLoading(false);
      if (r.ok) setCaps(r.value);
      else setCapErr(errorToastText(r.error));
    });
    return () => {
      dead = true;
    };
  }, [capOn, capTr, vid]);

  /* ── 音量：拖动中先改状态，松手才落盘 yt_set_volume ── */
  const [volDraft, setVolDraft] = useState<number | null>(null);
  const lastVolRef = useRef<number>(tube.volume > 0 ? tube.volume : 80);
  const shownVol = volDraft ?? tube.volume;
  const commitVolume = (v: number): void => {
    setVolDraft(null);
    if (v > 0) lastVolRef.current = v;
    actions.setVolume(v, true);
  };
  const onVolKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /* ── 进度拖动：scrubbing 期间 store 丢弃 4Hz time-pos，松手才 yt_seek ── */
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRef = useRef(false);
  const seekRef = useRef<HTMLDivElement | null>(null);

  const dur = play.duration > 0 ? play.duration : play.durHint || detail?.duration || 0;
  const pos = Math.min(play.pos, dur > 0 ? dur : play.pos);
  const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;
  const resolving = phase === "resolving";
  const playing = phase === "playing";
  const paused = phase === "paused";
  const stopped = phase === "stopped";
  const canSeek = (playing || paused) && play.duration > 0;
  const autoplayPending = !!autoplay;

  const posFromEvent = (clientX: number): number => {
    const el = seekRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const ratio = r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0;
    return ratio * dur;
  };
  const onSeekDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!canSeek) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = true;
    setScrubbing(true);
    actions.beginScrub();
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const onSeekMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const onSeekUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(posFromEvent(e.clientX));
  };
  const onSeekCancel = (): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(pos);
  };
  const onSeekKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekBy(-10);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekBy(10);
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekAbs(0);
    } else if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekAbs(dur);
    }
  };

  const togglePlayClick = (): void => {
    if (resolving) return;
    if (stopped) {
      void actions.replay();
      return;
    }
    void actions.togglePause();
  };

  /* ── 字幕当前句（pos 毫秒落进 [t, t+d)） ── */
  const ms = pos * 1000;
  const cue = useMemo(() => {
    if (!capOn || !caps) return "";
    for (const c of caps.cues) {
      if (ms >= c.t && ms < c.t + Math.max(c.d, 600)) return c.text;
      if (c.t > ms + 800) break;
    }
    return "";
  }, [capOn, caps, ms]);

  const channel = detail?.channel || play.channel || "";
  const title = detail?.title || play.title || vid;
  const heights = detail?.heights ?? [];
  const qLabel = watch.quality > 0 ? `${watch.quality}p` : "自动";
  const faved = favIds.includes(vid);
  const inPl = playlist.some((e) => e.vid === vid);
  const likesLabel = detail?.likes_text || fmtCount(detail?.likes ?? 0) || "赞";
  const desc = detail?.description ?? "";
  const descLong = desc.length > 200 || desc.split("\n").length > 5;
  const noCaption = !!detail && detail.captions.length === 0;

  if (!vid) return null;

  return (
    <div className="watch" role="region" aria-label="观看页">
      <div className="watch-main">
        <div ref={screenRef} className="watch-screen" onClick={togglePlayClick}>
          {resolving && (
            <div className="screen-ov">
              <span className="spinner lg" />
              <div className="ov-title">正在连接…</div>
              <div className="ov-sub">
                {external
                  ? `正在解析${vid.startsWith("bili:") ? " B 站 " : "抖音"}视频直链`
                  : `正在通过${tube.engine === "direct" ? " 直连引擎 " : " yt-dlp "}解析视频直链`}
              </div>
            </div>
          )}
          {stopped && (
            <div className="screen-ov">
              <div className="ov-title">播放已结束</div>
              <div className="ov-sub">
                {autoplayPending
                  ? "即将自动播放下一条…"
                  : `看到 ${fmtPos(play.pos)}${dur > 0 ? ` / ${fmtPos(dur)}` : ""} · 点画面或按空格重新播放`}
              </div>
              <div className="ov-acts">
                <button
                  type="button"
                  className="btn ok"
                  onClick={(e) => {
                    e.stopPropagation();
                    void actions.replay();
                  }}
                >
                  <Icon name="retry" size={14} />
                  重新播放
                </button>
              </div>
            </div>
          )}
          <div className={`play-state${paused ? " show" : ""}`} aria-hidden="true">
            <span className="badge">
              <Icon name="play" size={30} />
            </span>
          </div>

          {capOn && !stopped && (
            <div className="cap-layer" aria-live="off">
              {cue ? <span className="cap-text">{cue}</span> : capLoading || capErr ? <span className="cap-text cap-hint">{capErr ?? "字幕加载中…"}</span> : null}
              {caps?.translated ? <span className="cap-tr" title="字幕已自动翻译为中文">译为中文</span> : null}
            </div>
          )}

          {/* 顶部渐变条：返回 + 标题（全屏时顶栏隐藏，这里承担退出/返回） */}
          <div className={`watch-top${idle ? " hide" : ""}`} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="wt-btn" onClick={() => actions.goBack()} aria-label="返回" title="返回（Esc）">
              <Icon name="arrowLeft" size={20} />
            </button>
            <span className="wt-title" title={title}>
              {title}
            </span>
          </div>

          {/* 底部 HUD */}
          <div
            ref={hudRef}
            className={`playbar watch-hud${idle ? " hide" : ""}`}
            role="group"
            aria-label="播放控制"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              ref={seekRef}
              className={`pb-seek${scrubbing ? " scrubbing" : ""}${canSeek ? "" : " disabled"}`}
              role="slider"
              tabIndex={canSeek ? 0 : -1}
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(pos)}
              aria-valuetext={`${fmtPos(pos)} / ${dur > 0 ? fmtPos(dur) : "--:--"}`}
              aria-disabled={!canSeek}
              onPointerDown={onSeekDown}
              onPointerMove={onSeekMove}
              onPointerUp={onSeekUp}
              onPointerCancel={onSeekCancel}
              onKeyDown={onSeekKey}
            >
              <span className="pb-seek-buf" style={{ width: `${pct}%` }} />
              <span className="pb-seek-fill" style={{ width: `${pct}%` }} />
              <span className="pb-seek-knob" style={{ left: `${pct}%` }} />
            </div>

            <button
              type="button"
              className="ctl"
              onClick={togglePlayClick}
              disabled={resolving}
              title={resolving ? "正在连接" : playing ? "暂停（空格）" : stopped ? "重新播放（空格）" : "继续播放（空格）"}
              aria-label={resolving ? "正在连接" : playing ? "暂停" : stopped ? "重新播放" : "继续播放"}
              aria-busy={resolving}
            >
              {resolving ? <span className="spinner sm" /> : <Icon name={playing ? "pause" : "play"} size={24} />}
            </button>

            <div className={`volwrap${shownVol > 0 ? "" : " muted"}`}>
              <button
                type="button"
                className="volico"
                onClick={() => {
                  if (shownVol > 0) {
                    lastVolRef.current = shownVol;
                    commitVolume(0);
                  } else {
                    commitVolume(lastVolRef.current);
                  }
                }}
                title={shownVol > 0 ? `音量 ${shownVol}%（点击静音）` : "已静音（点击恢复）"}
                aria-label={shownVol > 0 ? `音量 ${shownVol}%，点击静音` : "已静音，点击恢复音量"}
              >
                <Icon name={shownVol > 0 ? "volume" : "volumeX"} size={24} />
              </button>
              <input
                type="range"
                className="vol"
                min={0}
                max={100}
                step={1}
                value={shownVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolDraft(v);
                  actions.setVolume(v, false);
                }}
                onPointerUp={(e) => commitVolume(Number(e.currentTarget.value))}
                onKeyUp={(e) => commitVolume(Number(e.currentTarget.value))}
                onBlur={(e) => {
                  if (volDraft != null) commitVolume(Number(e.currentTarget.value));
                }}
                onKeyDown={onVolKey}
                aria-label="音量"
                aria-valuetext={`${shownVol}%`}
                title={`音量 ${shownVol}%`}
              />
            </div>

            <span className="hud-time" aria-hidden="true">
              {fmtPos(pos)} <span className="hud-time-sep">/</span> {dur > 0 ? fmtPos(dur) : "--:--"}
            </span>
            <span className="pb-flex" />

            <div className="hud-menu-wrap" ref={menu === "speed" ? menuRef : undefined}>
              <button
                type="button"
                className={`hud-txt-btn${watch.speed !== 1 ? " on" : ""}`}
                aria-haspopup="menu"
                aria-expanded={menu === "speed"}
                title="播放倍速"
                onClick={() => setMenu(menu === "speed" ? null : "speed")}
              >
                {speedLabel(watch.speed)}
              </button>
              {menu === "speed" && (
                <div className="hud-pop" role="menu" aria-label="播放倍速">
                  {SPEEDS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="menuitemradio"
                      aria-checked={Math.abs(watch.speed - v) < 0.001}
                      className={`hud-pop-item${Math.abs(watch.speed - v) < 0.001 ? " on" : ""}`}
                      onClick={() => {
                        setMenu(null);
                        void actions.setSpeed(v);
                      }}
                    >
                      <span>{v === 1 ? "正常" : `${v}x`}</span>
                      {Math.abs(watch.speed - v) < 0.001 ? <Icon name="check" size={14} /> : null}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className={`ctl hud-ico-btn${capOn ? " on" : ""}`}
              onClick={() => setCapOn((v) => !v)}
              disabled={noCaption}
              aria-pressed={capOn}
              title={noCaption ? "此视频没有字幕" : capOn ? "关闭字幕" : "打开字幕"}
              aria-label={noCaption ? "此视频没有字幕" : capOn ? "关闭字幕" : "打开字幕"}
            >
              <Icon name="captions" size={24} />
            </button>

            <button
              type="button"
              className={`hud-txt-btn${capTr ? " on" : ""}`}
              onClick={() => {
                if (!capOn) setCapOn(true);
                setCapTr((v) => !v);
              }}
              disabled={noCaption}
              aria-pressed={capTr}
              title={noCaption ? "此视频没有字幕" : capTr ? "关闭中文翻译" : "字幕翻译成中文"}
              aria-label={noCaption ? "此视频没有字幕" : capTr ? "关闭字幕中文翻译" : "字幕翻译成中文"}
            >
              译
            </button>

            {showQuality ? (
              <div className="hud-menu-wrap" ref={menu === "quality" ? menuRef : undefined}>
                <button
                  type="button"
                  className="hud-txt-btn"
                  aria-haspopup="menu"
                  aria-expanded={menu === "quality"}
                  title="画质（重新加载当前视频并保持播放位置）"
                  onClick={() => setMenu(menu === "quality" ? null : "quality")}
                  disabled={resolving}
                >
                  {qLabel}
                </button>
                {menu === "quality" && (
                  <div className="hud-pop" role="menu" aria-label="画质">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={watch.quality === 0}
                      className={`hud-pop-item${watch.quality === 0 ? " on" : ""}`}
                      onClick={() => {
                        setMenu(null);
                        void actions.setQuality(0);
                      }}
                    >
                      <span>自动</span>
                      {watch.quality === 0 ? <Icon name="check" size={14} /> : null}
                    </button>
                    {heights.map((h) => (
                      <button
                        key={h}
                        type="button"
                        role="menuitemradio"
                        aria-checked={watch.quality === h}
                        className={`hud-pop-item${watch.quality === h ? " on" : ""}`}
                        onClick={() => {
                          setMenu(null);
                          void actions.setQuality(h);
                        }}
                      >
                        <span>{h}p</span>
                        {watch.quality === h ? <Icon name="check" size={14} /> : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <button
              type="button"
              className="ctl"
              onClick={() => void actions.toggleFullscreen()}
              title={ui.fullscreen ? "退出全屏（F）" : "全屏（F）"}
              aria-label={ui.fullscreen ? "退出全屏" : "全屏"}
              aria-pressed={ui.fullscreen}
            >
              <Icon name={ui.fullscreen ? "shrink" : "fullscreen"} size={24} />
            </button>
          </div>
        </div>

        {/* 视频下方：标题 / 频道 / 操作 / 简介 */}
        <div className="watch-info">
          <h1 className="watch-title">{title}</h1>
          <div className="watch-meta">
            {detail?.views_text ? <span>{detail.views_text}</span> : null}
            {detail?.published_text ? <span>{detail.published_text}</span> : null}
            {/* 抖音 views_text 已是「N 赞」、stats_text 已含评论/收藏/分享 → 不重复展示裸点赞数 */}
            {detail?.likes_text && !(isDy && detail.views_text.includes("赞")) ? <span>{detail.likes_text}</span> : null}
            {detail?.stats_text ? <span>{detail.stats_text}</span> : null}
            {!detail && watch.loading ? <span className="sk sk-m" /> : null}
          </div>

          <div className="watch-chan">
            <span className={`av av-lg a5`} aria-hidden="true">
              {initialOf(channel || "?")}
            </span>
            <div className="wc-txt">
              <div className="wc-name">{channel || "加载中…"}</div>
              {detail?.subs_text ? <div className="wc-subs">{detail.subs_text}</div> : null}
            </div>
            {!external ? (
              <div className="wc-acts">
                {detail?.channel_id ? (
                  <button
                    type="button"
                    className={`btn btn-sm${watch.subscribed ? "" : " ok"}`}
                    aria-pressed={watch.subscribed}
                    title={watch.subscribed ? "已订阅（点击取消订阅）" : "订阅该频道（需登录 YouTube 账号）"}
                    onClick={() => void actions.toggleSubscribe(detail.channel_id, watch.subscribed)}
                  >
                    <Icon name={watch.subscribed ? "check" : "plus"} size={14} />
                    {watch.subscribed ? "已订阅" : "订阅"}
                  </button>
                ) : null}
                {detail?.channel_id ? (
                  <button type="button" className="btn btn-sm" onClick={() => actions.openChannel(detail.channel_id)}>
                    <Icon name="tube" size={14} />
                    查看频道
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {detail?.tags && detail.tags.length > 0 ? (
            <div className="watch-tags" aria-label="标签">
              {detail.tags.slice(0, 12).map((t) => (
                <span className="pill" key={t}>
                  #{t}
                </span>
              ))}
            </div>
          ) : null}

          <div className="watch-acts" role="group" aria-label="视频操作">
            {!external ? (
              <button
                type="button"
                className={`act-pill${watch.liked ? " on" : ""}`}
                aria-pressed={watch.liked}
                title={watch.liked ? "已点赞（点击取消）" : "点赞（需登录 YouTube 账号）"}
                onClick={() => void actions.toggleLike(vid)}
              >
                <Icon name="thumbsUp" size={16} />
                {likesLabel}
              </button>
            ) : null}
            <button
              type="button"
              className={`act-pill${faved ? " on" : ""}`}
              aria-pressed={faved}
              title={faved ? "取消收藏" : "收藏到本机"}
              onClick={() => void actions.toggleFav(vid)}
            >
              <Icon name="star" size={16} />
              {faved ? "已收藏" : "收藏"}
            </button>
            <button
              type="button"
              className={`act-pill${watch.addedWL ? " on" : ""}`}
              aria-pressed={watch.addedWL}
              title={
                external
                  ? watch.addedWL
                    ? `已在本机「稍后看」（${isDy ? "抖音" : "B站"}，仅本机）`
                    : `加入本机「稍后看」（${isDy ? "抖音" : "B站"}，仅本机）`
                  : watch.addedWL
                    ? "已在 YouTube「稍后观看」"
                    : "加入 YouTube「稍后观看」（需登录）"
              }
              onClick={() => void actions.addWatchLater(vid)}
            >
              <Icon name={watch.addedWL ? "check" : "clock"} size={16} />
              {watch.addedWL ? "已稍后看" : "稍后看"}
            </button>
            <button
              type="button"
              className={`act-pill${inPl ? " on" : ""}`}
              aria-pressed={inPl}
              title={inPl ? "已在全局播放清单（点击打开清单，可一键播放 / 连续播放）" : "加入全局播放清单（三平台通用，可连续播放）"}
              onClick={() => {
                if (inPl) actions.openPlaylist();
                else actions.playlistAdd({ vid, title, channel, dur });
              }}
            >
              <Icon name={inPl ? "check" : "list"} size={16} />
              {inPl ? "已加入清单" : "加入播放清单"}
            </button>
            <button
              type="button"
              className="act-pill"
              title={`下载这个视频到本机（${isDy ? "抖音" : external ? "B站" : "YouTube"} · 进度在「下载」里看）`}
              onClick={() => void actions.startDownload(vid, title)}
            >
              <Icon name="download" size={16} />
              下载
            </button>
            <button
              type="button"
              className={`act-pill${ui.commentOpen ? " on" : ""}`}
              aria-pressed={ui.commentOpen}
              title="打开评论"
              onClick={() => actions.toggleCommentDrawer()}
            >
              <Icon name="comment" size={16} />
              评论
            </button>
            <button
              type="button"
              className="act-pill"
              title="复制视频链接"
              onClick={() => void actions.copyText(shareUrl, "已复制视频链接")}
            >
              <Icon name="link" size={16} />
              复制链接
            </button>
            <button type="button" className="act-pill" title="重新加载当前视频" onClick={() => void actions.replay()} disabled={resolving}>
              <Icon name="refresh" size={16} />
              重试
            </button>
          </div>

          {watch.error && !detail ? (
            <div className="inline-err" role="alert">
              <Icon name="warn" size={14} />
              <span>详情加载失败：{errorToastText(watch.error)}</span>
              <button type="button" className="btn btn-sm" onClick={() => void actions.loadWatchDetail(vid)}>
                重试
              </button>
            </div>
          ) : null}

          {desc ? (
            <div className="watch-desc">
              <div className={`watch-desc-t${watch.descOpen ? "" : " clamp"}`}>{desc}</div>
              {descLong ? (
                <button type="button" className="watch-desc-more" onClick={() => actions.setWatchUi({ descOpen: !watch.descOpen })} aria-expanded={watch.descOpen}>
                  {watch.descOpen ? "收起" : "展开简介"}
                </button>
              ) : null}
            </div>
          ) : watch.loading ? (
            <div className="watch-desc">
              <span className="sk sk-t" />
              <span className="sk sk-m" />
            </div>
          ) : null}
        </div>
      </div>

      {/* 右列：相关推荐 */}
      <aside className="watch-side" aria-label="相关推荐">
        <div className="ws-head">
          <h3>相关推荐</h3>
          {isDy ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void actions.loadDyRelated(vid)}
              disabled={resolving}
              title="抖音相关推荐换一批（yt_dy_related）"
            >
              <Icon name="refresh" size={14} />
              换一批
            </button>
          ) : null}
          <label className="ws-auto" title="播放结束后自动播放下一条">
            <input
              type="checkbox"
              checked={tube.autoplay_next}
              onChange={(e) => void actions.patchTube({ autoplay_next: e.target.checked })}
            />
            <span>自动连播</span>
          </label>
        </div>
        <div className="ws-body">
          {watch.loading && !detail ? (
            <div className="rel-skel" aria-busy="true" aria-label="加载相关推荐">
              {Array.from({ length: 6 }, (_, i) => (
                <div className="rel-item rel-skel-row" key={i}>
                  <span className="sk rel-sk-thumb" />
                  <span className="rel-sk-lines">
                    <span className="sk sk-t" />
                    <span className="sk sk-m" />
                  </span>
                </div>
              ))}
            </div>
          ) : !detail && watch.error ? (
            <div className="inline-err" role="alert">
              <Icon name="warn" size={14} />
              <span>{errorToastText(watch.error)}</span>
              <button type="button" className="btn btn-sm" onClick={() => void actions.loadWatchDetail(vid)}>
                重试
              </button>
            </div>
          ) : (detail?.related.length ?? 0) === 0 ? (
            <div className="ws-empty">没有相关推荐</div>
          ) : (
            <ul className="rel-list">
              {(detail?.related ?? []).map((r) => (
                <li key={r.vid}>
                  <button
                    type="button"
                    className="rel-item"
                    onClick={() => void actions.playVideo({ vid: r.vid, title: r.title, channel: r.channel, dur: r.dur })}
                    title={r.title}
                  >
                    <span className="rel-thumb">
                      <Thumb vid={r.vid} dur={r.dur} live={r.live} thumb={r.thumb} />
                    </span>
                    <span className="rel-txt">
                      <span className="rel-t">{r.title}</span>
                      <span className="rel-c">{r.channel}</span>
                      <span className="rel-m">{[r.views_text, r.published_text].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
