#!/usr/bin/env node
/* tools/design/sync-icons.mjs — 小丑鱼 `00-core.js` 的 ICON_PATHS → web/src/components/icon-paths.gen.ts
 *
 * 单一事实源（SSOT）= 小丑鱼 `web/js/00-core.js` 的 `ICON_PATHS`（40 枚，24 网格 / 1.8 描边 / round /
 * currentColor）。消费端 `Icon.tsx` 用 `dangerouslySetInnerHTML` 把 path 串塞进 <g>，
 * 所以**生成期做白名单校验**（标签 / 属性 / 事件 / script / href 一律拒绝，exit 2）。
 *
 * 用法：
 *   node tools/design/sync-icons.mjs                 写 icon-paths.gen.ts
 *   node tools/design/sync-icons.mjs --check          只比正文 sha256；不一致 exit 1 并打印 first diff 行
 *   node tools/design/sync-icons.mjs --upstream <dir> 覆盖 upstream.json 的 repo 路径
 *
 * 退出码：0 = OK；1 = --check 发现漂移 / 生成物缺失；2 = 解析或安全校验失败（不产出半成品）
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(ROOT, "web", "src", "components", "icon-paths.gen.ts");

const die = (msg) => {
  console.error(`SYNC-ICONS: FAIL — ${msg}`);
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
const SRC = path.join(REPO, cfg.icons);
if (!fs.existsSync(SRC)) die(`上游 00-core.js 不存在：${SRC}`);

/* ---------- 1) 读 00-core.js，剥注释，切出 `const ICON_PATHS = { … }` ---------- */
const raw = fs.readFileSync(SRC, "utf8");
const noComments = raw
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
  .replace(/(^|[^:'"\\])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));

const declAt = noComments.search(/const\s+ICON_PATHS\s*=\s*\{/);
if (declAt < 0) die("上游找不到 `const ICON_PATHS = { … }`（被重构/改名了？）");
const braceOpen = noComments.indexOf("{", declAt);

/* 逐字符扫到配对的 `}`（跳过单/双引号字符串，防路径串里的字符干扰） */
let i = braceOpen + 1;
let depth = 1;
let quote = null;
for (; i < noComments.length && depth > 0; i++) {
  const ch = noComments[i];
  if (quote) {
    if (ch === "\\") i++;
    else if (ch === quote) quote = null;
    continue;
  }
  if (ch === "'" || ch === '"') quote = ch;
  else if (ch === "{") depth++;
  else if (ch === "}") depth--;
}
if (depth !== 0) die("ICON_PATHS 对象没有闭合");
const objBody = noComments.slice(braceOpen + 1, i - 1);

/* ---------- 2) 解析 `key: '…' ,` 条目（状态机，容忍换行/尾逗号） ---------- */
const pairs = [];
{
  let p = 0;
  const n = objBody.length;
  const skipWs = () => {
    while (p < n && /\s/.test(objBody[p])) p++;
  };
  while (true) {
    skipWs();
    if (p >= n) break;
    if (objBody[p] === ",") {
      p++;
      continue;
    }
    const keyM = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(objBody.slice(p));
    if (!keyM) die(`ICON_PATHS 解析失败，期望键名，位置 ${p}：${JSON.stringify(objBody.slice(p, p + 40))}`);
    const key = keyM[0];
    p += key.length;
    skipWs();
    if (objBody[p] !== ":") die(`ICON_PATHS 键 ${key} 后缺少冒号`);
    p++;
    skipWs();
    const q = objBody[p];
    if (q !== "'" && q !== '"') die(`ICON_PATHS 键 ${key} 的值不是字符串（只认单/双引号字面量）`);
    p++;
    let val = "";
    let closed = false;
    while (p < n) {
      const ch = objBody[p++];
      if (ch === "\\") {
        val += objBody[p++] ?? "";
        continue;
      }
      if (ch === q) {
        closed = true;
        break;
      }
      val += ch;
    }
    if (!closed) die(`ICON_PATHS 键 ${key} 的字符串没有闭合`);
    pairs.push([key, val]);
    skipWs();
    if (p < n && objBody[p] !== ",") die(`ICON_PATHS 键 ${key} 后缺少逗号，位置 ${p}`);
  }
}
if (pairs.length < 10) die(`ICON_PATHS 只解析出 ${pairs.length} 条（解析失败或上游被重构）`);
const seen = new Set();
for (const [k] of pairs) {
  if (seen.has(k)) die(`ICON_PATHS 出现重复键：${k}`);
  seen.add(k);
}

/* ---------- 3) 安全白名单（消费端 dangerouslySetInnerHTML → 必须生成期拦死） ---------- */
const ALLOWED_TAGS = new Set(["path", "circle", "rect", "ellipse", "line", "polyline", "polygon", "g"]);
const ALLOWED_ATTRS = new Set([
  "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "width", "height", "fill", "stroke", "stroke-width", "stroke-linejoin", "stroke-linecap",
  "opacity", "transform",
]);
const DANGEROUS = /<\s*\/?\s*(script|foreignObject|image|use|style|a|text|iframe|object|embed|animate|set)\b|on[a-z]+\s*=|javascript:|href\s*=|xlink:|url\s*\(|https?:/i;

for (const [key, val] of pairs) {
  if (typeof val !== "string" || !val.trim()) die(`图标 ${key} 的路径串为空`);
  if (DANGEROUS.test(val)) die(`图标 ${key} 命中危险内容（script/foreignObject/on*/javascript:/href/<image> 等）：${val.slice(0, 80)}`);
  const tags = val.match(/<[^>]*>/g);
  if (!tags) die(`图标 ${key} 不含任何标签：${val.slice(0, 80)}`);
  if (tags.join("") !== val.trim()) die(`图标 ${key} 在标签外夹带了文本/杂项：${val.slice(0, 80)}`);
  for (const tag of tags) {
    let m;
    if ((m = /^<\/(g)\s*>$/.exec(tag))) continue; // 仅允许 </g>
    if ((m = /^<(g)\s*([^<>]*?)\s*>$/.exec(tag))) continue; // <g ...> 开标签（属性另行校验）
    if ((m = /^<(path|circle|rect|ellipse|line|polyline|polygon)\s*([^<>]*?)\s*\/>$/.exec(tag))) {
      // ok：下面统一校验属性
    } else {
      die(`图标 ${key} 含非白名单标签或非法写法：${tag.slice(0, 80)}`);
    }
    const tagName = m[1];
    if (!ALLOWED_TAGS.has(tagName)) die(`图标 ${key} 含非白名单标签 <${tagName}>`);
    const attrs = m[2] || "";
    // 属性：name="value" 或 name='value'（属性之间空白分隔）
    const attrRe = /([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*("[^"]*"|'[^']*')/g;
    let consumed = 0;
    let am;
    while ((am = attrRe.exec(attrs))) {
      const attrName = am[1];
      // 只允许 ASCII 空白填在已消费区（不许夹带裸属性 / 裸文本）
      if (attrs.slice(consumed, am.index).trim() !== "") {
        die(`图标 ${key} 的 <${tagName}> 出现无法解析的属性片段：${attrs.slice(consumed, am.index).trim().slice(0, 60)}`);
      }
      consumed = attrRe.lastIndex;
      if (!ALLOWED_ATTRS.has(attrName)) die(`图标 ${key} 的 <${tagName}> 含非白名单属性：${attrName}`);
      if (/^on/i.test(attrName)) die(`图标 ${key} 含事件属性：${attrName}`);
    }
    if (attrs.slice(consumed).trim() !== "") {
      die(`图标 ${key} 的 <${tagName}> 含无法解析的属性/裸词：${attrs.slice(consumed).trim().slice(0, 60)}`);
    }
  }
}

/* ---------- 4) 生成正文（sha256 覆盖此段；--check 只比这段） ---------- */
const jsStr = (v) => (/['\\\n\r]/.test(v) ? JSON.stringify(v) : `'${v}'`);
const body =
  "export const ICON_PATHS = {\n" +
  pairs.map(([k, v]) => `  ${k}: ${jsStr(v)},`).join("\n") +
  "\n} as const;\n";

const sha16 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);
const bodySha = sha16(body);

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

const sourceLabel = `${path.basename(REPO)}/${cfg.icons}`;
const rev = upstreamRev(REPO);
const header =
  `/* GENERATED 勿手改 · source: ${sourceLabel}（ICON_PATHS） · design: v${cfg.expectDesignVersion}` +
  ` · upstream_rev: ${rev} · sha256: ${bodySha} · count: ${pairs.length} */`;
const meta =
  `export const ICON_META = {\n` +
  `  source: ${JSON.stringify(sourceLabel)},\n` +
  `  upstreamRev: ${JSON.stringify(rev)},\n` +
  `  sha256: ${JSON.stringify(bodySha)},\n` +
  `  count: ${pairs.length},\n` +
  `} as const;\n`;
const output = `${header}\n\n${meta}\n${body}`;

const BODY_START = "export const ICON_PATHS = {";

/* ---------- --check：只比正文 sha256 ---------- */
if (check) {
  if (!fs.existsSync(OUT)) {
    console.error(`SYNC-ICONS: DRIFT — 生成物不存在：${path.relative(ROOT, OUT)}（先跑 node tools/design/sync-icons.mjs）`);
    process.exit(1);
  }
  const existingRaw = fs.readFileSync(OUT, "utf8");
  const at = existingRaw.indexOf(BODY_START);
  const existingBody = at >= 0 ? existingRaw.slice(at) : "";
  if (sha16(existingBody) === bodySha) {
    console.log(`SYNC-ICONS: OK（sha256 ${bodySha} · count ${pairs.length}）`);
    process.exit(0);
  }
  const a = existingBody.split("\n");
  const b = body.split("\n");
  const n = Math.max(a.length, b.length);
  let first = -1;
  for (let j = 0; j < n; j++) {
    if (a[j] !== b[j]) {
      first = j;
      break;
    }
  }
  console.error(`SYNC-ICONS: DRIFT — ${path.relative(ROOT, OUT)} 正文与上游 ICON_PATHS 不一致（期望 sha256 ${bodySha}）`);
  console.error(`  first diff @ ICON_PATHS 第 ${first + 1} 行：`);
  console.error(`    - 磁盘: ${JSON.stringify(a[first] ?? "<EOF>")}`);
  console.error(`    + 上游: ${JSON.stringify(b[first] ?? "<EOF>")}`);
  console.error("  修复：node tools/design/sync-icons.mjs（不要手改 icon-paths.gen.ts）");
  process.exit(1);
}

/* ---------- 写入 ---------- */
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, output, "utf8");
console.log(`SYNC-ICONS: WROTE ${path.relative(ROOT, OUT)}（sha256 ${bodySha} · count ${pairs.length} · rev ${rev}）`);
