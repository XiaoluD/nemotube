// web/test/platform.test.mjs —— 锁住 IPC v1.7 多平台（B 站 / 抖音）在 reducer / vidmeta / mock 三层的不变量
// 依赖 test/run.mjs 先用 esbuild 把 src/store/state.ts · src/core/vidmeta.ts · src/core/mock.ts 打到 node_modules/.cache/nt-test/*.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  initialState,
  listModeOf,
  loadStoredAssistant,
  loadStoredLcolLock,
  platformOfVid,
  reducer,
  storeAssistant,
  storeLcolLock,
  vidInPlatform,
} from "../node_modules/.cache/nt-test/store/state.mjs";
import { isExternalVid, lookupVid, rememberFeed, rememberVid } from "../node_modules/.cache/nt-test/core/vidmeta.mjs";
import { resetLocalLib, wlAdd, wlClear, wlHas, wlList, wlRemove } from "../node_modules/.cache/nt-test/core/locallib.mjs";
import { plAdd, plClear, plHas, plList, plRemove, resetPlaylist } from "../node_modules/.cache/nt-test/core/playlist.mjs";
import { BILI_CHIPS, BILI_RIDS, DY_CHIPS, YT_CHIPS } from "../node_modules/.cache/nt-test/core/chips.mjs";
import { mockInvoke } from "../node_modules/.cache/nt-test/core/mock.mjs";

const fv = (vid, extra = {}) => ({
  vid,
  title: `标题 ${vid}`,
  channel: "频道",
  channel_id: "",
  dur: 60,
  live: false,
  views_text: "",
  published_text: "",
  badge: "",
  ...extra,
});

/* ══════════════════════════ reducer ══════════════════════════ */

test("ui.platform：初始 youtube；platform 消息切换来源", () => {
  let s = initialState();
  assert.equal(s.ui.platform, "youtube");
  s = reducer(s, { type: "platform", platform: "bili" });
  assert.equal(s.ui.platform, "bili");
  s = reducer(s, { type: "platform", platform: "douyin" });
  assert.equal(s.ui.platform, "douyin");
});

test("右栏小助手收起态：localStorage 持久化读写 + ui patch（§29：默认折叠，v2 键）", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  try {
    // 未设置 = 默认折叠；旧键 v1 作废（老用户也回到默认折叠）
    store.set("nemotube.assistant.v1", "0");
    assert.equal(loadStoredAssistant(), true);
    storeAssistant(false);
    assert.equal(store.get("nemotube.assistant.v2"), "0");
    assert.equal(loadStoredAssistant(), false);
    storeAssistant(true);
    assert.equal(store.get("nemotube.assistant.v2"), "1");
    assert.equal(loadStoredAssistant(), true);
    // initialState 读持久化值；reducer 的 ui patch 切 asstCollapsed
    store.set("nemotube.assistant.v2", "0");
    let s = initialState();
    assert.equal(s.ui.asstCollapsed, false);
    s = reducer(s, { type: "ui", patch: { asstCollapsed: true } });
    assert.equal(s.ui.asstCollapsed, true);
    // 第二栏锁定开关持久化
    assert.equal(loadStoredLcolLock(), false);
    storeLcolLock(true);
    assert.equal(loadStoredLcolLock(), true);
    storeLcolLock(false);
  } finally {
    delete globalThis.localStorage;
  }
  // 无 localStorage 环境（node / 隐私模式）：读回默认 true（折叠），写不抛错
  assert.equal(loadStoredAssistant(), true);
  storeAssistant(false);
});

test("B 站切片：tab / rid / 换一批 freshIdx / 追加分页", () => {
  let s = initialState();
  assert.equal(s.bili.tab, "feed");
  assert.equal(s.bili.freshIdx, 1);

  s = reducer(s, { type: "bili/start", append: false });
  assert.equal(s.bili.loading, true);
  s = reducer(s, { type: "bili/ok", items: [fv("bili:BV0000000001"), fv("bili:BV0000000002")], append: false, freshIdx: 2 });
  assert.equal(s.bili.items.length, 2);
  assert.equal(s.bili.loaded, true);
  assert.equal(s.bili.loading, false);
  assert.equal(s.bili.freshIdx, 2);

  // 切 tab 清空列表，但保留下一次换一批的 freshIdx
  s = reducer(s, { type: "bili/tab", tab: "ranking", rid: 36 });
  assert.equal(s.bili.tab, "ranking");
  assert.equal(s.bili.rid, 36);
  assert.equal(s.bili.freshIdx, 2);
  assert.equal(s.bili.items.length, 0);

  // popular 分页追加：按 vid 去重合并 cursor → page/hasMore
  s = reducer(s, { type: "bili/tab", tab: "popular" });
  assert.equal(s.bili.rid, 36); // 不传 rid 时保留上次分区
  s = reducer(s, { type: "bili/ok", items: [fv("bili:BV0000000010"), fv("bili:BV0000000011")], append: false, page: 2, hasMore: true });
  s = reducer(s, {
    type: "bili/ok",
    items: [fv("bili:BV0000000011"), fv("bili:BV0000000012")],
    append: true,
    page: 3,
    hasMore: false,
  });
  assert.deepEqual(
    s.bili.items.map((x) => x.vid),
    ["bili:BV0000000010", "bili:BV0000000011", "bili:BV0000000012"],
  );
  assert.equal(s.bili.page, 3);
  assert.equal(s.bili.hasMore, false);

  s = reducer(s, { type: "bili/err", error: { code: "NETWORK" }, append: false });
  assert.equal(s.bili.loaded, true);
  assert.equal(s.bili.error.code, "NETWORK");
});

test("抖音切片：推荐流 refreshIdx 回填 / 热榜 / 错误互不污染", () => {
  let s = initialState();
  assert.equal(s.dy.tab, "feed");
  assert.equal(s.dy.refreshIdx, 1);

  s = reducer(s, { type: "dy/tab", tab: "hot" });
  assert.equal(s.dy.tab, "hot");
  s = reducer(s, { type: "dy/hot/start" });
  assert.equal(s.dy.hotLoading, true);
  s = reducer(s, {
    type: "dy/hot/ok",
    items: [{ rank: 1, word: "热词", hot_value: 0, hot_text: "", label: 0, view_count: 1, sentence_id: "1" }],
  });
  assert.equal(s.dy.hotLoaded, true);
  assert.equal(s.dy.hotLoading, false);
  assert.equal(s.dy.hot.length, 1);

  s = reducer(s, { type: "dy/ok", items: [fv("dy:7300000000000000001")], append: false, refreshIdx: 2 });
  assert.equal(s.dy.refreshIdx, 2);
  assert.equal(s.dy.items.length, 1);

  s = reducer(s, { type: "dy/hot/err", error: { code: "NETWORK" } });
  assert.equal(s.dy.hotError.code, "NETWORK");
  assert.equal(s.dy.hot.length, 1); // 错误不清空已有热榜
});

