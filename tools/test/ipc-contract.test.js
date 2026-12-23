#!/usr/bin/env node
// IPC 契约闸门（IPC.md 维护责任：加/改命令 = 改本文 + web/src/core/ipc.ts + src-tauri/src/commands.rs + 本文件，四处缺一不可）
//
// 检查：① docs/IPC.md §2 的 86 命令 ↔ ② src-tauri/src/commands.rs 的 fn ↔
//       ③ src-tauri/src/lib.rs 的 invoke_handler ↔ ④ web/src/core/ipc.ts 的调用点
//       ⑤ 12 错误码 ↔ errors.ts / error.rs ⑥ 7 个 yt-* 事件 ↔ events.ts，且 events.ts 不得出现 kernel:
// 用法：node tools/test/ipc-contract.test.js   （退出码 0 绿 / 1 红）

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
let failed = 0;
const ok = (m) => console.log(`  ok   ${m}`);
const bad = (m) => {
  failed++;
  console.log(`  FAIL ${m}`);
};

function read(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    return null;
  }
}

const ipcMd = read(path.join(ROOT, 'docs', 'IPC.md'));
if (!ipcMd) {
  console.error('missing docs/IPC.md');
  process.exit(1);
}

// ① 命令：§2 表里 `| N | \`yt_xxx\` |`
const commands = [];
for (const line of ipcMd.split('\n')) {
  const m = line.match(/^\|\s*\d+\s*\|\s*`(yt_[a-z_]+)`\s*\|/);
  if (m) commands.push(m[1]);
}
console.log('IPC 契约闸门 · 86 命令 / 12 错误码 / 7 事件');
if (commands.length !== 86) bad(`IPC.md 命令数 = ${commands.length}（应 86）`);
else ok(`IPC.md 命令 ${commands.length} 条`);
if (new Set(commands).size !== commands.length) bad('IPC.md 命令有重复');

