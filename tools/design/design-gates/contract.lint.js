#!/usr/bin/env node
/* 设计闸门 · UI 契约闸门（docs/UI-CONTRACT.md §8 的 5 条可正则规则；见 docs/reviews/align-architect.md §5 / §8）
 *
 * 治什么病：壳层类名 / 弹层写法 / 图标名 / aria / 主题三轴写点——这些是「契约」，但写错没有编译错误：
 *   写错 .vbtn 不报错、自造 *-scrim 不报错、<Icon name="typo"> 渲染空白也不报错、组件里直写 dataset.* 也能跑。
 *   靠评审用眼睛看迟早漏，只能静态比对（注释剥掉后再判，与 icons.lint 同口径）。
 *
 * 5 条规则（契约 §8 原文）：
 *   1) Vrail.tsx 不含 `vbtn`；`vbtn` 只允许出现在含 `view-row` 的上下文
 *      → 扫描 web/src (.ts/.tsx/.css) + web/index.html；「上下文」= 命中行 ±3 行窗口（C-1；.view-row 联体分段 §2.2）。
 *   2) 带 `scrim` 的 `className` 只允许：`settings-scrim`、**无子面板的**纯遮罩 `scrim`、§4 登记的 `kbd-help-scrim`、
 *      §4 登记例外 ① `.ctx-menu`（气泡/右键菜单）的纯遮罩包装 `menu-scrim`（architect 2026-12-22 确认加白，
 *      契约 §8 规则 2 白名单同步补登记）。`scrim` 里只要有内容（子元素 / 子面板 / 文案）即违例（C-2）。
 *      `className={表达式}` 里的字符串字面量/模板静态段逐个核对；纯标识符（如 className={cls}）无法静态判，计入 NOTE。
 *   3) `<Icon name="X">` 的字面量 X ∈ icon-paths.gen.ts ∪ Icon.tsx 的 LOCAL_ICONS ∪ ALIASES（含过渡别名，如 alert→warn）。
 *      `name={expr}`：表达式里的字符串字面量逐个核对；纯标识符 / 成员表达式（如 name={it.icon}）由 TS 的
 *      `IconName` 类型兜底，这里只计数不判（NOTE 行给出数量）。
 *   4) 全仓代码里 `aria-modal` 出现数 = 0（契约 §4 / §7：不用 aria-modal；扫 web/src + index.html + src-tauri/src）。
 *   5) `dataset.skin` / `dataset.theme` / `dataset.layout` 只允许出现在 `web/src/store/store.tsx`（§6 写点唯一）。
 *
 * 棘轮：**首跑即硬卡 0**（2026-12-22）——5 条规则全部 0 命中，不设基线，任何新违例一律 FAIL。
 *   过程留档：首跑时规则 2 命中 1 处 `Dialogs.tsx:87` 的 `className="menu-scrim"`（§4 登记例外 ① `.ctx-menu`
 *   的纯遮罩包装，但 §8 规则 2 白名单当时只列了三个名）→ 按棘轮记 KNOWN；随后 architect 裁决**补进白名单**
 *   （§8 规则 2 + `SCRIM_OK` 加 `menu-scrim`），KNOWN 删空 → 回到全 0 硬卡。KNOWN 机制保留，但默认空表。
 *
 * 用法: node tools/design/design-gates/contract.lint.js     （scripts/verify.sh 第 6 步）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

/* 扫描范围 */
const WEB_DIRS = ['web/src'];
const WEB_FILES = ['web/index.html'];
const RS_DIRS = ['src-tauri/src'];

/* 规则 2 白名单（契约 §8 + §4）：settings-scrim / 纯 .scrim / .kbd-help-scrim / .ctx-menu 专用的 .menu-scrim
 * （`.kbd-help-scrim` 与 `.menu-scrim` 均为 architect 2026-12-22 裁决登记项，见 UI-CONTRACT §4 / §8） */
const SCRIM_OK = new Set(['settings-scrim', 'scrim', 'kbd-help-scrim', 'menu-scrim']);
/* 规则 5 写点唯一 */
const DATASET_WRITER = 'web/src/store/store.tsx';
/* 规则 1 的 Vrail 文件 */
const VRAIL_FILE = 'web/src/components/Vrail.tsx';