test("搜索分平台独立：三份切片互不串；迟到的旧关键词建议被丢弃；B 站分页回填", () => {
  let s = initialState();
  assert.deepEqual(Object.keys(s.searches).sort(), ["bili", "douyin", "youtube"]);

  // YouTube 搜索
  s = reducer(s, { type: "search/start", q: "猫", sort: "", upload: "", kind: "", platform: "youtube" });
  s = reducer(s, { type: "search/ok", items: [fv("dQw4w9WgXcQ")], cursor: "next", platform: "youtube" });
  assert.equal(s.searches.youtube.items.length, 1);
  assert.equal(s.searches.youtube.q, "猫");

  // 抖音联想（切到抖音不改 YouTube 切片）
  s = reducer(s, { type: "search/platform", platform: "douyin", q: "猫猫", searched: true });
  assert.equal(s.searches.douyin.q, "猫猫");
  assert.equal(s.searches.douyin.searched, true);
  assert.equal(s.searches.douyin.items.length, 0);
  assert.equal(s.searches.youtube.q, "猫"); // 独立保留
  assert.equal(s.searches.youtube.items.length, 1);

  s = reducer(s, { type: "search/suggest/start", q: "猫猫", platform: "douyin" });
  assert.equal(s.searches.douyin.suggestLoading, true);
  const stale = reducer(s, { type: "search/suggest/ok", q: "狗", items: ["狗视频"], platform: "douyin" });
  assert.equal(stale, s); // 旧关键词响应 → 原 state 引用
  s = reducer(s, { type: "search/suggest/ok", q: "猫猫", items: ["猫猫视频", "猫猫现场"], platform: "douyin" });
  assert.deepEqual(s.searches.douyin.suggest, ["猫猫视频", "猫猫现场"]);
  assert.equal(s.searches.douyin.suggestLoading, false);

  // B 站搜索：page/hasMore 回填 + 追加合并（不带 platform 时落到当前 ui.platform）
  s = reducer(s, { type: "search/start", q: "编程", sort: "click", upload: "", kind: "", platform: "bili" });
  assert.equal(s.searches.bili.q, "编程");
  s = reducer(s, { type: "search/ok", items: [fv("bili:BV0000000020")], cursor: null, page: 1, hasMore: true, platform: "bili" });
  assert.equal(s.searches.bili.page, 1);
  assert.equal(s.searches.bili.hasMore, true);
  s = reducer(s, { type: "search/ok", items: [fv("bili:BV0000000021")], cursor: null, append: true, page: 2, hasMore: false, platform: "bili" });
  assert.equal(s.searches.bili.items.length, 2);
  assert.equal(s.searches.bili.page, 2);
  assert.equal(s.searches.bili.hasMore, false);

  // 切平台不改任何搜索切片，也不改其它平台的关键词
  s = reducer(s, { type: "platform", platform: "douyin" });
  assert.equal(s.searches.bili.items.length, 2);
  assert.equal(s.searches.youtube.q, "猫");

  // 缺省 platform：跟随当前 ui.platform（douyin）
  s = reducer(s, { type: "search/platform", q: "新词", searched: true });
  assert.equal(s.searches.douyin.q, "新词");
  assert.equal(s.searches.bili.q, "编程");
});

test("watch/related：只合并进当前视频的 detail，紧接着的旧 vid 相关推荐被丢弃", () => {
  const detail = (vid) => ({
    vid,
    title: "标题",
    channel: "频道",
    channel_id: "",
    handle: "",
    subs_text: "",
    avatar: "",
    views_text: "",
    published_text: "",
    description: "",
    likes: null,
    likes_text: "",
    duration: 60,
    heights: [],
    captions: [],
    related: [fv("x1")],
    subscribed: false,
    liked: false,
  });
  let s = initialState();
  s = reducer(s, { type: "watch/start", vid: "dy:7300000000000000001" });
  s = reducer(s, { type: "watch/ok", detail: detail("dy:7300000000000000001") });

  const stale = reducer(s, { type: "watch/related", vid: "dy:7300000000000000002", items: [fv("y1")] });
  assert.equal(stale, s);

  s = reducer(s, {
    type: "watch/related",
    vid: "dy:7300000000000000001",
    items: [fv("x1"), fv("x2"), fv("dy:7300000000000000001")],
  });
  assert.deepEqual(
    s.watch.detail.related.map((x) => x.vid),
    ["x1", "x2"], // 去重 + 剔除自身
  );
});

/* ══════════════════════════ vidmeta ══════════════════════════ */

test("vidmeta：只记外部 vid；合并保留旧封面；YouTube 11 位不落库", () => {
  assert.equal(isExternalVid("bili:BV1xx411c7mD"), true);
  assert.equal(isExternalVid("dy:7300000000000000001"), true);
  assert.equal(isExternalVid("dQw4w9WgXcQ"), false);

  rememberVid({ vid: "dQw4w9WgXcQ", title: "不该写入" });
  assert.equal(lookupVid("dQw4w9WgXcQ"), undefined);

  rememberVid({ vid: "bili:BV1testVID01", title: "  B 站标题  ", channel: "UP 主", dur: 321, thumb: "https://i0.hdslb.com/a.jpg" });
  const a = lookupVid("bili:BV1testVID01");
  assert.equal(a.title, "B 站标题");
  assert.equal(a.channel, "UP 主");
  assert.equal(a.dur, 321);
  assert.equal(a.thumb, "https://i0.hdslb.com/a.jpg");

  // 只补标题，不带封面 / 频道 → 旧值保留
  rememberVid({ vid: "bili:BV1testVID01", title: "新标题" });
  const b = lookupVid("bili:BV1testVID01");
  assert.equal(b.title, "新标题");
  assert.equal(b.channel, "UP 主");
  assert.equal(b.thumb, "https://i0.hdslb.com/a.jpg");

  // 标题为空且此前没有记录 → 不写入
  rememberVid({ vid: "dy:7300000000000000099", title: "   " });
  assert.equal(lookupVid("dy:7300000000000000099"), undefined);

  rememberFeed([fv("dy:7300000000000000002", { title: "抖音标题", thumb: "https://p3.douyinpic.com/b.jpg" })]);
  const c = lookupVid("dy:7300000000000000002");
  assert.equal(c.title, "抖音标题");
  assert.equal(c.thumb, "https://p3.douyinpic.com/b.jpg");
});

