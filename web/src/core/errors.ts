// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/errors.ts
//
// 12 条错误码 → { text(中文一句), actions[] }（IPC.md §4.1 唯一文案源）。
// Rust 只回 {code, detail?}；文案与动作按钮全部由本表生成。
// ─────────────────────────────────────────────────────────────────────────────

import type { Action, AppError, ErrorCode } from "./types";

export interface ErrorSpec {
  /** 中文一句话（ErrorPanel 主文案 / toast） */
  text: string;
  /** 动作按钮（顺序即展示顺序） */
  actions: Action[];
  /** 不可恢复（仅作样式提示：ErrorPanel 不强调 retry） */
  unrecoverable?: boolean;
}

export const ERROR_TABLE: Record<ErrorCode, ErrorSpec> = {
  URL_INVALID: {
    text: "链接无效：支持 YouTube 视频 / 频道 / 播放列表，以及 B站、抖音的视频链接",
    actions: [],
    unrecoverable: true,
  },
  YTDLP_MISSING: {
    text: "没有找到 yt-dlp，请先安装，或在设置里指定它的路径",
    actions: ["open_settings", "copy_install_cmd"],
  },
  YTDLP_FAIL_BOT: {
    text: "YouTube 要求登录验证（机器人检查）：建议升级 yt-dlp 或稍后再试",
    actions: ["copy_upgrade_cmd", "open_settings"],
  },
  YTDLP_FAIL_UNAVAILABLE: {
    text: "视频不可用：可能已删除、设为私有，或受地区 / 版权限制",
    actions: ["back"],
    unrecoverable: true,
  },
  YTDLP_FAIL_UNKNOWN: {
    text: "yt-dlp 出了未知错误：可以复制日志路径查看详情，或重试一次",
    actions: ["copy_log_path", "retry"],
  },
  PROXY_UNREACHABLE: {
    text: "代理连不上：请检查设置里的代理地址，或先关掉代理再试",
    actions: ["open_settings", "retry"],
  },
  NETWORK: {
    text: "网络请求超时或失败：请检查网络后重试",
    actions: ["retry"],
  },
  MPV_NO_FIRST_FRAME: {
    text: "15 秒内没有拿到第一帧画面：请重试，或检查代理 / 网络",
    actions: ["retry", "copy_log_path"],
  },
  MPV_UNAVAILABLE: {
    text: "找不到 libmpv 播放库，暂时无法播放",
    actions: ["copy_log_path", "open_settings"],
    unrecoverable: true,
  },
  AI_NOT_CONFIGURED: {
    text: "还没有配置 AI 摘要（BYOK）：请到设置里填写网关与模型",
    actions: ["open_settings"],
  },
  AUTH_REQUIRED: {
    text: "这个操作需要先登录 YouTube 账号",
    actions: ["open_settings", "login"],
  },
  AUTH_FAILED: {
    text: "登录凭据已失效或被 YouTube 拒绝：请重新登录",
    actions: ["login", "retry"],
  },
};

/** 动作枚举 → 按钮中文标签（IPC.md §4.1）。 */
export const ACTION_LABEL: Record<Action, string> = {
  open_settings: "打开设置",
  copy_install_cmd: "复制安装命令",
  copy_upgrade_cmd: "复制升级命令",
  copy_log_path: "复制日志路径",
  retry: "重试",
  back: "返回列表",
  login: "登录",
};

/** 复制类动作要写入剪贴板的内容。 */
export const ACTION_PAYLOAD: Partial<Record<Action, { text: string; toast: string }>> = {
  copy_install_cmd: { text: "brew install yt-dlp", toast: "已复制安装命令" },
  copy_upgrade_cmd: { text: "yt-dlp -U", toast: "已复制升级命令" },
  copy_log_path: {
    text: "~/Library/Application Support/top.wusi321.nemotube/logs/app.log",
    toast: "已复制日志路径",
  },
};

/** 错误码兜底：未知码（后端越界/版本错配）一律按 YTDLP_FAIL_UNKNOWN 展示。 */
export function specOf(code: ErrorCode | string): ErrorSpec {
  return (ERROR_TABLE as Record<string, ErrorSpec | undefined>)[code] ?? ERROR_TABLE.YTDLP_FAIL_UNKNOWN;
}

export function errorActions(code: ErrorCode | string): Action[] {
  return specOf(code).actions;
}

/**
 * AppError → 展示文案。
 * DATA-MODEL §3：`detail` 以 `limit:` 开头特判为订阅源上限文案（10 条封闭码表不动）。
 */
export function describeError(err: AppError): string {
  if (err.detail && err.detail.startsWith("limit:") && err.code === "YTDLP_FAIL_UNKNOWN") {
    return "订阅源已达上限 200，请先删除不用的源";
  }
  return specOf(err.code).text;
}

/** 把 AppError 变成一行短的 toast 文本（含错误码，便于对照日志）。 */
export function errorToastText(err: AppError): string {
  return `${describeError(err)}（${err.code}）`;
}