// ② commands.rs
const commandsRs = read(path.join(ROOT, 'src-tauri', 'src', 'commands.rs'));
if (!commandsRs) {
  bad('src-tauri/src/commands.rs 不存在');
} else {
  const fns = new Set();
  for (const m of commandsRs.matchAll(/fn\s+(yt_[a-z_]+)\s*\(/g)) fns.add(m[1]);
  const missing = commands.filter((c) => !fns.has(c));
  if (missing.length) bad(`commands.rs 缺命令: ${missing.join(', ')}`);
  else ok(`commands.rs 81 条命令函数齐`);
  const extra = [...fns].filter((f) => !commands.includes(f));
  if (extra.length) bad(`commands.rs 有 IPC.md 没有的命令: ${extra.join(', ')}`);
}

// ③ lib.rs invoke_handler
const libRs = read(path.join(ROOT, 'src-tauri', 'src', 'lib.rs'));
if (!libRs) {
  bad('src-tauri/src/lib.rs 不存在');
} else {
  const m = libRs.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  if (!m) bad('lib.rs 找不到 generate_handler![…]');
  else {
    const listed = new Set([...m[1].matchAll(/(yt_[a-z_]+)/g)].map((x) => x[1]));
    const missing = commands.filter((c) => !listed.has(c));
    if (missing.length) bad(`lib.rs invoke_handler 缺: ${missing.join(', ')}`);
    else ok('lib.rs invoke_handler 86 条齐');
    const extra = [...listed].filter((x) => !commands.includes(x));
    if (extra.length) bad(`lib.rs invoke_handler 多出: ${extra.join(', ')}`);
  }
}

// ④ web/src/core/ipc.ts
const ipcTs = read(path.join(ROOT, 'web', 'src', 'core', 'ipc.ts'));
if (!ipcTs) {
  bad('web/src/core/ipc.ts 不存在');
} else {
  const missing = commands.filter((c) => !new RegExp(`(['"\`])${c}\\1`).test(ipcTs));
  if (missing.length) bad(`ipc.ts 缺命令: ${missing.join(', ')}`);
  else ok('web/src/core/ipc.ts 86 条齐');
  // 反查：ipc.ts 里 invoke 调用用到的 yt_ 名必须在 IPC.md
  const used = new Set([...ipcTs.matchAll(/['"`](yt_[a-z_]+)['"`]/g)].map((x) => x[1]));
  const extra = [...used].filter((c) => !commands.includes(c));
  if (extra.length) bad(`ipc.ts 有 IPC.md 没有的命令: ${extra.join(', ')}`);
}

// ⑤ 错误码 12
const codes = [];
{
  let inTable = false;
  for (const line of ipcMd.split('\n')) {
    if (line.startsWith('### 4.1')) inTable = true;
    else if (inTable && line.startsWith('### 4.2')) break;
    if (inTable) {
      const m = line.match(/^\|\s*\d+\s*\|\s*`([A-Z][A-Z_]+)`\s*\|/);
      if (m) codes.push(m[1]);
    }
  }
}
if (codes.length !== 12) bad(`IPC.md 错误码 = ${codes.length}（应 12）`);
else ok(`IPC.md 错误码 12 条`);
{
  const errorsTs = read(path.join(ROOT, 'web', 'src', 'core', 'errors.ts'));
  if (!errorsTs) bad('web/src/core/errors.ts 不存在');
  else {
    const missing = codes.filter((c) => !errorsTs.includes(c));
    if (missing.length) bad(`errors.ts 缺码: ${missing.join(', ')}`);
    else ok('errors.ts 12 码齐');
  }
  const errorRs = read(path.join(ROOT, 'src-tauri', 'src', 'error.rs'));
  if (!errorRs) bad('src-tauri/src/error.rs 不存在');
  else {
    const missing = codes.filter((c) => !errorRs.includes(c));
    if (missing.length) bad(`error.rs 缺码: ${missing.join(', ')}`);
    else ok('error.rs 12 码齐');
  }
}

// ⑥ 事件 7
const events = [];
{
  let inSec = false;
  for (const line of ipcMd.split('\n')) {
    if (line.startsWith('## 5.')) inSec = true;
    else if (inSec && line.startsWith('## 6.')) break;
    if (inSec) {
      const m = line.match(/^\|\s*`(yt-[a-z-]+)`\s*\|/);
      if (m) events.push(m[1]);
    }
  }
}
if (events.length !== 7) bad(`IPC.md 事件 = ${events.length}（应 7）`);
else ok('IPC.md 事件 7 条');
{
  const eventsTs = read(path.join(ROOT, 'web', 'src', 'core', 'events.ts'));
  if (!eventsTs) bad('web/src/core/events.ts 不存在');
  else {
    const missing = events.filter((e) => !eventsTs.includes(e));
    if (missing.length) bad(`events.ts 缺事件: ${missing.join(', ')}`);
    else ok('events.ts 7 事件齐');
    if (eventsTs.includes('kernel:')) bad('events.ts 出现 kernel:（前端不得订阅内核桥事件）');
    else ok('events.ts 不出现 kernel:');
  }
  // Rust 侧事件名登记：7 个 `yt-*` 字面量都必须出现（是否真有 emit 调用见 ⑦.5；yt-skip 是 M1 白名单）
  const srcDir = path.join(ROOT, 'src-tauri', 'src');
  let blob = '';
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) blob += '\n' + read(p);
    }
  })(srcDir);
  if (!blob) bad('src-tauri/src 为空');
  else {
    const missing = events.filter((e) => !blob.includes(`"${e}"`));
    if (missing.length) bad(`src-tauri/src 未出现的事件名: ${missing.join(', ')}`);
    else ok('src-tauri/src 7 个事件名均登记（emit 调用核查见 ⑦.5）');
  }
}

// ─────────────────────────────────────────────────────────────────────────
// ⑦ 契约面加固（ADR-001 · 2026-12-22）
//    ⑦.1 invoke 入参键名：IPC.md §2 入参列 ↔ commands.rs 形参 ↔ ipc.ts invoke 实参
//    ⑦.2 事件载荷键名：IPC.md §5 载荷列 ↔ bridge.rs 各 emit 函数 / 其它文件的 inline json!
//    ⑦.3 内核码 → 域码：IPC.md §4.2 ↔ bridge.rs::map_kernel_error（经 events.rs::code() → error.rs 常量）
//    ⑦.4 信封形状：error.rs 必须产出 {"ok":true,"value":…} / {"ok":false,"error":{…}}
//    ⑦.5 7 事件 emit 核查：常量 + 真有 emit 调用（yt-skip = M1 白名单：仅登记契约名）
// 只验契约面（键名 / 字面量 / 集合），不验行号与实现细节。
// ─────────────────────────────────────────────────────────────────────────
console.log('\n⑦ 契约面加固（键名 / 载荷 / 映射 / 信封 / emit）');

// —— 通用小工具 ——
// 按未转义的 | 切 markdown 表行（单元格内 \| 是字面竖线）
function splitMdRow(line) {
  const cells = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (ch === '|') { cells.push(cur); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur);
  return cells.slice(1, -1).map((s) => s.trim());
}
// 取第一个平衡 {...} 的内容（字符串里的 { } 不计）
function innerOfFirstBraces(s) {
  const i = s.indexOf('{');
  if (i < 0) return null;
  let d = 0, q = false;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (ch === '"') { q = !q; continue; }
    if (q) continue;
    if (ch === '{') d++;
    else if (ch === '}') { d--; if (d === 0) return s.slice(i + 1, j); }
  }
  return null;
}
// 顶层切分（不切括号/引号内的逗号；`->` 的 > 不算尖括号闭合）
function splitTop(s, seps = ',') {
  const out = [];
  let cur = '', d = 0, q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') { q = !q; cur += ch; continue; }
    if (!q) {
      if (ch === '>' && s[i - 1] === '-') { cur += ch; continue; }
      if ('{[(<'.includes(ch)) d++;
      else if ('}])>'.includes(ch)) d--;
      else if (d === 0 && seps.includes(ch)) { out.push(cur); cur = ''; continue; }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
// 对象字面量 / 类型字面量的顶层 key（`k:` / `k?:` / TS 简写 `k` → {key, optional}）
function keysOfObjContent(content) {
  const out = [];
  for (const item of splitTop(content, ',;')) {
    const m = item.match(/^"?([a-z_][a-z0-9_]*)"?(\?)?\s*(?::|$)/);
    if (m) out.push({ key: m[1], optional: !!m[2] });
  }
  return out;
}
function sortedJson(a) { return JSON.stringify([...a].sort()); }
function readTreeRs(dir) {
  let blob = '';
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) blob += '\n' + read(p);
    }
  })(dir);
  return blob;
}