/* ══════════════════════════ 分平台本机数据（locallib / 历史收藏隔离） ══════════════════════════ */

test("locallib：本机稍后看按平台独立；wlHas 认前缀；YouTube vid 不入库", () => {
  resetLocalLib();
  const b1 = "bili:BV1xx411c7mD";
  const d1 = "dy:7300000000000000001";
  wlAdd("bili", b1, 100);
  wlAdd("douyin", d1, 200);
  assert.deepEqual(wlList("bili").map((e) => e.vid), [b1]);
  assert.deepEqual(wlList("douyin").map((e) => e.vid), [d1]);
  assert.equal(wlHas(b1), true);
  assert.equal(wlHas(d1), true);
  assert.equal(wlHas("dQw4w9WgXcQ"), false);
  // 幂等 + 去重置顶
  wlAdd("bili", b1, 300);
  assert.equal(wlList("bili").length, 1);
  assert.equal(wlList("bili")[0].at, 300);
  // 移除只影响自己平台
  wlRemove(b1);
  assert.equal(wlHas(b1), false);
  assert.equal(wlHas(d1), true);
  resetLocalLib();
  assert.equal(wlList("douyin").length, 0);
});

test("分平台状态：platformOfVid / vidInPlatform 判前缀；watch/ok 外部 vid 的 addedWL 读本机稍后看", () => {
  assert.equal(platformOfVid("dQw4w9WgXcQ"), "youtube");
  assert.equal(platformOfVid("bili:BV1xx411c7mD"), "bili");
  assert.equal(platformOfVid("dy:7300000000000000001"), "douyin");
  assert.equal(vidInPlatform("bili:BV1xx411c7mD", "bili"), true);
  assert.equal(vidInPlatform("bili:BV1xx411c7mD", "youtube"), false);
  assert.equal(vidInPlatform("dy:7300000000000000001", "douyin"), true);
  assert.equal(vidInPlatform("dQw4w9WgXcQ", "youtube"), true);
  assert.equal(vidInPlatform("dQw4w9WgXcQ", "bili"), false);
  let s = initialState();
  s = reducer(s, { type: "watch/start", vid: "bili:BV1xx411c7mD" });
  s = reducer(s, { type: "watch/ok", detail: { vid: "bili:BV1xx411c7mD", source: "bili", title: "t", channel: "c", channel_id: "", handle: "", subs_text: "", avatar: "", views_text: "", published_text: "", description: "", likes: null, likes_text: "", duration: 60, heights: [], captions: [], related: [], subscribed: false, liked: false } });
  assert.equal(s.watch.addedWL, false);
  resetLocalLib();
  wlAdd("bili", "bili:BV1xx411c7mD", 1);
  // 换到另一平台 vid → 不串
  s = reducer(s, { type: "watch/start", vid: "dy:7300000000000000001" });
  assert.equal(s.watch.addedWL, false);
  // 回到 B 站 vid → 读本机稍后看（已加入）
  s = reducer(s, { type: "watch/start", vid: "bili:BV1xx411c7mD" });
  assert.equal(s.watch.addedWL, true);
  resetLocalLib();
});

/* ══════════════════════════ mock（浏览器预览后端） ══════════════════════════ */

const call = async (cmd, args = {}) => {
  const r = await mockInvoke(cmd, args);
  return r;
};

test("mock · B 站：推荐流 / 热门分页 / 排行 / 搜索 / 建议", async () => {
  const feed = await call("yt_bili_feed", { fresh_idx: 1 });
  assert.equal(feed.ok, true);
  assert.equal(feed.value.items.length, 20);
  assert.equal(feed.value.next_fresh_idx, 2);
  assert.match(feed.value.items[0].vid, /^bili:BV[0-9A-Za-z]{10}$/);
  assert.equal(feed.value.items[0].thumb, "");

  const pop1 = await call("yt_bili_popular", { page: 1 });
  assert.equal(pop1.value.page, 1);
  assert.equal(pop1.value.has_more, true);
  const pop5 = await call("yt_bili_popular", { page: 5 });
  assert.equal(pop5.value.has_more, false);
  assert.notEqual(pop1.value.items[0].vid, pop5.value.items[0].vid);

  const rank = await call("yt_bili_ranking", { rid: 36 });
  assert.equal(rank.value.items.length, 30);
  const rank0 = await call("yt_bili_ranking", { rid: 0 });
  assert.notEqual(rank.value.items[0].vid, rank0.value.items[0].vid);

  const s1 = await call("yt_bili_search", { keyword: "编程", page: 1 });
  assert.equal(s1.value.page, 1);
  assert.equal(s1.value.has_more, true);
  assert.ok(s1.value.items[0].title.startsWith("编程"));
  const s3 = await call("yt_bili_search", { keyword: "编程", page: 3 });
  assert.equal(s3.value.has_more, false);
  const sEmpty = await call("yt_bili_search", { keyword: "   " });
  assert.deepEqual(sEmpty.value, { items: [], has_more: false, page: 1 });

  const sug = await call("yt_bili_suggest", { keyword: "猫" });
  assert.ok(sug.value.items.length >= 4);
  assert.ok(sug.value.items.every((x) => x.includes("猫")));
});

test("mock · 抖音：推荐流 / 热榜 / 相关推荐 / 建议 / 参数校验", async () => {
  const feed = await call("yt_dy_feed", { refresh_index: 1 });
  assert.equal(feed.value.items.length, 10);
  assert.equal(feed.value.next_refresh_index, 2);
  assert.match(feed.value.items[0].vid, /^dy:\d{19}$/);

  const hot = await call("yt_dy_hot");
  assert.equal(hot.value.items.length, 20);
  assert.equal(hot.value.items[0].rank, 1);
  assert.equal(hot.value.items[0].hot_value, 0);
  assert.ok(hot.value.items.some((x) => x.label === 4));

  const vid = feed.value.items[0].vid;
  const rel = await call("yt_dy_related", { aweme_id: vid });
  assert.equal(rel.ok, true);
  assert.ok(rel.value.items.length >= 9);
  assert.ok(rel.value.items.every((x) => x.vid !== vid));
  // 不带前缀也接受
  const relRaw = await call("yt_dy_related", { aweme_id: vid.slice(3) });
  assert.equal(relRaw.ok, true);
  const bad = await call("yt_dy_related", { aweme_id: "abc" });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "URL_INVALID");

  const sug = await call("yt_dy_suggest", { keyword: "热干面" });
  assert.ok(sug.value.items.length >= 4);
  assert.ok(sug.value.items.every((x) => x.includes("热干面")));
});

