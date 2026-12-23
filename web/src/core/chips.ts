// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/chips.ts —— 首页栏目行（需求 5）：第二栏搜索框下的 chips
//   · B 站：推荐 / 热门 / 排行（排行另起一行分区 rid）
//   · 抖音：推荐 / 热榜
//   · YouTube：全部 / 播客 / 游戏 / 音乐 / 合辑 / 直播 / 旅游 / 足球 / 最近上传 / 已观看 / 发现新视频
//     「全部 / 发现新视频」= 首页推荐流；「最近上传」= 账号订阅动态；「已观看」= 观看记录；主题类 = YouTube 搜索
// ─────────────────────────────────────────────────────────────────────────────
import type { IconName } from "../components/Icon";
import type { BiliTab, DyTab } from "../store/state";

export interface YtChipDef {
  id: string;
  label: string;
  icon: IconName;
  /** 主题类 chip 的 YouTube 搜索词（空 = 非搜索类，走首页 / 订阅 / 历史切片） */
  query?: string;
  /** 搜索类型筛选（直播） */
  kind?: string;
}

export const YT_CHIPS: YtChipDef[] = [
  { id: "all", label: "全部", icon: "grid" },
  { id: "podcast", label: "播客", icon: "mic", query: "播客" },
  { id: "gaming", label: "游戏", icon: "sparkle", query: "游戏" },
  { id: "music", label: "音乐", icon: "play", query: "音乐" },
  { id: "mix", label: "合辑", icon: "list", query: "合辑" },
  { id: "live", label: "直播", icon: "live", query: "直播", kind: "live" },
  { id: "travel", label: "旅游", icon: "pin", query: "旅游" },
  { id: "football", label: "足球", icon: "star", query: "足球" },
  { id: "recent", label: "最近上传", icon: "clock" },
  { id: "watched", label: "已观看", icon: "history" },
  { id: "discover", label: "发现新视频", icon: "refresh" },
];

export const BILI_CHIPS: { id: BiliTab; label: string; icon: IconName }[] = [
  { id: "feed", label: "推荐", icon: "sparkle" },
  { id: "popular", label: "热门", icon: "live" },
  { id: "ranking", label: "排行", icon: "list" },
];

export const BILI_RIDS: { v: number; l: string }[] = [
  { v: 0, l: "全站" },
  { v: 1, l: "动画" },
  { v: 3, l: "音乐" },
  { v: 4, l: "游戏" },
  { v: 36, l: "知识" },
  { v: 188, l: "科技" },
  { v: 160, l: "生活" },
  { v: 211, l: "美食" },
  { v: 181, l: "影视" },
  { v: 119, l: "鬼畜" },
];

export const DY_CHIPS: { id: DyTab; label: string; icon: IconName }[] = [
  { id: "feed", label: "推荐", icon: "sparkle" },
  { id: "hot", label: "热榜", icon: "live" },
];
