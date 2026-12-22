// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · components/Icon.tsx —— 内联 SVG 图标（不引图标库；24 网格 / 1.8 描边）
// ─────────────────────────────────────────────────────────────────────────────

import type { ReactNode, SVGProps } from "react";

const P: Record<string, ReactNode> = {
  /* 域 / 壳层 */
  tube: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="4" />
      <path d="M10 9.3v5.4l4.4-2.7z" />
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
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.55 1.55M16.95 16.95l1.55 1.55M18.5 5.5l-1.55 1.55M7.05 16.95L5.5 18.5" />
    </>
  ),
  moon: <path d="M20 14.6A8.6 8.6 0 1 1 9.4 4a6.8 6.8 0 0 0 10.6 10.6z" />,
  contrast: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 3.6a8.4 8.4 0 0 1 0 16.8z" fill="currentColor" stroke="none" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.08a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z" />
    </>
  ),

  /* 通用操作 */
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.6l4.6 4.6L19 7.4" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.4" />
      <path d="M15.8 15.8l4.4 4.4" />
    </>
  ),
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
  refresh: (
    <>
      <path d="M20 12a8 8 0 0 1-13.9 5.4M4 12a8 8 0 0 1 13.9-5.4" />
      <path d="M17.9 3.2v3.4h-3.4M6.1 20.8v-3.4h3.4" />
    </>
  ),
  link: <path d="M10.2 13.8a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.3 1.3M13.8 10.2a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.3-1.3" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.2A2.2 2.2 0 0 1 7.2 4h8.8" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.2l8.8 15.2H3.2z" />
      <path d="M12 10v4.2M12 16.8v.2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 11v5M12 7.8v.2" />
    </>
  ),
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,

  /* 导航（rail） */
  inbox: (
    <>
      <path d="M3.5 13.2l2.7-7.6a1.6 1.6 0 0 1 1.5-1.1h8.6a1.6 1.6 0 0 1 1.5 1.1l2.7 7.6v4.6a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z" />
      <path d="M3.5 13.2h4.9l1.4 2.4h4.4l1.4-2.4h4.9" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.4V12l3.1 1.9" />
    </>
  ),
  star: <path d="M12 3.6l2.63 5.33 5.87.85-4.25 4.14 1 5.85L12 16.99l-5.25 2.78 1-5.85L3.5 9.78l5.87-.85z" />,
  list: <path d="M8.2 6.2h11.3M8.2 12h11.3M8.2 17.8h11.3M4.3 6.2h.01M4.3 12h.01M4.3 17.8h.01" />,
  grid: (
    <>
      <rect x="4" y="4" width="6.6" height="6.6" rx="1.6" />
      <rect x="13.4" y="4" width="6.6" height="6.6" rx="1.6" />
      <rect x="4" y="13.4" width="6.6" height="6.6" rx="1.6" />
      <rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.6" />
    </>
  ),

  /* 播放控制 */
  play: <path d="M8 5.3v13.4a.6.6 0 0 0 .92.5l10.9-6.7a.6.6 0 0 0 0-1L8.92 4.8A.6.6 0 0 0 8 5.3z" fill="currentColor" stroke="none" />,
  playOutline: <path d="M8.6 5.6v12.8l10.4-6.4z" />,
  pause: (
    <>
      <rect x="6.8" y="5" width="3.8" height="14" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="13.4" y="5" width="3.8" height="14" rx="1.3" fill="currentColor" stroke="none" />
    </>
  ),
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
  fullscreen: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,

  /* 账号 / 互动 */
  comment: <path d="M20 11.8a8 8 0 0 1-11.7 7.1L4 20l1.1-4.1A8 8 0 1 1 20 11.8z" />,
  heart: <path d="M12 20s-7.4-4.6-7.4-9.9A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.4 2.8C19.4 15.4 12 20 12 20z" />,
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
};

export type IconName = keyof typeof P;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name" | "children"> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 20, className, ...rest }: IconProps) {
  return (
    <svg
      className={className ? `ic ${className}` : "ic"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {P[name]}
    </svg>
  );
}
