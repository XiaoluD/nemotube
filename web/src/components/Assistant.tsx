// Assistant：四栏壳第四栏 —— 右栏「小助手」（§26 拍板：展开 280 / 收起 44 竖条，状态持久化）
//   · 展开态 .rbar（280）：52 头「小助手 + 当前平台 + 折叠键」→ 滚动体三段：
//       ① 正在播放（迷你播放器卡 .mpc：封面 / 标题 / 进度条 / 时间 / 播放暂停 / 去观看页）
//       ② 接下来播放（.q-row 队列：优先当前详情的 related，缺省回落到当前平台首页流）
//       ③ 账号（三平台账号卡 .acc-row：YouTube / B站 / 抖音 各自真实登录态，P4 起全部接入）
//   · 收起态 .rstrip（44）：展开键 / 分隔 / 在播声波（有在播时 .on）/ 队列 / 账号 / 弹性留白 / 设置
//   · 需求 3（本轮）：默认折叠（state.asstCollapsed 默认 true，store 持久化 v2 键），点击向左展开成 .rbar；
//     展开宽度 220–460（默认 300）与第二栏同规则：左缘 .rcol-resize 拖动 / 双击复位 / ←→ ±10
import type { PointerEvent as ReactPointerEvent } from "react";
import { Icon, type IconName } from "./Icon";
import { useStore } from "../store/store";
import { Thumb } from "./FeedGrid";
import { PLATFORM_LABEL, PLATFORMS, vidInPlatform, type Platform } from "../store/state";
import { fmtDur, fmtPos } from "../core/format";
import type { FeedVideo } from "../core/types";

const PLAT_ICON: Record<Platform, IconName> = { youtube: "tube", bili: "monitor", douyin: "live" };

export interface AssistantProps {
  width: number;
  min: number;
  max: number;
  onResizeStart: (e: ReactPointerEvent<HTMLElement>) => void;
  onReset: () => void;
  onResizeBy: (delta: number) => void;
}

const NOOP_PROPS: AssistantProps = { width: 300, min: 220, max: 460, onResizeStart: () => {}, onReset: () => {}, onResizeBy: () => {} };

