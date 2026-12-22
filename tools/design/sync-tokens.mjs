#!/usr/bin/env node
/* tools/design/sync-tokens.mjs — 小丑鱼 theme.css token 区 → web/src/styles/tokens.css
 *
 * 单一事实源（SSOT）= 小丑鱼 `web-next/src/theme/theme.css` 的 token 区（`@theme` + 两个 `:root`
 * + `html[data-theme='dark']` + graphite/paper/celadon/indigo 8 块，共 11 块 → 10 组）。
 * 本仓库的 `tokens.css` 是**生成物**，勿手改；改色板请改上游再跑本脚本（见 docs/reviews/align-architect.md §3）。
 *
 * 规则（按选择器白名单取块，不靠行号）：
 *   · `@theme` → 输出为第一个 `:root`；其后两个 `:root` 并入同一个 `:root`（源序拼）
 *   · 块内只留 `--x: value;` 声明行；剥注释；值空白归一（\s+ → 单空格）；同名后者覆盖
 *   · 固定块序 + 固定行格式（`  --k: v;`）+ LF + 末尾单换行 → 同一输入两次运行逐字节相同
 *   · 头部 sha256 只对「正文」（不含头部）计算 → 上游 rev/脏状态变化不会造成假漂移
 *
 * 用法：
 *   node tools/design/sync-tokens.mjs                 写 tokens.css
 *   node tools/design/sync-tokens.mjs --check          只比正文 sha256；不一致 exit 1 并打印 first diff 行
 *   node tools/design/sync-tokens.mjs --upstream <dir> 覆盖 upstream.json 的 repo 路径
 *
 * 退出码：0 = OK；1 = --check 发现漂移 / 生成物缺失；2 = 上游结构变了（大声失败，不产出半成品）
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(ROOT, "web", "src", "styles", "tokens.css");

const die = (msg) => {
  console.error(`SYNC-TOKENS: FAIL — ${msg}`);
  process.exit(2);
};

/* ---------- CLI ---------- */
const argv = process.argv.slice(2);
let check = false;
let repoOverride = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--check") check = true;
  else if (argv[i] === "--upstream") {
    repoOverride = argv[++i];
    if (!repoOverride) die("--upstream 需要一个路径参数");
  } else die(`未知参数：${argv[i]}（只认 --check / --upstream <path>）`);
}

const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "upstream.json"), "utf8"));
const REPO = path.resolve(repoOverride || cfg.repo);
const THEME = path.join(REPO, cfg.theme);
if (!fs.existsSync(THEME)) die(`上游 theme.css 不存在：${THEME}`);

/* ---------- 白名单（固定块序 = 输出块序） ---------- */
/* 注意：celadon/indigo 在上游是不带引号的 `html[data-skin=celadon]`（带引号的那几块是后面的
   皮肤材质区，不是 token 区），这里逐字匹配，不会撞到后面那几块。 */
const OUTPUT_BLOCKS = [
  "html[data-theme='dark']",
  "html[data-skin='graphite']",
  "html[data-skin='graphite'][data-theme='dark']",
  "html[data-skin='paper']",
  "html[data-skin='paper'][data-theme='dark']",
  "html[data-skin=celadon]",
  "html[data-skin=celadon][data-theme=dark]",
  "html[data-skin=indigo]",
  "html[data-skin=indigo][data-theme=dark]",
];
const MIN_VARS = 60; // 上游重构把块名改了就悄悄产出空文件 → 用变量数兜底

/* ---------- 工具 ---------- */
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* 注释替换为等长空白（保留换行）→ 选择器不会误命中注释里的示例代码，行号也不漂 */
const stripComments = (css) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

/* 在已剥注释的 CSS 里找「行首选择器 + {」的块，返回 { body, line }；找不到返回 null */
function findBlock(clean, selector, fromIndex = 0) {
  const re = new RegExp(String.raw`^[ \t]*${escRe(selector)}[ \t]*\{`, "gm");
  re.lastIndex = fromIndex;
  const m = re.exec(clean);
  if (!m) return null;
  const open = clean.indexOf("{", m.index);
  let depth = 0;
  let close = -1;
  for (let i = open; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close < 0) die(`块没闭合：${selector}`);
  const line = clean.slice(0, m.index).split("\n").length;
  return { body: clean.slice(open + 1, close), line, index: m.index };
}

/* 块内只允许 `--x: value;` 声明行（值可跨行）。返回 Map（同名后者覆盖） */
function parseDecls(body, label) {
  const decls = new Map();
  const re = /^[ \t]*(--[A-Za-z0-9_-]+)[ \t]*:[ \t]*([^;]+);/gm;
  let rest = body;
  let m;
  while ((m = re.exec(body))) {
    const name = m[1];
    const value = m[2].replace(/\s+/g, " ").trim();
    if (!value) die(`[${label}] 声明值为空：${name}`);
    decls.set(name, value); // 同名后者覆盖（Map 保留首次插入位置）
  }
  rest = rest.replace(re, "");
  if (rest.trim() !== "") {
    const leftover = rest.trim().split("\n").find((l) => l.trim()) || rest.trim();
    die(`[${label}] 块内出现非声明内容（只允许 --x: value; 声明行）：${leftover.trim().slice(0, 120)}`);
  }
  if (decls.size === 0) die(`[${label}] 块内 0 条声明`);
  return decls;
}

/* ---------- 抽取 ---------- */
const rawCss = fs.readFileSync(THEME, "utf8");
const clean = stripComments(rawCss);