test("mock · yt_resolve_link：BV / b23 / 抖音短链 / av 号 / 失败", async () => {
  const bv = await call("yt_resolve_link", { text: "看这个 https://www.bilibili.com/video/BV1xx411c7mD?p=1" });
  assert.equal(bv.ok, true);
  assert.equal(bv.value.kind, "video");
  assert.equal(bv.value.id, "bili:BV1xx411c7mD");

  const short = await call("yt_resolve_link", { text: "https://b23.tv/abcd123" });
  assert.match(short.value.id, /^bili:BV[0-9A-Za-z]{10}$/);

  const av = await call("yt_resolve_link", { text: "旧链接 av170001 还能放吗" });
  assert.match(av.value.id, /^bili:BV/);

  const dy = await call("yt_resolve_link", { text: "复制打开抖音，看看【阿哲的作品】 https://v.douyin.com/iRNBho6u/" });
  assert.match(dy.value.id, /^dy:\d{19}$/);

  const none = await call("yt_resolve_link", { text: "这只是一段普通文字" });
  assert.equal(none.ok, false);
  assert.equal(none.error.code, "URL_INVALID");
});

test("mock · 观看详情 / 首页 / 搜索页 / 频道 / 订阅 / 字幕 / 播放设置", async () => {
  const bili = await call("yt_watch_detail", { vid: "bili:BV1xx411c7mD" });
  assert.equal(bili.ok, true);
  assert.equal(bili.value.source, "bili");
  assert.equal(bili.value.web_url, "https://www.bilibili.com/video/BV1xx411c7mD");
  assert.ok(Array.isArray(bili.value.tags) && bili.value.tags.length > 0);
  assert.deepEqual(bili.value.heights, [360, 480, 720, 1080]);
  assert.equal(bili.value.related.length, 10);
  assert.ok(bili.value.related.every((x) => x.vid.startsWith("bili:BV") && x.vid !== "bili:BV1xx411c7mD"));

  const dy = await call("yt_watch_detail", { vid: "dy:7300000000000000001" });
  assert.equal(dy.value.source, "douyin");
  assert.deepEqual(dy.value.heights, []);
  assert.match(dy.value.stats_text, /评论 · .* 收藏 · .* 分享/);
  assert.equal(dy.value.related.length, 10);
  assert.ok(dy.value.related.every((x) => x.vid.startsWith("dy:")));

  const yt = await call("yt_watch_detail", { vid: "dQw4w9WgXcQ" });
  assert.equal(yt.value.source, "youtube");
  assert.equal(yt.value.vid, "dQw4w9WgXcQ");
  assert.ok(yt.value.captions.length > 0);

  const bad = await call("yt_watch_detail", { vid: "not-a-vid" });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "URL_INVALID");

  const home = await call("yt_home_feed", {});
  assert.equal(home.value.items.length, 12);
  assert.equal(home.value.cursor, "h2");
  assert.equal(home.value.source, "topic");
  const home2 = await call("yt_home_feed", { cursor: "h2" });
  assert.equal(home2.value.cursor, "");
  assert.notEqual(home2.value.items[0].vid, home.value.items[0].vid);

  const srch = await call("yt_search_page", { q: "傅里叶" });
  assert.equal(srch.value.items.length, 12);
  assert.equal(srch.value.cursor, "s2");
  assert.ok(srch.value.items[0].title.includes("傅里叶"));
  const srch2 = await call("yt_search_page", { q: "傅里叶", cursor: "s2" });
  assert.equal(srch2.value.cursor, null);

  const chan = await call("yt_channel_page", { cid: "UCtest123" });
  assert.equal(chan.value.id, "UCtest123");
  assert.equal(chan.value.items.length, 12);
  assert.equal(chan.value.cursor, "c2");

  const subs = await call("yt_subs_feed", {});
  assert.ok(subs.value.channels.length > 0);
  assert.equal(subs.value.items.length, 12);
  const subs2 = await call("yt_subs_feed", { cursor: "u2" });
  assert.equal(subs2.value.channels.length, 0);

  // 字幕：YouTube 有 cues；外部 vid 回空（对齐后端）
  const capYt = await call("yt_captions", { vid: "dQw4w9WgXcQ" });
  assert.ok(capYt.value.cues.length > 0);
  const capBili = await call("yt_captions", { vid: "bili:BV1xx411c7mD" });
  assert.deepEqual(capBili.value.cues, []);
  assert.equal(capBili.value.lang, "");

  const sp = await call("yt_set_speed", { speed: 9 });
  assert.equal(sp.value.speed, 4);
  const sp2 = await call("yt_set_speed", { speed: 1.5 });
  assert.equal(sp2.value.speed, 1.5);

  const qBad = await call("yt_set_quality", { height: 999 });
  assert.equal(qBad.ok, false);
  const qOk = await call("yt_set_quality", { height: 720 });
  assert.deepEqual(qOk.value, { applied: true, height: 720 });
});

test("mock · 评论：B 站 3 条 limited / 抖音无 limited / 外部回复空", async () => {
  const bili = await call("yt_comments_list", { vid: "bili:BV1xx411c7mD" });
  assert.equal(bili.ok, true);
  assert.equal(bili.value.items.length, 3);
  assert.equal(bili.value.cursor, null);
  assert.equal(bili.value.limited, true);
  assert.ok(bili.value.total.endsWith("条评论"));

  const dy = await call("yt_comments_list", { vid: "dy:7300000000000000001" });
  assert.equal(dy.ok, true);
  assert.ok(dy.value.items.length > 0);
  assert.equal(dy.value.limited, undefined);

  const repB = await call("yt_comments_replies", { vid: "bili:BV1xx411c7mD", cid: "c1" });
  assert.deepEqual(repB.value, { items: [], cursor: null });
  const repD = await call("yt_comments_replies", { vid: "dy:7300000000000000001", cid: "c1" });
  assert.deepEqual(repD.value, { items: [], cursor: null });

  const yt = await call("yt_comments_list", { vid: "dQw4w9WgXcQ" });
  assert.equal(yt.value.items.length, 12);
  assert.equal(yt.value.cursor, "p2");
});

