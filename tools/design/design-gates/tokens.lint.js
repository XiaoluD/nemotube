#!/usr/bin/env node
/* 设计闸门 · 词汇表静态闸门（移植自 小丑鱼 tools/test/tokens.lint.js；见 docs/reviews/align-architect.md §3.5）
 *
 * 治什么病：规范（DESIGN.md / 上游 DESIGN.md）写在纸上没人执行——字号档外、圆角越档、裸 hex、
 * 未定义 token、动效超时/曲线乱写。这些都不报错、只是"不像一个 app"，测试网兜不住，只能靠静态比对。
 *
 * 移植改动（相对上游 2026-12-22 版）：
 *   · FILES → NemoTube web/src/styles 的 5 份 CSS（tokens.css 是生成物，也扫：防有人手改生成物）；
 *   · 新增第 8 条 rawHexAnywhere：所有 `#hex`（不限 `: #hex` 形态）。上游 rawHex 只认 `: #hex`，
 *     实测 43 处裸 hex 里只抓 18 处（另 24 处在 linear-gradient(135deg,#a,#b,#c) 里）→ 不补就是假绿；
 *   · 新增第 9 条 radiusTokenScale：`--radius-*` 的定义值 ∉ {0,10,14,16,999} 即记（calc() 派生跳过）。
 *     上游 offScaleRadius 只看 border-radius 字面量，`border-radius: var(--radius-xs)` 完全绕过。
 *
 * Ratchet（棘轮）模式：每类违规数与内嵌 BASELINE 比，**只许少、不许多**。
 * 新增一处违规 → FAIL 并列出行号；减少 → OK 并提示可下调基线。
 *
 * 用法: node tools/design/design-gates/tokens.lint.js     （挂 scripts/verify.sh 第 6 步）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

const FILES = [
  { rel: 'web/src/styles/tokens.css', label: 'tokens' },
  { rel: 'web/src/styles/tokens-ext.css', label: 'tokens-ext' },
  { rel: 'web/src/styles/app.css', label: 'app' },
  { rel: 'web/src/styles/content.css', label: 'content' },
  { rel: 'web/src/styles/panels.css', label: 'panels' },
  { rel: 'web/src/styles/panels2.css', label: 'panels2' },
  { rel: 'web/src/styles/shell.css', label: 'shell' },
];
const SOURCES = FILES.map((f) => ({ ...f, css: fs.readFileSync(path.join(ROOT, f.rel), 'utf8') }));

/* 规范档位（与上游逐字一致） */
const FS_OK = new Set([11, 12, 13, 14, 15, 17, 18, 22]);   // typography 八档
const RADIUS_OK = new Set([10, 14, 16]);                   // button/card/player（pill=999/50% 另行豁免）
const DUR_MAX_MS = 180;                                    // 组件规则 6：120–180ms
/* 圆角 token 只许 4 档（+ 0 直角）：10 / 14 / 16 / 999（DESIGN.md §1.3；提案 U-01 若上游加 --radius-sm 再扩） */
const RADIUS_TOKEN_OK = new Set([0, 10, 14, 16, 999]);

/* 当前基线（棘轮：只许降不许升 —— 清零后收紧成硬卡 0；每归位一批就把数字改小）。
 * 2026-12-22 首次移植实测：rawHex 18 / rawHexAnywhere 43 / offScaleFont 1 / radiusTokenScale 2；
 * 2026-12-22 收尾按实测下调（前端重写 app.css / panels*.css 归位 + tokens-ext 删 --radius-sm）：
 *   rawHex 18→0、rawHexAnywhere 43→0（裸 hex 全归 token，含渐变里的 24 处）、offScaleFont 1→0、
 *   radiusTokenScale 2→1（只剩 --radius-xs: 4px：≤20 高键帽/徽标，原名保留，阶段 3 改 --radius-key 到 0）。 */
const BASELINE = {
  undefinedVar: 0,        // P0 硬卡：var(--x) 无定义
  rawHex: 0,              // 实测 0（`: #hex` 形态；2026-12-22 收尾前为 18）
  rawHexAnywhere: 0,      // 实测 0（所有 #hex 形态；2026-12-22 收尾前为 43）
  offScaleFont: 0,        // 实测 0（2026-12-22 收尾前为 1：panels2 的 font-size:28px 已归位）
  offScaleRadius: 0,
  radiusTokenScale: 1,    // 实测 1：tokens-ext.css --radius-xs:4px（阶段 3 改 --radius-key 后到 0）；--radius-sm 已删
  overlongDur: 0,
  offCurve: 0,
  offGridSpace: 0,        // 实测 0（2px 网格外：padding/margin/gap 的奇数 ≥ 3）
};

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
// 扁平化：每条记录带上来源文件，报错才能定位到是哪个文件第几行
const lines = [];
for (const s of SOURCES) {
  stripComments(s.css).split('\n').forEach((text, i) => lines.push({ file: s.label, line: i + 1, text }));
}