const atTheme = findBlock(clean, "@theme");
if (!atTheme) die("上游缺少 `@theme` 块（Tailwind v4 语法被重构了？）");

const guardRefs = (body, label) => {
  if (/@apply\b/.test(body)) die(`[${label}] 发现 @apply（Tailwind 指令不能进纯 CSS 消费端）`);
  if (/\btheme\(/.test(body)) die(`[${label}] 发现 theme()（Tailwind 函数不能进纯 CSS 消费端）`);
};

guardRefs(atTheme.body, "@theme");
const root = new Map();
for (const [k, v] of parseDecls(atTheme.body, "@theme")) root.set(k, v);

/* @theme 之后的两个 `:root` 块（源序合并进同一个 :root） */
const rootRe = /^[ \t]*:root[ \t]*\{/gm;
rootRe.lastIndex = atTheme.index + 1;
let rm;
let rootFound = 0;
while ((rm = rootRe.exec(clean))) {
  const found = findBlock(clean, ":root", rm.index);
  if (!found || found.index !== rm.index) die("内部错误：:root 块定位不一致");
  const label = rootFound === 0 ? ":root#1（@theme 后第 1 个）" : ":root#2（@theme 后第 2 个）";
  guardRefs(found.body, label);
  for (const [k, v] of parseDecls(found.body, label)) root.set(k, v);
  rootFound++;
  if (rootFound === 2) break;
}
if (rootFound < 2) die(`@theme 之后只找到 ${rootFound} 个 :root 块（白名单要求 2 个）`);

const blocks = [root];
for (const sel of OUTPUT_BLOCKS) {
  const found = findBlock(clean, sel);
  if (!found) die(`白名单选择器缺失：${sel}`);
  guardRefs(found.body, sel);
  blocks.push(parseDecls(found.body, sel));
}

/* ---------- 产出正文 ---------- */
const renderBlock = (selector, decls) =>
  `${selector} {\n${[...decls].map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}`;

const REDUCED_MOTION = `/* 动效降级：尊重 prefers-reduced-motion */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition-duration: 1ms !important; animation-duration: 1ms !important; }
}`;

const selectors = [":root", ...OUTPUT_BLOCKS];
const bodyParts = blocks.map((decls, i) => renderBlock(selectors[i], decls));
bodyParts.push(REDUCED_MOTION);
const body = bodyParts.join("\n\n") + "\n";

/* 变量总数 = 所有块里出现过的不同变量名（跨块去重） */
const allVars = new Set();
for (const decls of blocks) for (const k of decls.keys()) allVars.add(k);
if (allVars.size < MIN_VARS) {
  die(`抽出的变量数 ${allVars.size} < ${MIN_VARS}（上游 token 区被重构了？拒绝产出残缺文件）`);
}

const sha16 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);
const bodySha = sha16(body);

/* ---------- 上游 rev（脏工作区加 dirty: 前缀） ---------- */
function upstreamRev(repo) {
  try {
    const sha = execFileSync("git", ["-C", repo, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const st = execFileSync("git", ["-C", repo, "status", "--porcelain"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return (st ? "dirty:" : "") + sha;
  } catch {
    return "unknown";
  }
}

const sourceLabel = `${path.basename(REPO)}/${cfg.theme}`;
const header =
  `/* GENERATED 勿手改 · source: ${sourceLabel} · design: v${cfg.expectDesignVersion}` +
  ` · upstream_rev: ${upstreamRev(REPO)} · sha256: ${bodySha} · blocks: ${blocks.length} · vars: ${allVars.size} */`;
const output = `${header}\n\n${body}`;

/* ---------- --check：只比正文 sha256 ---------- */
if (check) {
  if (!fs.existsSync(OUT)) {
    console.error(`SYNC-TOKENS: DRIFT — 生成物不存在：${path.relative(ROOT, OUT)}（先跑 node tools/design/sync-tokens.mjs）`);
    process.exit(1);
  }
  const existingRaw = fs.readFileSync(OUT, "utf8");
  const existingBody = existingRaw.replace(/^\/\* GENERATED[^\n]*\*\/\n\n?/, "");
  if (sha16(existingBody) === bodySha) {
    console.log(`SYNC-TOKENS: OK（sha256 ${bodySha} · blocks ${blocks.length} · vars ${allVars.size}）`);
    process.exit(0);
  }
  const a = existingBody.split("\n");
  const b = body.split("\n");
  const n = Math.max(a.length, b.length);
  let first = -1;
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      first = i;
      break;
    }
  }
  console.error(`SYNC-TOKENS: DRIFT — ${path.relative(ROOT, OUT)} 正文与上游不一致（期望 sha256 ${bodySha}）`);
  console.error(`  first diff @ 正文第 ${first + 1} 行：`);
  console.error(`    - 磁盘: ${JSON.stringify(a[first] ?? "<EOF>")}`);
  console.error(`    + 上游: ${JSON.stringify(b[first] ?? "<EOF>")}`);
  console.error("  修复：node tools/design/sync-tokens.mjs（不要手改 tokens.css）");
  process.exit(1);
}

/* ---------- 写入（整文件覆盖，LF + 末尾单换行） ---------- */
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, output, "utf8");
console.log(
  `SYNC-TOKENS: WROTE ${path.relative(ROOT, OUT)}（sha256 ${bodySha} · blocks ${blocks.length} · vars ${allVars.size} · rev ${upstreamRev(REPO)}）`,
);