test("mock · 媒体库 / 订阅管理 / 屏蔽清单（v1.6 域 J）", async () => {
  // 未登录 → AUTH_REQUIRED
  const libOut = await call("yt_library_feed", { kind: "watch_later" });
  assert.equal(libOut.ok, false);
  assert.equal(libOut.error.code, "AUTH_REQUIRED");

  // 走真实登录流程拿登录态
  const start = await call("yt_auth_login_start");
  const code = start.value.user_code;
  // device_code 在 mock 里是内部值，用 user_code 也能轮询（见 yt_auth_login_poll 的匹配）
  await call("yt_auth_login_poll", { device_code: code });
  const done = await call("yt_auth_login_poll", { device_code: code });
  assert.equal(done.value.state, "success");

  const lib1 = await call("yt_library_feed", { kind: "watch_later" });
  assert.equal(lib1.ok, true);
  assert.equal(lib1.value.items.length, 8);
  assert.equal(lib1.value.cursor, "l2");
  const lib2 = await call("yt_library_feed", { kind: "liked", cursor: "l2" });
  assert.equal(lib2.value.cursor, "");

  const badKind = await call("yt_library_feed", { kind: "nope" });
  assert.equal(badKind.ok, false);

  const rm = await call("yt_account_remove_watch_later", { vid: "dQw4w9WgXcQ" });
  assert.deepEqual(rm.value, { removed: true });

  const sub = await call("yt_set_subscribed", { cid: "UCtest123", subscribed: true });
  assert.deepEqual(sub.value, { subscribed: true });
  const chan = await call("yt_channel_page", { cid: "UCtest123" });
  assert.equal(chan.value.subscribed, true);

  const hv = await call("yt_hide_video", { vid: "dQw4w9WgXcQ", hide: true });
  assert.deepEqual(hv.value.videos, ["dQw4w9WgXcQ"]);
  const hv2 = await call("yt_hide_video", { vid: "dQw4w9WgXcQ", hide: false });
  assert.deepEqual(hv2.value.videos, []);

  const hc = await call("yt_hide_channel", { cid: "UCabc", name: "某频道", hide: true });
  assert.deepEqual(hc.value.channels, [{ id: "UCabc", name: "某频道" }]);
  const hc2 = await call("yt_hide_channel", { cid: "UCabc", name: "某频道", hide: false });
  assert.deepEqual(hc2.value.channels, []);
  const hcBad = await call("yt_hide_channel", { hide: true });
  assert.equal(hcBad.ok, false);

  await call("yt_auth_logout");
});

test("mock · yt_history_clear 按平台 scope 清历史（只清指定平台，缺省清全部）", async () => {
  const b = "bili:BV1xx411c7mD";
  const d = "dy:7300000000000000001";
  await call("yt_history_add", { vid: b, watched_s: 5, dur: 60 });
  await call("yt_history_add", { vid: d, watched_s: 5, dur: 60 });
  await call("yt_history_add", { vid: "dQw4w9WgXcQ", watched_s: 5, dur: 60 });

  const cleared = await call("yt_history_clear", { scope: "bili" });
  assert.equal(cleared.ok, true);
  let vids = (await call("yt_history_list", { limit: 100 })).value.items.map((x) => x.vid);
  assert.ok(!vids.includes(b));
  assert.ok(vids.includes(d));
  assert.ok(vids.includes("dQw4w9WgXcQ"));

  await call("yt_history_clear", { scope: "douyin" });
  vids = (await call("yt_history_list", { limit: 100 })).value.items.map((x) => x.vid);
  assert.ok(!vids.includes(d));
  assert.ok(vids.includes("dQw4w9WgXcQ"));

  await call("yt_history_clear", {});
  assert.equal((await call("yt_history_list", { limit: 100 })).value.total, 0);
});

/* ══════════════════════════ 平台账号（v1.8 · P4：B站 / 抖音 登录 + 云列表） ══════════════════════════ */

test("reducer · plat/auth：三平台登录态独立；登出清掉该平台云列表、不碰另一平台", () => {
  let s = initialState();
  assert.equal(s.platAuth.bili.logged_in, false);
  assert.equal(s.platAuth.dy.logged_in, false);
  s = reducer(s, { type: "plat/auth", platform: "bili", status: { logged_in: true, account: { id: "42", name: "UP", face: "" } } });
  s = reducer(s, { type: "plat/auth", platform: "dy", status: { logged_in: true, account: { id: "MS4w", name: "抖", face: "", handle: "dy" } } });
  assert.equal(s.platAuth.bili.logged_in, true);
  assert.equal(s.platAuth.bili.account.name, "UP");
  assert.equal(s.platAuth.dy.account.handle, "dy");

  // B 站云列表加载 → 抖音登出不应清它；B 站登出才清
  s = reducer(s, { type: "plist/start", key: "bili_followings", append: false });
  s = reducer(s, { type: "plist/ok", append: false, channels: [{ id: "1", name: "A", sign: "" }], page: 1, hasMore: true });
  assert.equal(s.plist.key, "bili_followings");
  assert.equal(s.plist.channels.length, 1);
  s = reducer(s, { type: "plat/auth", platform: "dy", status: { logged_in: false, account: null } });
  assert.equal(s.plist.key, "bili_followings");
  s = reducer(s, { type: "plat/auth", platform: "bili", status: { logged_in: false, account: null } });
  assert.equal(s.plist.key, "");
  assert.equal(s.plist.channels.length, 0);
});

test("reducer · plist：start 清旧列表 / append 合并去重；folderName 与 midName 随列表携带；err 收 loading", () => {
  let s = initialState();
  s = reducer(s, { type: "plist/start", key: "bili_fav_videos", append: false, folderId: "9", folderName: "学习资料" });
  assert.equal(s.plist.folderName, "学习资料");
  assert.equal(s.plist.folderId, "9");
  assert.equal(s.plist.loading, true);
  s = reducer(s, { type: "plist/ok", append: false, items: [fv("bili:BV1aaaaaaaaa", { progress: 30 })], page: 1, hasMore: true });
  assert.equal(s.plist.loaded, true);
  assert.equal(s.plist.items.length, 1);

  // 追加：同 key 才合并；去重靠 mergeFeed（同 vid 不重复）
  s = reducer(s, { type: "plist/start", key: "bili_fav_videos", append: true });
  assert.equal(s.plist.folderName, "学习资料"); // append 保留当前收藏夹上下文
  assert.equal(s.plist.loadingMore, true);
  s = reducer(s, { type: "plist/ok", append: true, items: [fv("bili:BV1aaaaaaaaa"), fv("bili:BV1bbbbbbbbb")], page: 2, hasMore: false });
  assert.deepEqual(s.plist.items.map((x) => x.vid), ["bili:BV1aaaaaaaaa", "bili:BV1bbbbbbbbb"]);
  assert.equal(s.plist.hasMore, false);

  // 切另一个 key（非 append）→ 清掉旧条目 / 旧上下文
  s = reducer(s, { type: "plist/start", key: "bili_history", append: false });
  assert.equal(s.plist.folderName, "");
  assert.equal(s.plist.key, "bili_history");
  s = reducer(s, { type: "plist/ok", append: false, items: [], max: 10, viewAt: 20, hasMore: true });
  assert.equal(s.plist.max, 10);
  assert.equal(s.plist.viewAt, 20);
  s = reducer(s, { type: "plist/err", error: { code: "NETWORK" }, append: false });
  assert.equal(s.plist.loading, false);
  assert.equal(s.plist.error.code, "NETWORK");
});