// —— ⑦.1 invoke 入参键名 ——
{
  // ① docs/IPC.md §2 入参列
  const ipcParams = new Map();
  for (const line of ipcMd.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = splitMdRow(line);
    if (cells.length < 4) continue;
    const cm = (cells[1] || '').match(/^`(yt_[a-z_]+)`$/);
    if (!cm) continue;
    const inner = innerOfFirstBraces((cells[2] || '').replace(/\*\*/g, ''));
    ipcParams.set(cm[1], inner == null ? [] : keysOfObjContent(inner).map((k) => k.key));
  }
  if (ipcParams.size !== 86) bad(`⑦.1 IPC.md §2 入参列解析到 ${ipcParams.size} 条命令（应 86）`);

  // ② commands.rs 形参名（跳过 State 注入参数）
  const rsParams = new Map();
  if (commandsRs) {
    const re = /fn\s+(yt_[a-z_]+)\s*\(/g;
    let m;
    while ((m = re.exec(commandsRs))) {
      let i = re.lastIndex, d = 1;
      for (; i < commandsRs.length && d > 0; i++) {
        if (commandsRs[i] === '(') d++;
        else if (commandsRs[i] === ')') d--;
      }
      const inner = commandsRs.slice(re.lastIndex, i - 1);
      const names = [];
      for (const part of splitTop(inner, ',')) {
        const mm = part.match(/^([a-z_][a-z0-9_]*)\s*:\s*([\s\S]+)$/);
        if (!mm) continue;
        if (/^_?state$/.test(mm[1]) || /^State\s*</.test(mm[2])) continue;
        names.push(mm[1]);
      }
      rsParams.set(m[1], names);
    }
  }
  const mismRs = [];
  for (const c of commands) {
    if (sortedJson(rsParams.get(c) || []) !== sortedJson(ipcParams.get(c) || [])) {
      mismRs.push(`${c}: IPC.md=${sortedJson(ipcParams.get(c) || [])} commands.rs=${sortedJson(rsParams.get(c) || [])}`);
    }
  }
  if (mismRs.length) bad(`⑦.1 commands.rs 形参名 ≠ IPC.md §2 入参键名:\n       ${mismRs.join('\n       ')}`);
  else ok('⑦.1 commands.rs 86 条命令形参名 = IPC.md §2 入参键名');

  // ③ ipc.ts invoke 实参键名（字面量对象直接取键；`{...args}` 解析形参类型）
  const typesTs = read(path.join(ROOT, 'web', 'src', 'core', 'types.ts')) || '';
  function typeKeys(typeStr) {
    const t = typeStr.trim();
    if (t.startsWith('{')) {
      const inner = innerOfFirstBraces(t);
      return inner == null ? null : keysOfObjContent(inner).map((k) => k.key);
    }
    const nm = t.match(/^([A-Za-z_]\w*)$/);
    if (!nm) return null;
    const decl = typesTs.match(new RegExp(`(?:interface|type)\\s+${nm[1]}\\b[^{]*\\{([\\s\\S]*?)\\}`));
    return decl ? keysOfObjContent(decl[1]).map((k) => k.key) : null;
  }
  function resolveSpreadArgs(varName) {
    // 找包住该调用的 export function 及其形参类型
    const before = ipcTs.slice(0, spreadIndex);
    const fns = [...before.matchAll(/(?:export\s+)?function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/g)];
    if (!fns.length) return null;
    const fn = fns[fns.length - 1];
    for (const part of splitTop(fn[1], ',')) {
      const pm = part.match(/^([A-Za-z_$][\w$]*)\??\s*:\s*([\s\S]+)$/);
      if (pm && pm[1] === varName) return typeKeys(pm[2]);
    }
    return null;
  }
  const tsArgs = new Map();
  let spreadIndex = 0;
  {
    const re = /call<[\s\S]{0,120}?>\(\s*"(yt_[a-z_]+)"/g;
    let m;
    while ((m = re.exec(ipcTs))) {
      const cmd = m[1];
      // m[0] 已含命令字面量的闭合引号
      let i = m.index + m[0].length;
      while (i < ipcTs.length && /\s/.test(ipcTs[i])) i++;
      if (ipcTs[i] === ')') { tsArgs.set(cmd, []); continue; }
      if (ipcTs[i] !== ',') { tsArgs.set(cmd, null); continue; }
      i++;
      while (i < ipcTs.length && /\s/.test(ipcTs[i])) i++;
      if (ipcTs[i] !== '{') { tsArgs.set(cmd, null); continue; }
      let d = 0, j = i;
      for (; j < ipcTs.length; j++) {
        if (ipcTs[j] === '{') d++;
        else if (ipcTs[j] === '}') { d--; if (d === 0) break; }
      }
      const inner = ipcTs.slice(i + 1, j);
      if (/^\s*\.\.\./.test(inner)) {
        const sm = inner.match(/\.\.\.\s*(?:\(\s*([A-Za-z_$][\w$]*)[^)]*\)|([A-Za-z_$][\w$]*))/);
        spreadIndex = m.index;
        tsArgs.set(cmd, sm ? resolveSpreadArgs(sm[1] || sm[2]) : null);
      } else {
        tsArgs.set(cmd, keysOfObjContent(inner).map((k) => k.key));
      }
    }
  }
  const mismTs = [];
  const unresolved = [];
  for (const c of commands) {
    const k = tsArgs.get(c);
    if (k == null) { unresolved.push(c); continue; }
    if (sortedJson(k) !== sortedJson(ipcParams.get(c) || [])) {
      mismTs.push(`${c}: ipc.ts=${sortedJson(k)} IPC.md=${sortedJson(ipcParams.get(c) || [])}`);
    }
  }
  if (mismTs.length) bad(`⑦.1 ipc.ts invoke 实参键名 ≠ IPC.md §2 入参键名:\n       ${mismTs.join('\n       ')}`);
  else ok(`⑦.1 ipc.ts invoke 实参键名 = IPC.md §2 入参键名（静态解析 ${commands.length - unresolved.length}/${commands.length}）`);
  if (unresolved.length) console.log(`  note ⑦.1 未静态解析（不判红）: ${unresolved.join(', ')}`);
}

// —— ⑦.2 事件载荷键名 ——
{
  const payloadSpec = new Map(); // yt-* → { required:Set, optional:Set }
  {
    let inSec = false;
    for (const line of ipcMd.split('\n')) {
      if (line.startsWith('## 5.')) inSec = true;
      else if (inSec && line.startsWith('## 6.')) break;
      if (!inSec || !line.startsWith('|')) continue;
      const cells = splitMdRow(line);
      if (cells.length < 2) continue;
      const em = (cells[0] || '').match(/^`(yt-[a-z-]+)`$/);
      if (!em) continue;
      const inner = innerOfFirstBraces(cells[1] || '');
      const ks = inner == null ? [] : keysOfObjContent(inner);
      payloadSpec.set(em[1], {
        required: new Set(ks.filter((x) => !x.optional).map((x) => x.key)),
        optional: new Set(ks.filter((x) => x.optional).map((x) => x.key)),
      });
    }
  }
  if (payloadSpec.size !== 7) bad(`⑦.2 IPC.md §5 载荷解析到 ${payloadSpec.size} 个事件（应 7）`);

  const bridge = read(path.join(ROOT, 'src-tauri', 'src', 'bridge.rs')) || '';
  const constToEvent = new Map();
  const eventToConst = new Map();
  for (const m of bridge.matchAll(/pub\s+const\s+(EV_[A-Z_]+)\s*:\s*&str\s*=\s*"(yt-[a-z-]+)"/g)) {
    constToEvent.set(m[1], m[2]);
    eventToConst.set(m[2], m[1]);
  }
  const allRs = readTreeRs(path.join(ROOT, 'src-tauri', 'src'));
  let payloadChecks = 0;
  const payloadFailBefore = failed;
  function checkKeys(events, keys, site) {
    payloadChecks++;
    const allowed = new Set();
    for (const event of events) {
      const spec2 = payloadSpec.get(event);
      if (!spec2) { bad(`⑦.2 事件 ${event} 不在 IPC.md §5（${site}）`); return; }
      for (const k of spec2.required) allowed.add(k);
      for (const k of spec2.optional) allowed.add(k);
      const missing = [...spec2.required].filter((k) => !keys.has(k));
      if (missing.length) bad(`⑦.2 ${event} 载荷缺必填键: ${missing.join(', ')}（${site}）`);
    }
    const extra = [...keys].filter((k) => !allowed.has(k));
    if (extra.length) bad(`⑦.2 ${events.join('+')} 载荷出现 IPC.md §5 未声明的键: ${extra.join(', ')}（${site}）`);
  }
  // (a) bridge.rs：按「emit 了某事件的函数」整函数取键（json! 键 + payload["k"] 赋值）
  function topLevelFns(src) {
    const out = [];
    const re = /^(?:pub\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(/gm;
    let m;
    while ((m = re.exec(src))) {
      const brace = src.indexOf('{', re.lastIndex);
      if (brace < 0) continue;
      let d = 0, i = brace;
      for (; i < src.length; i++) {
        if (src[i] === '{') d++;
        else if (src[i] === '}') { d--; if (d === 0) break; }
      }
      out.push({ name: m[1], body: src.slice(brace, i + 1) });
    }
    return out;
  }
  const bridgeEventsChecked = new Set();
  for (const fn of topLevelFns(bridge)) {
    // 该函数 emit 了哪些事件（一个函数可 emit 多个，如 on_load_failed = yt-error + yt-play-state）
    const evs = [];
    for (const [cn, en] of constToEvent) {
      if (new RegExp(`emit\\s*\\([^;]{0,120}\\b${cn}\\b`).test(fn.body)) evs.push(en);
    }
    if (!evs.length) {
      for (const en of payloadSpec.keys()) {
        if (new RegExp(`emit\\s*\\([^;]{0,120}"${en}"`).test(fn.body)) evs.push(en);
      }
    }
    if (!evs.length) continue;
    const keys = new Set();
    for (const m of fn.body.matchAll(/"([a-z_][a-z0-9_]*)"\s*:/g)) keys.add(m[1]);
    for (const m of fn.body.matchAll(/\[\s*"([a-z_][a-z0-9_]*)"\s*\]\s*=/g)) keys.add(m[1]);
    checkKeys(evs, keys, `bridge.rs::${fn.name}`);
    for (const e of evs) bridgeEventsChecked.add(e);
  }
  // (b) 其它文件：只查 emit(EV_X, json!({...})) 的 inline 载荷
  for (const m of allRs.matchAll(/emit\s*\(\s*(?:&?[\w:.]+\s*,\s*)?(?:[\w:]+::)?(EV_[A-Z_]+|"yt-[a-z-]+")\s*,\s*json!\(\s*\{([\s\S]{0,600}?)\}\s*\)\s*\)/g)) {
    const raw = m[1];
    const ev = constToEvent.get(raw) || raw.replace(/"/g, '');
    const keys = new Set(keysOfObjContent(m[2]).map((k) => k.key));
    checkKeys([ev], keys, 'inline json!');
    bridgeEventsChecked.add(ev);
  }
  if (failed === payloadFailBefore) {
    ok(`⑦.2 事件载荷键名 ⊆ IPC.md §5 声明、必填键齐（核查 ${payloadChecks} 处 emit 站点，覆盖 ${bridgeEventsChecked.size}/7 事件）`);
  }
  const unchecked = [...payloadSpec.keys()].filter((e) => !bridgeEventsChecked.has(e));
  if (unchecked.length) console.log(`  note ⑦.2 载荷为变量、未能静态核查的事件（不判红）: ${unchecked.join(', ')}`);
}

// —— ⑦.3 内核码 → 域码映射（IPC.md §4.2 ↔ bridge.rs::map_kernel_error）——
{
  const errorRs = read(path.join(ROOT, 'src-tauri', 'src', 'error.rs')) || '';
  const kernelMapSpec = new Map(); // 内核码 → {kind:'code', code} | {kind:'classify'}
  {
    let inSec = false;
    for (const line of ipcMd.split('\n')) {
      if (line.startsWith('### 4.2')) inSec = true;
      else if (inSec && line.startsWith('---')) break;
      if (!inSec || !line.startsWith('|')) continue;
      const cells = splitMdRow(line);
      if (cells.length < 2) continue;
      const km = (cells[0] || '').match(/^`([A-Z_]+)`$/);
      if (!km) continue;
      if (cells[1].includes('classify_stderr')) kernelMapSpec.set(km[1], { kind: 'classify' });
      else {
        const dm = cells[1].match(/`([A-Z_]+)`/);
        kernelMapSpec.set(km[1], { kind: 'code', code: dm ? dm[1] : null });
      }
    }
  }
  if (kernelMapSpec.size !== 4) bad(`⑦.3 IPC.md §4.2 解析到 ${kernelMapSpec.size} 条映射（应 4）`);

  const eventsRs = read(path.join(ROOT, 'crates', 'nemo-kernel', 'src', 'events.rs')) || '';
  const variantToCode = new Map();
  for (const m of eventsRs.matchAll(/KernelError::(\w+)\s*=>\s*"([A-Z_]+)"/g)) variantToCode.set(m[1], m[2]);

  const constMap = new Map(); // codes::NAME → "CODE"
  for (const m of (errorRs || '').matchAll(/pub\s+const\s+(\w+)\s*:\s*&str\s*=\s*"([A-Z_]+)"/g)) constMap.set(m[1], m[2]);

  const bridge = read(path.join(ROOT, 'src-tauri', 'src', 'bridge.rs')) || '';
  function fnBody(src, name) {
    const i = src.search(new RegExp(`fn\\s+${name}\\b`));
    if (i < 0) return null;
    const open = src.indexOf('{', i);
    if (open < 0) return null;
    let d = 0;
    for (let j = open; j < src.length; j++) {
      if (src[j] === '{') d++;
      else if (src[j] === '}') { d--; if (d === 0) return src.slice(open, j + 1); }
    }
    return null;
  }
  const mk = fnBody(bridge, 'map_kernel_error');
  if (!mk) bad('⑦.3 bridge.rs 找不到 map_kernel_error');
  else {
    const armRe = /KernelError::(\w+)\s*=>/g;
    const starts = [];
    let am;
    while ((am = armRe.exec(mk))) starts.push({ variant: am[1], at: am.index, bodyStart: am.index + am[0].length });
    const arms = new Map();
    for (let k = 0; k < starts.length; k++) {
      arms.set(starts[k].variant, mk.slice(starts[k].bodyStart, k + 1 < starts.length ? starts[k + 1].at : mk.length));
    }
    const badArms = [];
    for (const [variant, kcode] of variantToCode) {
      const spec2 = kernelMapSpec.get(kcode);
      const seg = arms.get(variant);
      if (!spec2) { badArms.push(`${variant}（${kcode}）: IPC.md §4.2 无此内核码`); continue; }
      if (seg == null) { badArms.push(`${variant}: map_kernel_error 无此分支`); continue; }
      if (spec2.kind === 'classify') {
        if (!seg.includes('classify_stderr')) badArms.push(`${variant}（${kcode}）: 应按 §4.2 走 classify_stderr`);
        continue;
      }
      const cm = seg.match(/codes::([A-Z_]+)/);
      let got = null;
      if (cm) got = constMap.get(cm[1]) || null;
      else {
        const lm = seg.match(/"([A-Z_]+)"/);
        got = lm ? lm[1] : null;
      }
      if (got !== spec2.code) badArms.push(`${variant}（${kcode}）→ ${got || '?'}（应 ${spec2.code}）`);
    }
    if (arms.size !== 4) badArms.push(`map_kernel_error 分支数 = ${arms.size}（应 4）`);
    if (badArms.length) bad(`⑦.3 内核码 → 域码映射 ≠ IPC.md §4.2:\n       ${badArms.join('\n       ')}`);
    else ok('⑦.3 map_kernel_error 4 分支 = IPC.md §4.2（3 直映 + LoadFailed→classify_stderr）');
  }
}

// —— ⑦.4 信封形状（error.rs：{"ok":true,"value":…} / {"ok":false,"error":{…}}）——
{
  const errorRs = read(path.join(ROOT, 'src-tauri', 'src', 'error.rs')) || '';
  // 必须落在 json!(…) 宏里（error.rs 的文档注释也写着 {"ok": true, …}，不能靠注释蒙混过关）
  const okShape = /json!\(\s*\{\s*"ok"\s*:\s*true[\s\S]{0,40}?"value"/.test(errorRs);
  const errShape = /json!\(\s*\{\s*"ok"\s*:\s*false[\s\S]{0,40}?"error"/.test(errorRs);
  if (!okShape) bad('⑦.4 error.rs 找不到 {"ok":true,"value":…} 成功信封');
  if (!errShape) bad('⑦.4 error.rs 找不到 {"ok":false,"error":…} 失败信封');
  if (okShape && errShape) ok('⑦.4 error.rs 信封形状 = {"ok":true,"value"} / {"ok":false,"error"}');
  if (/"success"\s*:/.test(errorRs || '')) bad('⑦.4 error.rs 出现 "success" 键（信封契约是 "ok"）');
  const ipcTsOk = /typeof[\s\S]{0,80}\.ok\s*===\s*["']boolean["']/.test(ipcTs);
  if (!ipcTsOk) bad('⑦.4 ipc.ts 未按 "ok" 布尔判别信封（契约：{ok:true,value} | {ok:false,error}）');
  else ok('⑦.4 ipc.ts 按 ok 布尔判别信封');
}

// —— ⑦.5 7 事件 emit 核查（常量 + 真有 emit 调用；yt-skip = M1 白名单）——
{
  // yt-skip：契约名已登记（bridge.rs 常量 EV_SKIP），但 SponsorBlock 跳段由前端本地完成
  // （yt-time-pos → dispatch({type:"skip"}) 出 toast），Rust 从不 emit，故永久白名单。
  // 这是有意的：闸门要求「其余 6 个事件必须真有 emit 调用」，yt-skip 必须在列表里并附理由。
  const deferredEmit = new Map([['yt-skip', '前端本地 dispatch（SponsorBlock 跳段在 store.tsx maybeSkip 处理），Rust 侧不 emit']]);
  const bridge = read(path.join(ROOT, 'src-tauri', 'src', 'bridge.rs')) || '';
  const constOf = new Map();
  for (const m of bridge.matchAll(/pub\s+const\s+(EV_[A-Z_]+)\s*:\s*&str\s*=\s*"(yt-[a-z-]+)"/g)) constOf.set(m[2], m[1]);
  const allRs = readTreeRs(path.join(ROOT, 'src-tauri', 'src'));
  const notEmitted = [];
  let deferredNote = [];
  for (const ev of events) {
    const cn = constOf.get(ev);
    let emitted = false;
    if (cn) {
      emitted = new RegExp(`emit\\s*\\([^;]{0,120}\\b${cn}\\b`).test(allRs)
        || new RegExp(`\\.emit\\(\\s*${cn}\\b`).test(allRs);
    }
    if (!emitted) emitted = new RegExp(`emit\\s*\\([^;]{0,120}"${ev}"`).test(allRs);
    if (emitted) continue;
    if (deferredEmit.has(ev) && cn) { deferredNote.push(`${ev}（${deferredEmit.get(ev)}）`); continue; }
    notEmitted.push(ev);
  }
  if (notEmitted.length) bad(`⑦.5 无 emit 调用且不在白名单的事件: ${notEmitted.join(', ')}`);
  else ok(`⑦.5 事件 emit 核查：${events.length - deferredNote.length} 个真有 emit 调用` + (deferredNote.length ? `；白名单 ${deferredNote.join('；')}` : ''));
}

console.log(`\n结果：${failed === 0 ? '绿（0 失败）' : `红（${failed} 项失败）`}`);
process.exit(failed === 0 ? 0 : 1);