/* ---- 1) 未定义 token：var(--x) 必须有 --x: 定义（fallback 不算定义） ---- */
const defined = new Set();
for (const { text } of lines) {
  for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
}
const undefVar = [];
for (const { file, line, text } of lines) {
  for (const m of text.matchAll(/var\(\s*(--[\w-]+)/g)) {
    if (!defined.has(m[1])) undefVar.push({ where: `${file}:${line}`, tok: m[1], src: text.trim().slice(0, 90) });
  }
}

/* ---- 2) 区外裸 hex：`值: #hex` 形态且该行不是 token 定义行 ---- */
const rawHex = [];
for (const { file, line, text } of lines) {
  if (/--[\w-]+\s*:/.test(text)) continue;            // token 定义行（:root/dark 色板）豁免
  for (const m of text.matchAll(/:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})(?![0-9a-zA-Z])/g)) {
    rawHex.push({ where: `${file}:${line}`, val: m[1], src: text.trim().slice(0, 90) });
  }
}

/* ---- 2b) 【NemoTube 补洞】rawHexAnywhere：所有 `#hex`，不限 `: #hex` 形态 ----
 * 口径：非 token 定义行里出现的任意 3/6/8 位十六进制色（linear-gradient(...)、rgba 邻近等都能抓）。
 * 上游 rawHex 只认 `: #hex`，实测 43 处裸 hex 里 24 处在渐变参数里 → 不补就是假绿（见 align-architect §1.4）。 */
const HEX_ANY = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z])/g;
const rawHexAny = [];
for (const { file, line, text } of lines) {
  if (/--[\w-]+\s*:/.test(text)) continue;            // token 定义行豁免（与 rawHex 同口径）
  for (const m of text.matchAll(HEX_ANY)) {
    rawHexAny.push({ where: `${file}:${line}`, val: m[0], src: text.trim().slice(0, 90) });
  }
}

/* ---- 3) 档外 font-size（小数也判） ---- */
const offFont = [];
for (const { file, line, text } of lines) {
  for (const m of text.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
    if (!FS_OK.has(Number(m[1]))) offFont.push({ where: `${file}:${line}`, val: m[1] + 'px', src: text.trim().slice(0, 90) });
  }
}

/* ---- 4) 档外 border-radius 字面量（999px/50%/0 豁免） ---- */
const offRadius = [];
for (const { file, line, text } of lines) {
  if (!/border-radius\s*:/.test(text)) continue;
  for (const m of text.matchAll(/border-radius\s*:([^;]+)/g)) {
    for (const n of m[1].matchAll(/(\d+(?:\.\d+)?)px/g)) {
      const v = Number(n[1]);
      if (v !== 0 && v !== 999 && !RADIUS_OK.has(v)) offRadius.push({ where: `${file}:${line}`, val: v + 'px', src: text.trim().slice(0, 90) });
    }
  }
}

/* ---- 4b) 【NemoTube 补洞】radiusTokenScale：`--radius-*` 定义值 ∈ {0,10,14,16,999} ----
 * 上游 border-radius 检查只看字面量，`border-radius: var(--radius-xs)` 完全绕过（--radius-xs: 4px
 * 是越档值）。这里直接校验 token 定义本身；calc() 派生（如 --radius-card-in: calc(var(--radius-card) - 1px)）跳过。 */