test("reducer · plist 关注列表翻页：channels 按 id 追加去重（第二页不能顶掉第一页）+ total 保留", () => {
  let s = initialState();
  s = reducer(s, { type: "plist/start", key: "dy_following", append: false });
  s = reducer(s, {
    type: "plist/ok",
    append: false,
    channels: [{ id: "u1", name: "甲", sign: "" }, { id: "u2", name: "乙", sign: "" }],
    cursor: 20,
    total: 882,
    hasMore: true,
  });
  assert.equal(s.plist.channels.length, 2);
  assert.equal(s.plist.total, 882);
  // 第二页（含一个与第一页重复的 id）→ 合并去重，不是替换
  s = reducer(s, { type: "plist/start", key: "dy_following", append: true });
  s = reducer(s, {
    type: "plist/ok",
    append: true,
    channels: [{ id: "u2", name: "乙", sign: "" }, { id: "u3", name: "丙", sign: "" }],
    cursor: 40,
    total: 882,
    hasMore: false,
  });
  assert.deepEqual(s.plist.channels.map((c) => c.id), ["u1", "u2", "u3"]);
  assert.equal(s.plist.total, 882);
  assert.equal(s.plist.cursor, 40);
  assert.equal(s.plist.hasMore, false);
  // 刷新（非 append）→ 清空重建
  s = reducer(s, { type: "plist/start", key: "bili_followings", append: false });
  s = reducer(s, { type: "plist/ok", append: false, channels: [{ id: "m1", name: "UP", sign: "" }], page: 1, total: 514, hasMore: true });
  assert.deepEqual(s.plist.channels.map((c) => c.id), ["m1"]);
  assert.equal(s.plist.total, 514);
});

test("mock · B 站账号：扫码三步（waiting → scanned → confirmed）→ 云列表 → 登出回 AUTH_REQUIRED", async () => {
  await call("yt_bili_logout");
  assert.equal((await call("yt_bili_auth_status")).value.logged_in, false);
  assert.equal((await call("yt_bili_followings")).ok, false);

  const qr = await call("yt_bili_qr_generate");
  assert.equal(qr.ok, true);
  const { qrcode_key: key, size, cells } = qr.value;
  assert.ok(key.length > 0);
  assert.equal(cells.length, size);
  assert.ok(cells.every((row) => row.length === size && /^[01]+$/.test(row)));

  const p1 = await call("yt_bili_qr_poll", { qrcode_key: key });
  assert.equal(p1.value.state, "waiting");
  const p2 = await call("yt_bili_qr_poll", { qrcode_key: key });
  assert.equal(p2.value.state, "scanned");
  const p3 = await call("yt_bili_qr_poll", { qrcode_key: key });
  assert.equal(p3.value.state, "confirmed");
  assert.ok(p3.value.account.name.length > 0);
  assert.equal((await call("yt_bili_auth_status")).value.logged_in, true);
  // 已消费的 key 再轮询 → 失败
  assert.equal((await call("yt_bili_qr_poll", { qrcode_key: key })).ok, false);

  // 登录后云列表
  const fw = await call("yt_bili_followings", { pn: 1 });
  assert.equal(fw.ok, true);
  // v1.9：每页 20 条、共 45 条（第 3 页 5 条）
  assert.equal(fw.value.items.length, 20);
  assert.equal(fw.value.total, 45);
  assert.equal(fw.value.has_more, true);
  const fw2 = await call("yt_bili_followings", { pn: 2 });
  assert.equal(fw2.value.items.length, 20);
  assert.equal(fw2.value.has_more, true);
  assert.notEqual(fw2.value.items[0].id, fw.value.items[0].id);
  const fw3 = await call("yt_bili_followings", { pn: 3 });
  assert.equal(fw3.value.items.length, 5);
  assert.equal(fw3.value.has_more, false);
  const folders = await call("yt_bili_fav_folders");
  assert.ok(folders.value.items.length >= 3);
  const fid = Number(folders.value.items[0].id);
  const fv1 = await call("yt_bili_fav_videos", { media_id: fid, page: 1 });
  assert.equal(fv1.value.items.length, 20);
  assert.equal(fv1.value.has_more, true);
  assert.ok(fv1.value.items[0].vid.startsWith("bili:BV"));
  const fv2 = await call("yt_bili_fav_videos", { media_id: fid, page: 2 });
  assert.equal(fv2.value.has_more, false);
  assert.equal((await call("yt_bili_fav_videos", { media_id: 0 })).ok, false);

  const wl = await call("yt_bili_watch_later");
  assert.ok(wl.value.items.length > 0);
  assert.ok(wl.value.items.some((x) => typeof x.progress === "number"));

  const h1 = await call("yt_bili_history");
  assert.equal(h1.value.items.length, 20);
  assert.equal(h1.value.has_more, true);
  assert.ok(h1.value.cursor.max > 0 && h1.value.cursor.view_at > 0);
  assert.ok(typeof h1.value.items[0].watched_at === "number");
  const h2 = await call("yt_bili_history", { max: h1.value.cursor.max, view_at: h1.value.cursor.view_at });
  assert.equal(h2.value.has_more, false);

  const sp = await call("yt_bili_user_videos", { mid: Number(fw.value.items[0].id), page: 1 });
  assert.equal(sp.ok, true);
  assert.ok(sp.value.items.length > 0);
  assert.equal((await call("yt_bili_user_videos", { mid: 0 })).ok, false);

  // Cookie 登录：缺 SESSDATA/bili_jct 拒绝；齐全成功
  const bad = await call("yt_bili_cookie_login", { cookie: "SESSDATA=abc" });
  assert.equal(bad.ok, false);
  const good = await call("yt_bili_cookie_login", { cookie: "SESSDATA=abc; bili_jct=xyz; DedeUserID=1" });
  assert.equal(good.ok, true);
  assert.equal(good.value.logged_in, true);

  // 登出 → 状态清空、列表回 AUTH_REQUIRED
  const out = await call("yt_bili_logout");
  assert.equal(out.value.logged_in, false);
  assert.equal((await call("yt_bili_watch_later")).error.code, "AUTH_REQUIRED");
});

