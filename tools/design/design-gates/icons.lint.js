#!/usr/bin/env node
/* 设计闸门 · 图标字形闸门（移植自 小丑鱼 tools/test/icons.lint.js；见 docs/reviews/align-architect.md §3.5）
 *
 * 治什么病：界面上用**字符**当图标——符号字形（★ ✕ ✓ ● ↺ ▶ ⏸ ■ ⇤ ⇥ ✦ ☰ ↻ ✗）与 emoji
 * （🎙 📷 🖥 🔗 ⛶ 📺 👥 🔒 ⚠️ ℹ️）。这些不报错、测试也拦不住，但字形跟着字体走、
 * 字号不能当尺寸用、emoji 还带变体选择符——是「不像一个 app」的主要来源。
 *
 * 判据：**代码里**（注释剥掉之后）不许出现这些字符。注释里出现无所谓——那是文档。
 *
 * 移植改动（相对上游 2026-12-22 版）：
 *   · DIRS → ['web/src']，扩展名扩到 .ts / .tsx / .css（React 组件 + 样式）；FILES → ['web/index.html']；
 *   · stripCode 的块注释正则同时剥掉 JSX 注释体的内层（`{/* … *\/}` → `{     }`）；
 *   · GLYPHS / EMOJI_RANGES / WHITELIST 原样沿用（含 ⌘，Topbar.tsx 的 ⌘K 不误伤）；
 *   · 新增 KNOWN 棘轮（首次实测基线见下）：首跑 3 处旧账已由前端归位 → **现为空表 = 硬卡 0**。
 *
 * 用法: node tools/design/design-gates/icons.lint.js     （scripts/verify.sh 第 6 步）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

/* 扫哪些文件：界面源（web/src 的 .ts/.tsx/.css）+ 入口 HTML。
   产物 dist/ 不扫；生成物 icon-paths.gen.ts 只有 path 字符串，扫到也无害。 */
const DIRS = ['web/src'];
const FILES = ['web/index.html'];

/* 禁用字符：符号字形 + emoji。分两段写，便于以后单独扩某一段。 */
const GLYPHS = '★☆✕✓✔✗✘●○◉◐▶◀▲▼⏸⏵■□▸◂⇤⇥↺↻✦✧☰⚠ℹ⛶⌂⚙⚑';
const EMOJI_RANGES = [
  [0x1F000, 0x1FAFF],   // 麻将/扑克/交通/杂项/表情/补充符号
  [0x2600, 0x27BF],     // 杂项符号 + Dingbats（☀★✓✂✈…）
];
const WHITELIST = new Set('⌘⇧⌥⌃↑↓←→①②③④⑤⑥–—…·“”‘’');

/* 实测基线（2026-12-22）：
 *  · 首次接入：NemoTube 代码 3 处 `↻`——都在 Stage.tsx 空态文案里，按 `文件:行` 登记为旧账；
 *  · 收尾实测：这 3 处已换成 `<Icon name="refresh" size={12} />` → 旧账清零，KNOWN 为空表 = **硬卡 0**
 *    （扫描 38 个源文件 0 命中 OK）。以后再出现字形就是 FAIL，不要再往 KNOWN 里加；
 *    保留空表只为万一要临时登记时仍有机制（键=文件:行，值=命中的字符）。 */
const KNOWN = {};

const stripCode = (s, ext) => {
  // .html 注释；.tsx 的 JSX 注释 {/* … */} 由下面的块注释正则连同 /* … */ 一起剥成空白
  if (ext === '.html' || ext === '.vue') s = s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  // 块注释（含 JSX 注释体）+ 行注释（中文文案里不会以 // 开头）
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  s = s.replace(/(^|[^:'"\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
  return s;
};

const isBanned = (ch) => {
  if (WHITELIST.has(ch)) return false;
  if (GLYPHS.includes(ch)) return true;
  const cp = ch.codePointAt(0);
  return EMOJI_RANGES.some(([a, b]) => cp >= a && cp <= b);
};

const walk = (dir) => {
  const out = [];
  for (const name of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, name.name);
    if (name.isDirectory()) out.push(...walk(rel));
    else if (/\.(ts|tsx|css)$/.test(name.name)) out.push(rel);
  }
  return out;
};

const files = [...DIRS.flatMap(walk), ...FILES].sort();
const hits = [];
for (const rel of files) {
  const ext = path.extname(rel);
  const code = stripCode(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ext);
  code.split('\n').forEach((line, i) => {
    for (const ch of line) {
      if (isBanned(ch)) {
        hits.push({ where: `${rel}:${i + 1}`, ch, src: line.trim().slice(0, 80) });
      }
    }
  });
}

const fresh = [];
const known = [];
const seenKnown = new Set();
for (const h of hits) {
  if (KNOWN[h.where] === h.ch) {
    known.push(h);
    seenKnown.add(h.where);
  } else fresh.push(h);
}
const staleKnown = Object.keys(KNOWN).filter((k) => !seenKnown.has(k));

console.log('== 图标字形闸门（NemoTube 移植版 · 字符不许当图标用）');
console.log(`扫描 ${files.length} 个源文件（web/src 的 .ts/.tsx/.css + web/index.html；注释不计）`);
if (known.length) {
  console.log(`KNOWN 既有（基线 ${Object.keys(KNOWN).length} 处，只许降不许升）: ${known.length} 处`);
  for (const h of known) console.log(`       [known] ${h.where}: ${h.ch}  ${h.src}`);
  console.log('       → 改法：换成 <Icon name="refresh" size={12} />（Stage.tsx:225 有现成范例），改完删 KNOWN 对应行');
}
if (staleKnown.length) {
  console.log(`NOTE  基线里 ${staleKnown.length} 条已不再命中（已修/行号漂移）：${staleKnown.join(', ')} → 请把 KNOWN 改小`);
}
if (!fresh.length) {
  console.log(hits.length === 0 ? 'OK   代码里的符号字形/emoji: 0' : 'OK   新增符号字形/emoji: 0（只剩 KNOWN 旧账）');
  console.log('ICONS-LINT: OK');
  process.exit(0);
}

console.log(`FAIL 新增符号字形/emoji: ${fresh.length} 处（不允许新增；旧账见 KNOWN）`);
for (const h of fresh.slice(0, 40)) console.log(`       ${h.where}: ${h.ch}  ${h.src}`);
if (fresh.length > 40) console.log(`       … 其余 ${fresh.length - 40} 条`);
console.log('\n改法：换成 <Icon name="…" />（web/src/components/Icon.tsx；小丑鱼 40 枚生成物 + LOCAL_ICONS），');
console.log('      描边 1.8、24 网格、currentColor。确实要保留字符（键位、方向、序号）→ 加进 WHITELIST 并写清理由。');
console.log('ICONS-LINT: FAIL');
process.exit(1);