/* 已知违例（棘轮：只许降不许升；键 = `规则#|文件:行`，值 = 命中词）。
 * 2026-12-22 收尾：原 1 条 `2|web/src/components/Dialogs.tsx:87: 'menu-scrim'` 已随白名单裁决删除 → 空表 = 全 0 硬卡。 */
const KNOWN = {};

// ---------------------------------------------------------------------------
// 收集文件 + 剥注释
// ---------------------------------------------------------------------------
const walk = (dir, re) => {
  const out = [];
  for (const name of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, name.name);
    if (name.isDirectory()) out.push(...walk(rel, re));
    else if (re.test(name.name)) out.push(rel);
  }
  return out;
};
const webFiles = [...WEB_DIRS.flatMap((d) => walk(d, /\.(ts|tsx|css)$/)), ...WEB_FILES].sort();
const rsFiles = RS_DIRS.flatMap((d) => walk(d, /\.rs$/)).sort();

/** 剥注释（保持行号不变：非换行字符换成空格）。与 icons.lint 同口径，另加 .html 注释。 */
const stripComments = (s, ext) => {
  if (ext === '.html') s = s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  s = s.replace(/(^|[^:'"\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
  return s;
};
const cache = new Map();
const codeOf = (rel) => {
  if (!cache.has(rel)) cache.set(rel, stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'), path.extname(rel)));
  return cache.get(rel);
};
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

/** 从 `<` 位置起找完整开标签（跳过引号内与 `{…}` 内的 `>`，支持 `=>` 箭头函数）。 */
const findTag = (text, lt) => {
  const head = /^<([A-Za-z][\w.]*)/.exec(text.slice(lt));
  if (!head) return null;
  const tag = head[1];
  let i = lt + head[0].length;
  let depth = 0;
  let q = null;
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') { depth = Math.max(0, depth - 1); continue; }
    if (c === '>' && depth === 0) {
      const selfClosing = text[i - 1] === '/';
      return { tag, start: lt, end: i + 1, selfClosing, open: text.slice(lt, i + 1) };
    }
  }
  return null;
};

/** 找同名标签的闭合位置（用于「纯遮罩 .scrim 不得有子内容」）。 */
const findClose = (text, tag, from) => {
  let depth = 1;
  let i = from;
  const closeRe = new RegExp(`^</${tag.replace('.', '\\.')}\\s*>`);
  while (i < text.length) {
    const j = text.indexOf('<', i);
    if (j < 0) return null;
    if (text[j + 1] === '/') {
      const m = closeRe.exec(text.slice(j));
      if (m) {
        depth--;
        if (depth === 0) return { start: j, end: j + m[0].length };
        i = j + m[0].length;
        continue;
      }
      i = j + 1;
      continue;
    }
    const b = findTag(text, j);
    if (!b) { i = j + 1; continue; }
    if (b.tag === tag && !b.selfClosing) depth++;
    i = b.end;
  }
  return null;
};

const hits = [];
/* at = 命中的字符下标（自动换算行号） */
const add = (rule, rel, at, token, msg, text) => addLine(rule, rel, lineOf(text, at), token, msg, text);
const addLine = (rule, rel, line, token, msg, text) => {
  hits.push({ rule, where: `${rel}:${line}`, token, msg, src: text.split('\n')[line - 1].trim().slice(0, 96) });
};

// ---------------------------------------------------------------------------
// 规则 1：Vrail.tsx 不含 vbtn；vbtn 只允许出现在含 view-row 的上下文
// ---------------------------------------------------------------------------
for (const rel of webFiles) {
  const text = codeOf(rel);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/\bvbtn\b/g)) {
      if (rel === VRAIL_FILE) {
        addLine(1, rel, i + 1, 'vbtn', 'Vrail.tsx 不许出现 vbtn（C-1：图标键改 .iconbtn）', text);
        continue;
      }
      const ctx = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
      if (!/\bview-row\b/.test(ctx)) addLine(1, rel, i + 1, 'vbtn', 'vbtn 只允许出现在含 view-row 的上下文', text);
      void m;
    }
  });
}