test("mock · 抖音账号：内置登录窗轮询 → confirmed → 云列表 → Cookie 登录 → 登出", async () => {
  await call("yt_dy_logout");
  assert.equal((await call("yt_dy_auth_status")).value.logged_in, false);
  assert.equal((await call("yt_dy_following")).ok, false);
  // 无窗 → closed
  assert.equal((await call("yt_dy_login_poll")).value.state, "closed");

  const st = await call("yt_dy_web_login_start");
  assert.deepEqual(st.value, { opened: true });
  assert.equal((await call("yt_dy_login_poll")).value.state, "waiting");
  assert.equal((await call("yt_dy_login_poll")).value.state, "waiting");
  const done = await call("yt_dy_login_poll");
  assert.equal(done.value.state, "confirmed");
  assert.ok(done.value.account.handle.length > 0);
  assert.equal((await call("yt_dy_login_poll")).value.state, "closed");

  assert.equal((await call("yt_dy_auth_status")).value.logged_in, true);
  const fol = await call("yt_dy_following", { offset: 0 });
  assert.equal(fol.ok, true);
  assert.equal(fol.value.items.length, 8);
  assert.equal(fol.value.total, 12);
  assert.equal(fol.value.has_more, true);
  assert.equal(fol.value.offset, 8);
  const fol2 = await call("yt_dy_following", { offset: fol.value.offset });
  assert.equal(fol2.value.items.length, 4);
  assert.equal(fol2.value.has_more, false);
  assert.notEqual(fol2.value.items[0].id, fol.value.items[0].id);

  const col1 = await call("yt_dy_collections", { cursor: 0 });
  assert.equal(col1.value.items.length, 10);
  assert.equal(col1.value.has_more, true);
  assert.ok(col1.value.items[0].vid.startsWith("dy:"));
  const col2 = await call("yt_dy_collections", { cursor: col1.value.cursor });
  assert.equal(col2.value.has_more, false);

  const wl = await call("yt_dy_watchlater", { offset: 0 });
  assert.ok(wl.value.items.length > 0);
  const hi1 = await call("yt_dy_history", { cursor: 0 });
  assert.equal(hi1.value.has_more, true);
  assert.ok(typeof hi1.value.items[0].progress === "number");
  const hi2 = await call("yt_dy_history", { cursor: hi1.value.cursor });
  assert.equal(hi2.value.has_more, false);

  // Cookie 登录
  const bad = await call("yt_dy_cookie_login", { cookie: "ttwid=abc" });
  assert.equal(bad.ok, false);
  const good = await call("yt_dy_cookie_login", { cookie: "sessionid=xyz; ttwid=abc" });
  assert.equal(good.ok, true);
  assert.equal(good.value.logged_in, true);

  await call("yt_dy_logout");
  assert.equal((await call("yt_dy_collections")).error.code, "AUTH_REQUIRED");
});


/* ══════════════════════════ §29（IPC v1.9 · 13 项需求） ══════════════════════════ */

test("listModeOf：页面 / 视图 → 第二栏清单模式（首页继续观看 / 喜欢·下载·清单也算继续观看）", () => {
  assert.equal(listModeOf("home", "inbox"), "continue");
  assert.equal(listModeOf("search", "history"), "continue");
  assert.equal(listModeOf("likes", "inbox"), "continue");
  assert.equal(listModeOf("downloads", "inbox"), "continue");
  assert.equal(listModeOf("playlist", "inbox"), "continue");
  assert.equal(listModeOf("ytchannel", "inbox"), "channel");
  assert.equal(listModeOf("list", "inbox"), "subs");
  assert.equal(listModeOf("list", "channel"), "subs");
  assert.equal(listModeOf("list", "playlist"), "subs");
  assert.equal(listModeOf("list", "history"), "history");
  assert.equal(listModeOf("list", "favorites"), "favorites");
  assert.equal(listModeOf("list", "watchlater"), "watchlater");
});

test("本机稍后看「全部清理」：按平台清（wlClear）且互不影响", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    resetLocalLib();
    wlAdd("bili", "bili:BV1111111111", 100);
    wlAdd("bili", "bili:BV2222222222", 200);
    wlAdd("douyin", "dy:7000000000000000001", 300);
    assert.equal(wlList("bili").length, 2);
    assert.equal(wlClear("bili"), 2);
    assert.equal(wlList("bili").length, 0);
    assert.equal(wlList("douyin").length, 1);
    assert.equal(wlClear("bili"), 0);
    assert.equal(wlClear("douyin"), 1);
    assert.equal(wlList("douyin").length, 0);
  } finally {
    delete globalThis.localStorage;
  }
});

test("全局播放清单（core/playlist）：加入去重 / 移除 / 清空 / 本机持久化", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    resetPlaylist();
    assert.deepEqual(plList(), []);
    plAdd({ vid: "aaa", title: "A", channel: "c1", dur: 60, thumb: "" });
    plAdd({ vid: "bbb", title: "B", channel: "c2", dur: 120, thumb: "" });
    assert.equal(plList().length, 2);
    assert.equal(plHas("aaa"), true);
    // 同 vid 再点：不重复，只更新标题等元数据
    plAdd({ vid: "aaa", title: "A2", channel: "c1", dur: 61, thumb: "" });
    assert.equal(plList().length, 2);
    assert.equal(plList().find((e) => e.vid === "aaa").title, "A2");
    // 本机持久化（重新读仍存在）
    assert.ok(store.get("nemotube.playlist.v1").includes("aaa"));
    assert.equal(plRemove("aaa").length, 1);
    assert.equal(plHas("aaa"), false);
    plAdd({ vid: "ccc", title: "C", channel: "", dur: 0, thumb: "" });
    plClear();
    assert.deepEqual(plList(), []);
  } finally {
    delete globalThis.localStorage;
  }
});

