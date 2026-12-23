// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · components/shortcuts.ts —— 全局快捷键的唯一展示源
//
// 对齐基准的 `KT_SHORTCUTS`（小丑鱼 web/js/00-core.js:178-187）：说明写在哪儿
// （`?` 浮层 / 设置 › 快捷键 / 空态键位行）都读这一份；键位改动只动这里 + App.tsx 的
// keydown（那里是真值来源，本表是它的展示投影）。
//
// 纪律：**只写本轮真实可用的键**。没绑的（1-9 数字跳台、↑↓ 换台、E 节目单、⌘= / ⌘- 音量…）
// 不进表 —— 否则「说明写 R、实际按 R 没反应」（基准 00-core.js:175 同口径）。
// 输入框 / 可编辑元素聚焦时，裸键（非 ⌘ 组合）一律不触发；⌘K / ⌘F / ⌘⇧V / ⌘, / Esc 仍生效。
// ─────────────────────────────────────────────────────────────────────────────

export interface ShortcutRow {
  /** 键帽逐个放：组合键写 ["⌘", "K"]，并列键写 ["←", "→"]；渲染成多个 .kbd */
  keys: string[];
  /** 这组键做什么（一句话，动宾） */
  label: string;
}

export interface ShortcutGroup {
  /** 分组标题（播放 / 导航 / 界面 …） */
  title: string;
  rows: ShortcutRow[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "播放",
    rows: [
      { keys: ["空格"], label: "播放 / 暂停" },
      { keys: ["←", "→"], label: "快退 / 快进 10 秒" },
      { keys: ["M"], label: "静音 / 取消静音" },
      { keys: ["F"], label: "全屏窗口" },
      { keys: ["R"], label: "刷新当前页" },
    ],
  },
  {
    title: "导航",
    rows: [
      { keys: ["Esc"], label: "关闭浮层 / 返回上一层" },
      { keys: ["⌘", "K"], label: "搜索面板（搜 YouTube · 粘贴链接）" },
      { keys: ["⌘", "F"], label: "聚焦首页搜索框" },
      { keys: ["⌘", "⇧", "V"], label: "粘贴链接直接播放" },
      { keys: ["⌘", ","], label: "打开 / 关闭设置" },
    ],
  },
  {
    title: "界面",
    rows: [{ keys: ["?"], label: "快捷键浮层（再按 ? 或 Esc 关闭）" }],
  },
];

/** 空态键位行（Stage.tsx 的 .empty-keys，A10）：只取最核心的 4 个，顺序固定。
 *  与基准 `KT_EMPTY_KEYS` 同位（基准是数字跳台/换台/节目单/重试，NemoTube 无这些键）。 */
export const EMPTY_KEYS: ShortcutRow[] = [
  { keys: ["?"], label: "快捷键" },
  { keys: ["⌘", "K"], label: "搜索面板" },
  { keys: ["⌘", "F"], label: "聚焦首页搜索框" },
  { keys: ["空格"], label: "播放 / 暂停" },
];
