#!/usr/bin/env node
// IPC 契约闸门（IPC.md 维护责任：加/改命令 = 改本文 + web/src/core/ipc.ts + src-tauri/src/commands.rs + 本文件，四处缺一不可）
//
// 检查：① docs/IPC.md §2 的 37 命令 ↔ ② src-tauri/src/commands.rs 的 fn ↔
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
console.log('IPC 契约闸门 · 37 命令 / 12 错误码 / 7 事件');
if (commands.length !== 37) bad(`IPC.md 命令数 = ${commands.length}（应 37）`);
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
  else ok(`commands.rs 37 条命令函数齐`);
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
    else ok('lib.rs invoke_handler 37 条齐');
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
  else ok('web/src/core/ipc.ts 37 条齐');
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
  // Rust 侧至少把 7 个事件名都用到（emit）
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
    if (missing.length) bad(`src-tauri/src 未 emit 的事件: ${missing.join(', ')}`);
    else ok('src-tauri/src 7 事件均被 emit');
  }
}

console.log(`\n结果：${failed === 0 ? '绿（0 失败）' : `红（${failed} 项失败）`}`);
process.exit(failed === 0 ? 0 : 1);
