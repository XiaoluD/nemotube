// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · components/FeedGrid.tsx —— 内容网格（MyDouyin 式 16:9 卡片）与共享小件
//   · Thumb：真实封面走 Tauri 自定义协议 ntimg://localhost/v/<vid>（Rust 直连+磁盘缓存），
//     失败 / 浏览器开发态回落到渐变占位（不显示破图）
//   · FeedGrid：响应式 3–5 列网格；点击封面 / 标题 → 播放；点击频道名 → 频道页
//   · 骨架 / 空态 / 内联错误（重试）三条状态各一份，页面共用
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Icon } from "./Icon";
import { avatarClass, fmtDur, gradientClass, initialOf } from "../core/format";

/** 封面地址：ntimg:// 由 src-tauri/src/domain/imgcache.rs 提供（先 maxres 再 mqdefault，7 天磁盘缓存）。 */
export function thumbUrl(vid: string): string {
  return `ntimg://localhost/v/${vid}`;
}

export function Thumb({
  vid,
  dur,
  live,
  badge,
}: {
  vid: string;
  dur: number;
  live?: boolean;
  badge?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`nt-thumb ${gradientClass(vid)}`}>
      {!failed && vid ? (
        <img src={thumbUrl(vid)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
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
}

export function FeedGrid({
  items,
  onPlay,
  onChannel,
}: {
  items: GridItem[];
  onPlay: (it: GridItem) => void;
  onChannel?: (cid: string, name: string) => void;
}) {
  return (
    <div className="v-grid">
      {items.map((it) => (
        <article className="vcardx" key={it.vid}>
          <button type="button" className="vcardx-cover" onClick={() => onPlay(it)} aria-label={it.title} title={it.title}>
            <Thumb vid={it.vid} dur={it.dur} live={it.live} badge={it.badge} />
            {it.progress != null && it.progress > 0 ? (
              <span className="vcardx-prog" aria-hidden="true">
                <i style={{ width: `${Math.min(100, it.progress)}%` }} />
              </span>
            ) : null}
          </button>
          <div className="vcardx-body">
            <button type="button" className="vcardx-title" onClick={() => onPlay(it)} title={it.title}>
              {it.title}
            </button>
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
