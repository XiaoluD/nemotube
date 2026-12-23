// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · components/Icon.tsx —— 内联 SVG 图标（不引第三方图标库）
//
// 单一事实源 = 小丑鱼 `web/js/00-core.js` 的 `ICON_PATHS`（40 枚，24 网格 / 1.8 描边 / round /
// currentColor），由 `tools/design/sync-icons.mjs` 生成到 `icon-paths.gen.ts`（勿手改）。
// 本文件只留三样：
//   1) LOCAL_ICONS —— 小丑鱼没有的 NemoTube 独有图标（24 枚，原样保留；新图标先查上游 40 枚）
//   2) ALIASES     —— 一版过渡别名（旧名 → 上游名），阶段 3 清空
//   3) Icon 组件   —— 消费生成物 + LOCAL_ICONS；新增 title（可访问名，与上游 icon(name,size,title) 同形）
// ─────────────────────────────────────────────────────────────────────────────

import type { ReactNode, SVGProps } from "react";
import { ICON_PATHS } from "./icon-paths.gen";

type GenIconName = keyof typeof ICON_PATHS;

/* ── 1) NemoTube 独有图标（小丑鱼 ICON_PATHS 没有；规格同上游：24 网格 / 1.8 描边 / round / currentColor） ── */
const LOCAL_ICONS = {
  /* 域 / 壳层 */
  tube: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="4" />
      <path d="M10 9.3v5.4l4.4-2.7z" />
    </>
  ),
  /* 三平台台标（需求 14：一轨三键要「不看文字就分得清」——实心播放徽标 / 带天线的小电视 / 音符） */
  yt: (
    <path
      d="M6.8 5.4h10.4a4.2 4.2 0 0 1 4.2 4.2v4.8a4.2 4.2 0 0 1-4.2 4.2H6.8a4.2 4.2 0 0 1-4.2-4.2V9.6a4.2 4.2 0 0 1 4.2-4.2Zm3.4 3.8 5.1 2.8-5.1 2.8Z"
      fill="currentColor"
      fillRule="evenodd"
      clipRule="evenodd"
      stroke="none"
    />
  ),
  bili: (
    <>
      <rect x="2.8" y="7.2" width="18.4" height="12.6" rx="3.6" />
      <path d="M8.6 7.2 6.3 3.7M15.4 7.2l2.3-3.5" />
      <circle cx="8.9" cy="13.2" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="15.1" cy="13.2" r="1.25" fill="currentColor" stroke="none" />
    </>
  ),
  douyin: (
    <>
      <path d="M13 3.4v12.1" />
      <path d="M13 3.4c.4 2.5 2.4 4.3 5 4.5" />
      <circle cx="9.4" cy="15.5" r="3.5" />
    </>
  ),
  live: (
    <>
      <circle cx="12" cy="12" r="2.2" />
      <path d="M7.7 7.7a6.1 6.1 0 0 0 0 8.6M16.3 7.7a6.1 6.1 0 0 1 0 8.6M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.1 0 1.9-.8 1.9-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.7 1.8-1.7h1.4a4.9 4.9 0 0 0 4.9-4.9c0-3.9-4-6.8-9-6.8z" />
      <circle cx="7.6" cy="11.4" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="10.4" cy="7.6" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="15" cy="8.2" r="1.05" fill="currentColor" stroke="none" />
    </>
  ),
  contrast: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 3.6a8.4 8.4 0 0 1 0 16.8z" fill="currentColor" stroke="none" />
    </>
  ),
  /* 原 settings（齿轮）已并入上游 `gear`（见 ALIASES）；原 alert（三角警示）已并入上游 `warn`，不再本地重复。 */

  /* 通用操作 */
  plus: <path d="M12 5v14M5 12h14" />,
  more: (
    <>
      <circle cx="5.2" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18.8" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  arrowLeft: <path d="M19 12H5.4M11.4 5.8L5.2 12l6.2 6.2" />,
  chevronRight: <path d="M9.5 6l6 6-6 6" />,
  chevronDown: <path d="M6 9.5l6 6 6-6" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.2A2.2 2.2 0 0 1 7.2 4h8.8" />
    </>
  ),
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,

  /* 导航（rail / 底部 Dock） */
  home: (
    <>
      <path d="M4 10.6L12 4l8 6.6V19a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 19z" />
      <path d="M9.6 20.6v-6h4.8v6" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 13.2l2.7-7.6a1.6 1.6 0 0 1 1.5-1.1h8.6a1.6 1.6 0 0 1 1.5 1.1l2.7 7.6v4.6a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z" />
      <path d="M3.5 13.2h4.9l1.4 2.4h4.4l1.4-2.4h4.9" />
    </>
  ),

  /* 播放控制 */
  playOutline: <path d="M8.6 5.6v12.8l10.4-6.4z" />,
  skip: (
    <>
      <path d="M5 5.6v12.8l9.2-6.4z" fill="currentColor" stroke="none" />
      <rect x="16.2" y="5.6" width="2.6" height="12.8" rx="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  skipIntro: (
    <>
      <path d="M5 5.6v12.8l8-6.4z" />
      <path d="M16 5.6v12.8" />
      <path d="M19.5 8.4L22 12l-2.5 3.6" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.6v4.8h3.6L12 18.4V5.6L7.6 9.6z" />
      <path d="M15.6 9.1a4.2 4.2 0 0 1 0 5.8M18.1 6.6a7.8 7.8 0 0 1 0 10.8" />
    </>
  ),
  volumeX: (
    <>
      <path d="M4 9.6v4.8h3.6L12 18.4V5.6L7.6 9.6z" />
      <path d="M16 9.8l4.4 4.4M20.4 9.8L16 14.2" />
    </>
  ),
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  captions: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M10.6 10.4a2.6 2.6 0 1 0 0 3.2M17.2 10.4a2.6 2.6 0 1 0 0 3.2" />
    </>
  ),

  /* 账号 / 互动 */
  comment: <path d="M20 11.8a8 8 0 0 1-11.7 7.1L4 20l1.1-4.1A8 8 0 1 1 20 11.8z" />,
  thumbsUp: <path d="M7.2 10.6v9H4.2v-9zM7.2 10.6l4-6.4a1.9 1.9 0 0 1 3.2 2l-1.3 4h4.7a1.9 1.9 0 0 1 1.85 2.4l-1.75 5.5a1.9 1.9 0 0 1-1.8 1.3H7.2" />,
  bookmark: <path d="M6 4.5h12v15.2l-6-3.8-6 3.8z" />,
  user: (
    <>
      <circle cx="12" cy="8.4" r="3.8" />
      <path d="M4.6 20a7.4 7.4 0 0 1 14.8 0" />
    </>
  ),
  logout: <path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10M15 8l4 4-4 4M19 12H9.4" />,
  film: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <path d="M8 4.5v15M16 4.5v15M3.5 9.5h4.5M16 9.5h4.5M3.5 14.5h4.5M16 14.5h4.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11.2M7.6 11.2 12 15.6l4.4-4.4" />
      <path d="M4.6 19.4h14.8" />
    </>
  ),
} satisfies Record<string, ReactNode>;