const radiusTok = [];
for (const { file, line, text } of lines) {
  for (const m of text.matchAll(/(--radius-[\w-]+)\s*:\s*([^;]+);/g)) {
    const name = m[1], val = m[2].trim();
    if (/^calc\(/.test(val)) continue;                 // 派生值：由基档算出来，不单独判
    const px = /^(\d+(?:\.\d+)?)px$/.exec(val);
    if (px) {
      const v = Number(px[1]);
      if (!RADIUS_TOKEN_OK.has(v)) radiusTok.push({ where: `${file}:${line}`, tok: name, val: `${val}（∉ 0/10/14/16/999）`, src: text.trim().slice(0, 90) });
    } else if (val !== '0') {
      radiusTok.push({ where: `${file}:${line}`, tok: name, val: `${val}（非 px 字面量/不在档位）`, src: text.trim().slice(0, 90) });
    }
  }
}

/* ---- 5) 超限动效时长（ms 与 s 都换算；只查 transition/animation 声明行；infinite 豁免） ---- */
const overDur = [];
for (const { file, line, text } of lines) {
  if (!/(transition|animation)\s*:/.test(text)) continue;
  if (/\binfinite\b/.test(text)) continue;
  for (const m of text.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
    const ms = m[2] === 'ms' ? +m[1] : +m[1] * 1000;
    if (ms > DUR_MAX_MS + 0.001) overDur.push({ where: `${file}:${line}`, val: m[1] + m[2], src: text.trim().slice(0, 90) });
  }
}

/* ---- 6) 过渡曲线与时长（三档时长 + 只用 ease-out；linear 仅进度条；与上游逐字同口径） ---- */
const CURVES_BAD = new Set(['ease', 'ease-in', 'ease-in-out']);
const DUR_OK_RE = /^var\(--dur-(fast|base|slow)\)$/;
const CURVE_TOK = 'var(--ease-out)';
const offCurve = [];
for (const { file, line, text } of lines) {
  if (!/transition\s*:/.test(text)) continue;
  if (/\binfinite\b/.test(text)) continue;
  const decl = text.match(/transition\s*:\s*([^;}]+)/);
  if (!decl) continue;
  for (const seg of decl[1].split(',')) {
    const toks = seg.trim().split(/\s+/).filter(Boolean);
    if (!toks.length || toks[0] === 'none') continue;
    const prop = toks[0];
    const curve = toks.find((t) => CURVES_BAD.has(t) || t === 'ease-out' || t === CURVE_TOK || t === 'linear');
    const dur = toks.find((t) => DUR_OK_RE.test(t) || /^\d*\.?\d+m?s$/.test(t));
    const isProgress = prop === 'width' || prop === 'height';
    const bad = [];
    if (!curve) bad.push('缺曲线（浏览器默认 ease）');
    else if (CURVES_BAD.has(curve)) bad.push(`曲线 ${curve}`);
    else if (curve === 'ease-out') bad.push('曲线写了裸 ease-out，应走 var(--ease-out)');
    else if (curve === 'linear' && !isProgress) bad.push('非进度属性用了 linear');
    if (!dur) bad.push('缺时长');
    else if (!DUR_OK_RE.test(dur) && !(isProgress && curve === 'linear')) bad.push(`时长 ${dur} 不走 token`);
    if (bad.length) offCurve.push({ where: `${file}:${line}`, val: bad.join(' / '), src: seg.trim().slice(0, 80) });
  }
}

/* ---- 7) 离网间距：2px 网格（padding/margin/gap 的奇数 ≥ 3；棘轮） ---- */
const SPACE_PROP = '(?:padding|margin)(?:-(?:top|right|bottom|left|inline|inline-start|inline-end|block))?|row-gap|column-gap|gap';
const SPACE_DECL = new RegExp('(?:^|(?<=[;{]))\\s*(' + SPACE_PROP + ')\\s*:\\s*([^;{}]+);', 'g');
const PX_LITERAL = /(?<![\w.])(\d+(?:\.\d+)?)px/g;
const offSpace = [];
for (const { file, line, text } of lines) {
  for (const d of text.matchAll(SPACE_DECL)) {
    const vals = [...d[2].matchAll(PX_LITERAL)].map((m) => Number(m[1]));
    const bad = vals.filter((v) => v !== 0 && v !== 1 && v % 2 !== 0);
    if (bad.length) {
      offSpace.push({
        where: `${file}:${line}`,
        val: `${d[1]}: ${d[2].trim()} → 离网 ${[...new Set(bad)].join('/')}px`,
        src: text.trim().slice(0, 90),
      });
    }
  }
}

/* ---- 汇总比对 ---- */
const checks = [
  ['undefinedVar', '未定义 var(--x)（P0 硬卡）', undefVar],
  ['rawHex', '区外裸 hex（`: #hex` 形态）', rawHex],
  ['rawHexAnywhere', '裸 hex 任意位置（补洞：渐变/rgba 邻近等）', rawHexAny],
  ['offScaleFont', '档外 font-size（规范 11/12/13/14/15/17/18/22）', offFont],
  ['offScaleRadius', '档外 border-radius 字面量（规范 10/14/16）', offRadius],
  ['radiusTokenScale', '越档圆角 token（--radius-* 只许 0/10/14/16/999）', radiusTok],
  ['overlongDur', '超限动效（>180ms）', overDur],
  ['offCurve', '过渡曲线/时长不合规（只许 ease-out；linear 仅进度条）', offCurve],
  ['offGridSpace', '离网间距（2px 网格外：padding/margin/gap 的奇数≥3，棘轮）', offSpace],
];

console.log('== 词汇表静态闸门（NemoTube 移植版 · ratchet：每类只许少、不许多）');
let fail = 0;
for (const [key, label, hits] of checks) {
  const base = BASELINE[key];
  const over = hits.length > base;
  if (over) fail = 1;
  console.log(`${over ? 'FAIL' : 'OK  '} ${label}: ${hits.length}（基线 ${base}）${hits.length < base ? '  ← 可下调基线' : ''}`);
  if (over || process.env.TOKENS_LINT_VERBOSE) {
    for (const h of hits.slice(0, 40)) console.log(`       ${h.where}: ${h.val || h.tok}  ${h.src}`);
    if (hits.length > 40) console.log(`       … 其余 ${hits.length - 40} 条`);
  }
}
console.log(fail ? 'TOKENS-LINT: FAIL（新增违规，归位后再提交）' : 'TOKENS-LINT: OK');
process.exit(fail);