// ---------------------------------------------------------------------------
// 规则 2：带 scrim 的 className 白名单（+ 纯 .scrim 不得有子内容）
// ---------------------------------------------------------------------------
const CLASS_ATTR = /\bclassName\s*=\s*/g;
let dynamicClass = 0;
for (const rel of webFiles) {
  if (rel.endsWith('.css')) continue;
  const text = codeOf(rel);
  for (const m of text.matchAll(CLASS_ATTR)) {
    const at = m.index + m[0].length;
    const ch = text[at];
    let raw = null; // 候选字符串（可多段：表达式里的每个字符串字面量 / 模板静态段）
    let end = at;
    if (ch === '"' || ch === "'") {
      const e = text.indexOf(ch, at + 1);
      if (e < 0) continue;
      raw = [text.slice(at + 1, e)];
      end = e + 1;
    } else if (ch === '{') {
      // 配对花括号（跳过引号 / 模板字符串）
      let i = at + 1;
      let depth = 1;
      let q = null;
      for (; i < text.length && depth > 0; i++) {
        const c = text[i];
        if (q) {
          if (c === '\\') { i++; continue; }
          if (c === q) q = null;
          continue;
        }
        if (c === '"' || c === "'" || c === '`') { q = c; continue; }
        if (c === '{') depth++;
        else if (c === '}') depth--;
      }
      const expr = text.slice(at + 1, i - 1);
      const lits = [...expr.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map(
        (x) => x[1] ?? x[2] ?? x[3] ?? ''
      );
      if (!lits.length) {
        if (expr.trim()) dynamicClass++;
        continue;
      }
      raw = lits;
      end = i;
    } else {
      continue;
    }
    // 拆 token：只关心含 scrim 的类名
    const tokens = new Set();
    for (const s of raw) {
      for (const t of s.split(/\s+/)) {
        const clean = t.replace(/^\$\{.*$/, '').replace(/[^A-Za-z0-9_-]/g, '');
        if (clean && /scrim/i.test(clean)) tokens.add(clean);
      }
    }
    for (const tok of tokens) {
      if (!SCRIM_OK.has(tok)) {
        add(2, rel, m.index, tok, `未登记的 scrim 类名 ${tok}（只许 settings-scrim / 纯 .scrim / .kbd-help-scrim）`, text);
        continue;
      }
      if (tok === 'scrim') {
        // 纯遮罩：不得有子元素 / 子面板 / 文案
        const lt = text.lastIndexOf('<', m.index);
        const tag = lt >= 0 ? findTag(text, lt) : null;
        if (!tag || tag.end < end) continue;
        if (tag.selfClosing) continue;
        const close = findClose(text, tag.tag, tag.end);
        const body = stripComments(text.slice(tag.end, close ? close.start : text.length), '.tsx');
        if (/\S/.test(body)) {
          add(2, rel, m.index, tok, '纯遮罩 .scrim 不得含子面板 / 子内容（带面板一律 .settings-scrim；C-2）', text);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 规则 3：<Icon name="X"> 的 X ∈ gen ∪ LOCAL_ICONS ∪ ALIASES
// ---------------------------------------------------------------------------
const GATE = 'tools/design/design-gates/contract.lint.js';
const genRel = 'web/src/components/icon-paths.gen.ts';
const iconRel = 'web/src/components/Icon.tsx';
const iconNames = { gen: [], local: [], alias: [] };
try {
  const genRaw = fs.readFileSync(path.join(ROOT, genRel), 'utf8');
  const g0 = genRaw.indexOf('export const ICON_PATHS');
  const g1 = genRaw.indexOf('} as const', g0);
  if (g0 < 0 || g1 < 0) throw new Error('找不到 export const ICON_PATHS { … } as const');
  iconNames.gen = [...genRaw.slice(g0, g1).matchAll(/^ {2}([A-Za-z_$][\w$]*)\s*:/gm)].map((x) => x[1]);

  const iconRaw = fs.readFileSync(path.join(ROOT, iconRel), 'utf8');
  const l0 = iconRaw.indexOf('const LOCAL_ICONS = {');
  const l1 = iconRaw.indexOf('\n}', l0); // 顶层 `}` 收尾（`} satisfies Record<string, ReactNode>;`）
  if (l0 < 0 || l1 < 0) throw new Error('找不到 const LOCAL_ICONS = { … } satisfies …');
  iconNames.local = [...iconRaw.slice(l0, l1).matchAll(/^ {2}([A-Za-z_$][\w$]*)\s*:/gm)].map((x) => x[1]);

  const a0 = iconRaw.indexOf('const ALIASES = {');
  const a1 = iconRaw.indexOf('} as const', a0);
  if (a0 < 0 || a1 < 0) throw new Error('找不到 const ALIASES = { … } as const');
  iconNames.alias = [...iconRaw.slice(a0, a1).matchAll(/^ {2}([A-Za-z_$][\w$]*)\s*:/gm)].map((x) => x[1]);
} catch (e) {
  console.error(`CONTRACT-LINT: 无法读取图标名集合（${genRel} / ${iconRel}）：${e.message}`);
  process.exit(2);
}
if (!iconNames.gen.length || !iconNames.local.length || !iconNames.alias.length) {
  console.error(
    `CONTRACT-LINT: 图标名集合解析为空（gen ${iconNames.gen.length} / local ${iconNames.local.length} / alias ${iconNames.alias.length}）—— 解析口径与文件结构不符，先修闸门`
  );
  process.exit(2);
}
const ICON_OK = new Set([...iconNames.gen, ...iconNames.local, ...iconNames.alias]);
let dynamicIcon = 0;
let literalIcon = 0;

for (const rel of webFiles) {
  if (!/\.(ts|tsx)$/.test(rel)) continue;
  const text = codeOf(rel);
  for (const m of text.matchAll(/<Icon(?=[\s/>])/g)) {
    const tag = findTag(text, m.index);
    if (!tag) continue;
    const nm = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\})(?=\s|\/?>)/.exec(tag.open);
    if (!nm) {
      add(3, rel, m.index, '(缺 name)', '`<Icon>` 缺少可静态核对的 name 字面量', text);
      continue;
    }
    if (nm[1] !== undefined || nm[2] !== undefined) {
      literalIcon++;
      const name = nm[1] ?? nm[2];
      if (!ICON_OK.has(name)) {
        add(3, rel, m.index, name, `未知图标名 "${name}"（不在 icon-paths.gen.ts / LOCAL_ICONS / ALIASES）`, text);
      }
      continue;
    }
    const expr = nm[3];
    // 先剔掉比较运算的右/左操作数（如 `kind === "sub"` 里的 "sub" 是 kind 的值、不是图标名），
    // 剩下字符串字面量才是「可能成为 name 的值」（三元 true/false 分支、?? 兜底等）。
    const exprNoCmp = expr
      .replace(/(?:===|!==|==|!=)\s*(["'])(?:(?!\1).)*\1/g, ' ')
      .replace(/(["'])(?:(?!\1).)*\1\s*(?:===|!==|==|!=)/g, ' ');
    const lits = [...exprNoCmp.matchAll(/(["'])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((x) => x[2]);
    if (!lits.length) { dynamicIcon++; continue; }
    for (const name of lits) {
      if (!ICON_OK.has(name)) {
        add(3, rel, m.index, name, `name 表达式里的未知图标名 "${name}"（不在 icon-paths.gen.ts / LOCAL_ICONS / ALIASES）`, text);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 规则 4：全仓代码里 aria-modal = 0
// ---------------------------------------------------------------------------
for (const rel of [...webFiles, ...rsFiles]) {
  const text = codeOf(rel);
  for (const m of text.matchAll(/aria-modal/g)) {
    add(4, rel, m.index, 'aria-modal', '不用 aria-modal（契约 §4 / §7：无焦点陷阱 / inert 就别声明模态）', text);
  }
}

// ---------------------------------------------------------------------------
// 规则 5：dataset.skin / dataset.theme / dataset.layout 只允许 store/store.tsx
// ---------------------------------------------------------------------------
for (const rel of webFiles) {
  if (rel === DATASET_WRITER || rel.endsWith('.css')) continue;
  const text = codeOf(rel);
  for (const m of text.matchAll(/dataset\s*(?:\.\s*(skin|theme|layout)\b|\[\s*['"](skin|theme|layout)['"]\s*\])/g)) {
    add(5, rel, m.index, `dataset.${m[1] ?? m[2]}`, 'dataset.skin/theme/layout 只允许出现在 store/store.tsx（§6 写点唯一）', text);
  }
}

// ---------------------------------------------------------------------------
// 汇总 + 棘轮
// ---------------------------------------------------------------------------
const RULES = [
  [1, 'Vrail.tsx 不用 vbtn；vbtn 仅限含 view-row 的上下文'],
  [2, '带 scrim 的 className 只用 settings-scrim / 纯 .scrim（无子内容）/ kbd-help-scrim / menu-scrim'],
  [3, '<Icon name="X"> 的 X ∈ icon-paths.gen.ts ∪ LOCAL_ICONS ∪ ALIASES'],
  [4, '全仓代码 aria-modal = 0'],
  [5, 'dataset.skin/theme/layout 只在 store/store.tsx'],
];

const fresh = [];
const known = [];
const seenKnown = new Set();
for (const h of hits) {
  const key = `${h.rule}|${h.where}`;
  if (KNOWN[key] === h.token) {
    known.push(h);
    seenKnown.add(key);
  } else {
    fresh.push(h);
  }
}
const staleKnown = Object.keys(KNOWN).filter((k) => !seenKnown.has(k));
const knownCount = (rule) => known.filter((h) => h.rule === rule).length;

console.log('== UI 契约闸门（NemoTube · docs/UI-CONTRACT.md §8 的 5 条可正则规则；首跑即硬卡 0，注释不计）');
console.log(`扫描 ${webFiles.length} 个前端文件（web/src 的 .ts/.tsx/.css + web/index.html）+ ${rsFiles.length} 个 Rust 文件（src-tauri/src，只查 aria-modal）`);
console.log(`图标名集合：gen ${iconNames.gen.length} ∪ LOCAL_ICONS ${iconNames.local.length} ∪ ALIASES ${iconNames.alias.length} = ${ICON_OK.size} 个合法名；<Icon> 字面量 ${literalIcon} 处、纯动态 ${dynamicIcon} 处`);
if (dynamicClass) console.log(`NOTE  className={…} 纯标识符表达式 ${dynamicClass} 处（无法静态核对类名，运行期由 DOM 快照/冒烟守）`);

let fail = 0;
for (const [id, label] of RULES) {
  const own = hits.filter((h) => h.rule === id);
  const f = fresh.filter((h) => h.rule === id);
  const k = knownCount(id);
  const stale = staleKnown.filter((s) => s.startsWith(`${id}|`)).length;
  const over = f.length > 0 || stale > 0;
  if (over) fail = 1;
  const detail = k ? `命中 ${own.length}（KNOWN 旧账 ${k}）` : `命中 ${own.length}`;
  console.log(`${over ? 'FAIL' : 'OK  '} 规则 ${id} ${label}: ${detail}`);
  for (const h of own) console.log(`       [${f.includes(h) ? '新增' : 'known'}] ${h.where}: ${h.token}  ${h.msg}`);
  for (const s of staleKnown.filter((x) => x.startsWith(`${id}|`))) {
    console.log(`       [stale] KNOWN 里的 ${s} 已不再命中（已改 / 行号漂移）→ 请删掉对应 KNOWN 行`);
  }
}
// KNOWN 里规则号不存在的孤儿条目（写错规则号 / 规则已删）也算失效
const orphanStale = staleKnown.filter((s) => !RULES.some(([id]) => s.startsWith(`${id}|`)));
for (const s of orphanStale) {
  console.log(`       [stale] KNOWN 里的 ${s} 规则号不存在 → 请删掉对应 KNOWN 行`);
}
if (orphanStale.length) fail = 1;

if (!fail) {
  const k = Object.keys(KNOWN).length;
  if (k) console.log(`CONTRACT-LINT: OK（无新增；KNOWN 旧账 ${k} 处，只许降不许升）`);
  else console.log('CONTRACT-LINT: OK（5 条规则全 0，硬卡）');
  process.exit(0);
}

console.log(`\nFAIL 契约违例：新增 ${fresh.length} 处${staleKnown.length ? `，KNOWN 失效 ${staleKnown.length} 条` : ''}`);
console.log('改法：先看 docs/UI-CONTRACT.md §2/§4/§6/§8 的规则原文；改契约要先改文档再同 PR 改码（闸门白名单一起动）。');
console.log('      确实要豁免 → 先让 architect 在契约 §8 登记，再改本文件白名单/KNOWN（别只改闸门）。');
console.log('CONTRACT-LINT: FAIL');
process.exit(1);