export function Assistant(props: Partial<AssistantProps> = {}) {
  const { width, min, max, onResizeStart, onReset, onResizeBy } = { ...NOOP_PROPS, ...props };
  const { state, actions } = useStore();
  const { ui, play, auth, watch } = state;
  const platform = ui.platform;
  const collapsed = ui.asstCollapsed;

  const hasPlay = !!play.vid && play.phase !== "idle" && play.phase !== "error";
  const vid = play.vid ?? "";
  const detail = watch.detail && watch.vid === play.vid ? watch.detail : null;
  const dur = play.duration > 0 ? play.duration : detail?.duration || play.durHint || 0;
  const pos = Math.max(0, play.pos);
  const pct = dur > 0 ? Math.min(100, Math.max(0, Math.round((pos / dur) * 100))) : 0;
  const playing = play.phase === "playing";
  const title = detail?.title ?? play.title ?? "正在播放";
  const channel = detail?.channel ?? play.channel ?? "";

  /* 接下来播放：优先当前详情 related（后端按当前平台回）= 剔除在播那条；否则回落到当前平台的列表流 */
  let rel: FeedVideo[] = [];
  if (detail?.related?.length) rel = detail.related;
  else if (platform === "bili") rel = state.bili.items.filter((r) => vidInPlatform(r.vid, platform));
  else if (platform === "douyin") rel = state.dy.items.filter((r) => vidInPlatform(r.vid, platform));
  else rel = state.home.items;
  const queue = rel.filter((r) => r.vid !== vid).slice(0, 8);

  const ytLogged = auth.logged_in && !!auth.account;
  const { bili: biliAcc, dy: dyAcc } = state.platAuth;
  const acctOf = (p: Platform): { name: string; sub: string; ok: boolean } => {
    const acc = p === "youtube" ? (ytLogged ? auth.account : null) : p === "bili" ? (biliAcc.logged_in ? biliAcc.account : null) : dyAcc.logged_in ? dyAcc.account : null;
    if (acc) return { name: PLATFORM_LABEL[p], sub: acc.name, ok: true };
    return { name: PLATFORM_LABEL[p], sub: "未登录 · 点此登录", ok: false };
  };

  /* ── 收起态：44px 竖条 ── */
  if (collapsed) {
    return (
      <aside className="rstrip" aria-label="小助手（已收起）">
        <button
          type="button"
          className="rs-btn"
          title="展开小助手"
          aria-label="展开小助手"
          aria-expanded={false}
          onClick={() => actions.toggleAssistant()}
        >
          <Icon name="arrowLeft" size={17} />
        </button>
        <span className="rs-sep" aria-hidden="true" />
        <button
          type="button"
          className={"rs-btn" + (hasPlay ? " on" : "")}
          title={hasPlay ? `正在播放${pct > 0 ? ` · 已看 ${pct}%` : ""}` : "还没有在播的视频"}
          aria-label={hasPlay ? `正在播放${pct > 0 ? `，已看 ${pct}%` : ""}，点击展开小助手` : "还没有在播的视频"}
          onClick={() => actions.toggleAssistant()}
        >
          {hasPlay ? (
            <span className="rs-eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <Icon name="playOutline" size={17} />
          )}
        </button>
        <button
          type="button"
          className="rs-btn"
          title={queue.length > 0 ? `播放队列 · ${queue.length}` : "播放队列"}
          aria-label={`播放队列${queue.length > 0 ? `，${queue.length} 条` : ""}`}
          onClick={() => actions.toggleAssistant()}
        >
          <Icon name="list" size={17} />
          {queue.length > 0 ? (
            <span className="rs-badge" aria-hidden="true">
              {queue.length}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="rs-btn"
          title="账号"
          aria-label="账号"
          onClick={() => actions.openSettings("account")}
        >
          <Icon name="user" size={17} />
        </button>
        <span className="rs-sp" />
        <button
          type="button"
          className="rs-btn"
          title="设置"
          aria-label="设置"
          onClick={() => actions.openSettings("appearance")}
        >
          <Icon name="gear" size={17} />
        </button>
      </aside>
    );
  }

  /* ── 展开态：280px 右栏 ── */
  return (
    <aside className="rbar" aria-label="小助手">
      <div className="rhead">
        <span className="rh-t">小助手</span>
        <span className="rh-sub">{PLATFORM_LABEL[platform]}</span>
        <span className="rh-sp" />
        <button
          type="button"
          className="rh-btn"
          title="收起右栏（缩成 44px 竖条）"
          aria-label="收起小助手"
          aria-expanded={true}
          onClick={() => actions.toggleAssistant()}
        >
          <Icon name="chevronRight" size={16} />
        </button>
      </div>

      <div className="rbody">
        {/* ① 正在播放 */}
        <section className="rsec" aria-label="正在播放">
          <div className="rh3">
            <span>正在播放</span>
            <span className="rt-r">{hasPlay && pct > 0 ? `已看 ${pct}%` : hasPlay ? "在播" : ""}</span>
          </div>
          {hasPlay ? (
            <div className="mpc">
              <button type="button" className="mpc-th" onClick={() => actions.focusPlayer()} aria-label="打开观看页" title="打开观看页">
                <Thumb vid={vid} dur={dur} />
                <span className="mpc-ov" aria-hidden="true">
                  <Icon name={playing ? "pause" : "play"} size={22} />
                </span>
              </button>
              <button type="button" className="mpc-t" onClick={() => actions.focusPlayer()} title={title}>
                {title}
              </button>
              <span className="mpc-m">
                {channel}
                {channel && dur > 0 ? " · " : ""}
                {dur > 0 ? fmtDur(dur) : ""}
              </span>
              <span className="mpc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="播放进度">
                <i style={{ width: `${pct}%` }} />
              </span>
              <div className="mpc-row">
                <span className="mpc-time">
                  {fmtPos(pos)} / {dur > 0 ? fmtDur(dur) : "--:--"}
                </span>
                <span className="rh-sp" />
                <button
                  type="button"
                  className="mpc-play"
                  onClick={() => void actions.togglePause()}
                  aria-label={playing ? "暂停" : "播放"}
                  title={playing ? "暂停（Space）" : "播放（Space）"}
                >
                  <Icon name={playing ? "pause" : "play"} size={15} />
                </button>
                <button type="button" className="mpc-open" onClick={() => actions.focusPlayer()} title="打开观看页">
                  <Icon name="fullscreen" size={13} />
                  观看
                </button>
              </div>
            </div>
          ) : (
            <div className="mpc-empty">
              <span className="mpc-ic" aria-hidden="true">
                <Icon name="playOutline" size={18} />
              </span>
              <span>
                还没有在播的视频
                <br />
                点开任意视频，这里会显示进度
              </span>
            </div>
          )}
        </section>

        {/* ② 接下来播放 */}
        <section className="rsec" aria-label="接下来播放">
          <div className="rh3">
            <span>接下来播放</span>
            <span className="rt-r">{queue.length > 0 ? `${queue.length} 条` : ""}</span>
          </div>
          {queue.length > 0 ? (
            queue.map((r) => (
              <button
                key={r.vid}
                type="button"
                className={"q-row" + (r.vid === vid ? " on" : "")}
                title={r.title}
                onClick={() => void actions.playVideo({ vid: r.vid, title: r.title, channel: r.channel, dur: r.dur })}
              >
                <span className="q-th">
                  <Thumb vid={r.vid} dur={r.dur} live={r.live} thumb={r.thumb} />
                </span>
                <span className="q-tx">
                  <span className="q-t">{r.title}</span>
                  <span className="q-m">
                    {r.channel}
                    {r.dur > 0 ? ` · ${fmtDur(r.dur)}` : ""}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <div className="mpc-empty">
              <span>播放视频后，这里会推荐接下来看的内容</span>
            </div>
          )}
        </section>

        {/* ③ 账号 */}
        <section className="rsec" aria-label="账号">
          <div className="rh3">
            <span>账号</span>
            <span className="rt-r">三平台独立</span>
          </div>
          <div className="acc-list">
            {PLATFORMS.map((p) => {
              const a = acctOf(p);
              return (
                <button
                  key={p}
                  type="button"
                  className={"acc-row" + (platform === p ? " on" : "")}
                  onClick={() => actions.openSettings("account")}
                  title={`${a.name}：${a.sub}`}
                >
                  <span className="acc-ico" aria-hidden="true">
                    <Icon name={PLAT_ICON[p]} size={15} />
                  </span>
                  <span className="acc-tx">
                    <span className="acc-nm">{a.name}</span>
                    <span className="acc-s">{a.sub}</span>
                  </span>
                  <span className={"acc-dot" + (a.ok ? " ok" : "")} aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <div className="acc-note">
            <Icon name="lock" size={11} />
            <span>Cookie 仅存本机（0600）· 不进日志 · 退出即删</span>
          </div>
        </section>
      </div>

      <button
        type="button"
        className="rcol-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整小助手列宽"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        title="拖动调整小助手列宽（220–460，双击复位 300）"
        onPointerDown={onResizeStart}
        onDoubleClick={onReset}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            onResizeBy(10);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            onResizeBy(-10);
          }
        }}
      />
    </aside>
  );
}