/* ── 2) 别名层（一版过渡；只增不减，阶段 3 / 合并抽包时清空） ──
 * 口径（docs/reviews/align-architect.md §4.2）：NemoTube 旧名 → 上游键名，只有语义同一枚的两对。
 *   alert    = 三角警示 → 上游 `warn`（同义图形；NemoTube 侧调用点零改动）
 *   settings = 齿轮     → 上游 `gear`
 * 其余上游没有的 NemoTube 名（chevronDown/plus/…）留在 LOCAL_ICONS，不造别名。
 * 注：同名 16 枚（check/clock/close/fullscreen/grid/heart/info/link/list/moon/pause/play/refresh/
 * search/star/sun）按「基准优先」直接用生成物图形，语义逐个核对仍成立（见同步汇报）。 */
const ALIASES = {
  alert: "warn",
  settings: "gear",
} as const satisfies Record<string, GenIconName>;

export type LocalIconName = keyof typeof LOCAL_ICONS;
export type AliasIconName = keyof typeof ALIASES;
/** 可用图标名 = 上游生成物 ∪ NemoTube 独有 ∪ 过渡别名（别名输入同样合法） */
export type IconName = GenIconName | LocalIconName | AliasIconName;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name" | "children"> {
  name: IconName;
  size?: number;
  /** 图标是唯一可访问名时传（如只有图标的 .iconbtn）：输出 aria-hidden="false" + role="img" + <title>；
   *  不传保持 aria-hidden="true"（与上游 icon(name, size, title) 同形）。 */
  title?: string;
}

function genKeyOf(name: IconName): GenIconName | null {
  if (Object.prototype.hasOwnProperty.call(ALIASES, name)) return ALIASES[name as AliasIconName];
  return Object.prototype.hasOwnProperty.call(ICON_PATHS, name) ? (name as GenIconName) : null;
}

export function Icon({ name, size = 20, title, className, ...rest }: IconProps) {
  const genKey = genKeyOf(name);
  return (
    <svg
      className={className ? `ico ${className}` : "ico"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? false : true}
      role={title ? "img" : undefined}
      focusable="false"
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {genKey ? (
        <g dangerouslySetInnerHTML={{ __html: ICON_PATHS[genKey] }} />
      ) : (
        LOCAL_ICONS[name as LocalIconName]
      )}
    </svg>
  );
}