test("reducer（v1.9）：抖音喜欢分页合并去重 / 下载快照 / 播放清单 / 队列 / YouTube 头像缓存", () => {
  let s = initialState();
  assert.equal(s.ui.lcolLocked, false);
  assert.equal(s.ui.lcolPin, null);
  assert.equal(s.ui.localList, false);
  assert.equal(s.ui.wlFilter, "all");
  assert.equal(s.ui.ytChip, "all");
  assert.equal(s.ui.page, "home");
  assert.equal(s.playlist.length, 0);
  assert.equal(s.plQueue, null);

  // 抖音喜欢：append 合并并按 vid 去重（新在前）
  s = reducer(s, { type: "dylikes/ok", items: [fv("dy:1"), fv("dy:2")], cursor: 10, hasMore: true, append: false });
  assert.equal(s.dyLikes.items.length, 2);
  assert.equal(s.dyLikes.cursor, 10);
  s = reducer(s, { type: "dylikes/ok", items: [fv("dy:2"), fv("dy:3")], cursor: 20, hasMore: false, append: true });
  assert.deepEqual(s.dyLikes.items.map((x) => x.vid), ["dy:1", "dy:2", "dy:3"]);
  assert.equal(s.dyLikes.hasMore, false);

  // 下载快照
  s = reducer(s, {
    type: "downloads/ok",
    dir: "/tmp/dl",
    items: [
      { id: "t1", vid: "bili:BV1", platform: "bili", title: "T", status: "running", percent: 42, speed: "1.2MiB/s", file: "", error: null },
    ],
  });
  assert.equal(s.downloads.dir, "/tmp/dl");
  assert.equal(s.downloads.items[0].percent, 42);
  assert.equal(s.downloads.loaded, true);

  // 播放清单 / 队列
  s = reducer(s, { type: "pl", items: [{ vid: "x", title: "X", channel: "", dur: 1, thumb: "", at: 1 }] });
  assert.equal(s.playlist.length, 1);
  s = reducer(s, { type: "plq", queue: { vids: ["x"], idx: 0 } });
  assert.equal(s.plQueue.idx, 0);
  s = reducer(s, { type: "plq", queue: null });
  assert.equal(s.plQueue, null);

  // YouTube 头像缓存（增量合并）
  s = reducer(s, { type: "ytfaces", faces: { UC1: "https://a/1.jpg" } });
  s = reducer(s, { type: "ytfaces", faces: { UC2: "https://a/2.jpg" } });
  assert.deepEqual(s.ytFaces, { UC1: "https://a/1.jpg", UC2: "https://a/2.jpg" });

  // 页面枚举：likes / downloads / playlist 都是合法 page
  s = reducer(s, { type: "page", page: "likes", back: null });
  assert.equal(s.ui.page, "likes");
  s = reducer(s, { type: "page", page: "downloads", back: null });
  assert.equal(s.ui.page, "downloads");
  s = reducer(s, { type: "page", page: "playlist", back: null });
  assert.equal(s.ui.page, "playlist");
});

test("chips 定义（需求 5）：三平台栏目行与 B 站分区表", () => {
  // YouTube 11 个栏目（全部 / 播客 / 游戏 / 音乐 / 合辑 / 直播 / 旅游 / 足球 / 最近上传 / 已观看 / 发现新视频）
  assert.equal(YT_CHIPS.length, 11);
  assert.equal(YT_CHIPS[0].id, "all");
  for (const id of ["podcast", "gaming", "music", "mix", "live", "travel", "football", "recent", "watched", "discover"]) {
    assert.ok(YT_CHIPS.some((c) => c.id === id), `缺少 YouTube 栏目 ${id}`);
  }
  const live = YT_CHIPS.find((c) => c.id === "live");
  assert.equal(live.kind, "live");
  assert.ok(live.query && live.query.length > 0);
  // B 站 3 个栏目 + 10 个分区
  assert.deepEqual(BILI_CHIPS.map((c) => c.id), ["feed", "popular", "ranking"]);
  assert.equal(BILI_RIDS.length, 10);
  assert.equal(BILI_RIDS[0].v, 0);
  // 抖音 2 个栏目
  assert.deepEqual(DY_CHIPS.map((c) => c.id), ["feed", "hot"]);
});

test("mock（v1.9）：抖音喜欢分页 / 下载任务 / 平台稍后看全部清理 / 新命令形状", async () => {
  await call("yt_dy_logout");
  // 未登录 → 喜欢需要 AUTH_REQUIRED
  const noAuth = await call("yt_dy_likes", {});
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.error.code, "AUTH_REQUIRED");

  // 登录
  await call("yt_dy_web_login_start");
  await call("yt_dy_login_poll");
  await call("yt_dy_login_poll");
  await call("yt_dy_login_poll");
  assert.equal((await call("yt_dy_auth_status")).value.logged_in, true);

  // 喜欢：每页 10 条，两页
  const l1 = await call("yt_dy_likes", {});
  assert.equal(l1.ok, true);
  assert.equal(l1.value.items.length, 10);
  assert.equal(l1.value.has_more, true);
  assert.ok(l1.value.items[0].vid.startsWith("dy:"));
  const l2 = await call("yt_dy_likes", { max_cursor: l1.value.cursor });
  assert.equal(l2.value.items.length, 10);
  assert.equal(l2.value.has_more, false);

  // 抖音频道视频（需求 2）：换 sec_uid 拉投稿
  const uv = await call("yt_dy_user_videos", { sec_uid: "MS4wLjABAAAAmock0", max_cursor: 0 });
  assert.equal(uv.ok, true);
  assert.ok(uv.value.items.length > 0);
  assert.equal(uv.value.sec_uid, "MS4wLjABAAAAmock0");
  assert.equal((await call("yt_dy_user_videos", { sec_uid: "" })).ok, false);

  // 稍后看全部清理：需各自登录；bili / douyin 各自 ok，非法平台拒绝
  const c0 = await call("yt_plat_watchlater_clear", { platform: "bili" });
  assert.equal(c0.ok, false);
  assert.equal(c0.error.code, "AUTH_REQUIRED");
  assert.equal((await call("yt_bili_cookie_login", { cookie: "SESSDATA=abc; bili_jct=xyz; DedeUserID=1" })).ok, true);
  const c1 = await call("yt_plat_watchlater_clear", { platform: "bili" });
  assert.equal(c1.ok, true);
  assert.equal(c1.value.cleared, true);
  const c2 = await call("yt_plat_watchlater_clear", { platform: "douyin" });
  assert.equal(c2.ok, true);
  assert.equal(typeof c2.value.cleared, "number");
  assert.equal((await call("yt_plat_watchlater_clear", { platform: "youtube" })).ok, false);

  // 下载：start → 列表含该任务（status running；id / dir 有值）
  const ds = await call("yt_download_start", { vid: "bili:BV1xx411c7mD", platform: "bili" });
  assert.equal(ds.ok, true);
  assert.equal(ds.value.status, "running");
  assert.ok(ds.value.id.length > 0);
  assert.ok(ds.value.dir.length > 0);
  const dl = await call("yt_download_list", {});
  assert.equal(dl.ok, true);
  assert.equal(dl.value.dir, ds.value.dir);
  assert.ok(dl.value.items.some((x) => x.vid === "bili:BV1xx411c7mD"));
  assert.equal((await call("yt_download_start", { vid: "" })).ok, false);
});
