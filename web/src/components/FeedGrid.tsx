// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · components/FeedGrid.tsx —— 内容网格（MyDouyin 式 16:9 卡片）与共享小件
//   · Thumb：真实封面走 Tauri 自定义协议 ntimg://localhost/v/<vid>（Rust 直连+磁盘缓存），
//     失败 / 浏览器开发态回落到渐变占位（不显示破图）
//   · FeedGrid：响应式 3–5 列网格；点击封面 / 标题 → 播放；点击频道名 → 频道页
//   · 骨架 / 空态 / 内联错误（重试）三条状态各一份，页面共用
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { avatarClass, fmtDur, gradientClass, imgSrc, initialOf } from "../core/format";
import { lookupVid } from "../core/vidmeta";

/** 封面地址：ntimg:// 由 src-tauri/src/domain/imgcache.rs 提供（先 maxres 再 mqdefault，7 天磁盘缓存）。 */
export function thumbUrl(vid: string): string {
  return `ntimg://localhost/v/${vid}`;
}

const YT_VID_RE = /^[A-Za-z0-9_-]{11}$/;

/** 封面来源（三选一）：
 *  · 显式 `thumb`（B 站 / 抖音 FeedVideo 自带远程封面 URL）→ ntimg://localhost/g/<b64>
 *  · 外部 vid 未给 thumb → 本机元数据缓存里的封面（MiniBar / 历史卡片）
 *  · YouTube 11 位 vid → ntimg://localhost/v/<vid>
 * 都拿不到 → null（渲染渐变占位）。 */
export function thumbSrc(vid: string, thumb?: string): string | null {
  const remote = thumb || lookupVid(vid)?.thumb || "";
  if (remote) return imgSrc(remote);
  return YT_VID_RE.test(vid) ? thumbUrl(vid) : null;
}

export function Thumb({
  vid,
  dur,
  live,
  badge,
  thumb,
}: {
  vid: string;
  dur: number;
  live?: boolean;
  badge?: string;
  /** B 站 / 抖音自带封面 URL（缺省走 ntimg 视频封面 / 本机元数据缓存） */
  thumb?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = thumbSrc(vid, thumb);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  return (
    <span className={`nt-thumb ${gradientClass(vid)}`}>
      {!failed && src ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <span className="nt-thumb-glyph" aria-hidden="true">
          <Icon name="playOutline" size={22} />
        </span>
      )}
      {live ? (
        <span className="nt-dur live">直播</span>
      ) : dur > 0 ? (
        <span className="nt-dur">{fmtDur(dur)}</span>
      ) : null}
      {badge ? <span className="nt-badge">{badge}</span> : null}
    </span>
  );
}

export function Avatar({ name, size }: { name: string; size?: "xs" | "xxs" | "lg" }) {
  const cls = size === "lg" ? "av-lg" : size === "xxs" ? "av-xxs" : size === "xs" ? "av-xs" : "av-sm";
  return (
    <span className={`av ${cls} ${avatarClass(name)}`} aria-hidden="true">
      {initialOf(name)}
    </span>
  );
}

export interface GridItem {
  vid: string;
  title: string;
  channel: string;
  channel_id?: string;
  dur: number;
  live?: boolean;
  views_text?: string;
  published_text?: string;
  badge?: string;
  /** 0–100：观看进度条（历史列表用） */
  progress?: number;
  /** 远程封面 URL（B 站 / 抖音卡片自带；缺省走 ntimg://localhost/v/<vid>） */
  thumb?: string;
}

export function FeedGrid({
  items,
  onPlay,
  onChannel,
  onHide,
  onHideChannel,
  onRemoveWatchLater,
}: {
  items: GridItem[];
  onPlay: (it: GridItem) => void;
  onChannel?: (cid: string, name: string) => void;
  /** 卡片菜单「不感兴趣」（本地屏蔽该视频） */
  onHide?: (it: GridItem) => void;
  /** 卡片菜单「不看此频道」（本地屏蔽整个频道） */
  onHideChannel?: (it: GridItem) => void;
  /** 卡片菜单「从稍后观看移除」（账号稍后观看列表） */
  onRemoveWatchLater?: (it: GridItem) => void;
}) {
  const [menuVid, setMenuVid] = useState<string | null>(null);
  useEffect(() => {
    if (!menuVid) return;
    const onDoc = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest(".vcardx-ops")) return;
      setMenuVid(null);
    };
    window.addEventListener("pointerdown", onDoc);
    return () => window.removeEventListener("pointerdown", onDoc);
  }, [menuVid]);

  const hasMenu = !!(onHide || onHideChannel || onRemoveWatchLater);
  return (
    <div className="v-grid">
      {items.map((it) => (
        <article className="vcardx" key={it.vid}>
          <button type="button" className="vcardx-cover" onClick={() => onPlay(it)} aria-label={it.title} title={it.title}>
            <Thumb vid={it.vid} dur={it.dur} live={it.live} badge={it.badge} thumb={it.thumb} />
            {it.progress != null && it.progress > 0 ? (
              <span className="vcardx-prog" aria-hidden="true">
                <i style={{ width: `${Math.min(100, it.progress)}%` }} />
              </span>
            ) : null}
          </button>
          <div className="vcardx-body">
            <div className="vcardx-titlerow">
              <button type="button" className="vcardx-title" onClick={() => onPlay(it)} title={it.title}>
                {it.title}
              </button>
              {hasMenu ? (
                <div className="vcardx-ops">
                  <button
                    type="button"
                    className="vcardx-more"
                    aria-label="更多操作"
                    aria-haspopup="menu"
                    aria-expanded={menuVid === it.vid}
                    title="更多操作"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuVid(menuVid === it.vid ? null : it.vid);
                    }}
                  >
                    <Icon name="more" size={16} />
                  </button>
                  {menuVid === it.vid ? (
                    <div className="vcardx-pop" role="menu" aria-label="卡片操作">
                      {onRemoveWatchLater ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="vcardx-pop-item"
                          onClick={() => {
                            setMenuVid(null);
                            onRemoveWatchLater(it);
                          }}
                        >
                          <Icon name="close" size={14} />
                          从稍后观看移除
                        </button>
                      ) : null}
                      {onHide ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="vcardx-pop-item"
                          onClick={() => {
                            setMenuVid(null);
                            onHide(it);
                          }}
                        >
                          <Icon name="close" size={14} />
                          不感兴趣
                        </button>
                      ) : null}
                      {onHideChannel && (it.channel_id || it.channel) ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="vcardx-pop-item"
                          onClick={() => {
                            setMenuVid(null);
                            onHideChannel(it);
                          }}
                        >
                          <Icon name="users" size={14} />
                          不看此频道{it.channel ? `：${it.channel}` : ""}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            {it.channel ? (
              it.channel_id && onChannel ? (
                <button
                  type="button"
                  className="vcardx-chan"
                  onClick={() => onChannel(it.channel_id ?? "", it.channel)}
                  title={`查看频道：${it.channel}`}
                >
                  <Avatar name={it.channel} size="xxs" />
                  <span className="vcardx-cname">{it.channel}</span>
                </button>
              ) : (
                <span className="vcardx-chan">
                  <Avatar name={it.channel} size="xxs" />
                  <span className="vcardx-cname">{it.channel}</span>
                </span>
              )
            ) : null}
            <div className="vcardx-sub">{[it.views_text, it.published_text].filter(Boolean).join(" · ")}</div>
          </div>
        </article>
      ))}
    </div>
  );
}

export function GridSkeleton({ n = 12 }: { n?: number }) {
  return (
    <div className="v-grid" aria-busy="true" aria-label="加载中">
      {Array.from({ length: n }, (_, i) => (
        <div className="vcardx skcard" key={i}>
          <span className="sk sk-cover" />
          <span className="sk sk-t" />
          <span className="sk sk-m" />
        </div>
      ))}
    </div>
  );
}

export function PageError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="page-err" role="alert">
      <Icon name="warn" size={22} />
      <div className="page-err-t">{text}</div>
      <button type="button" className="btn" onClick={onRetry}>
        <Icon name="refresh" size={14} />
        重试
      </button>
    </div>
  );
}

export function PageEmpty({
  icon = "film",
  title,
  sub,
  action,
}: {
  icon?: "film" | "search" | "star" | "clock" | "inbox" | "tube";
  title: string;
  sub?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="page-empty">
      <span className="page-empty-ic" aria-hidden="true">
        <Icon name={icon} size={26} />
      </span>
      <b>{title}</b>
      {sub ? <span>{sub}</span> : null}
      {action ? (
        <button type="button" className="btn ok" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
