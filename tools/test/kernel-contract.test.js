#!/usr/bin/env node
// G3 · 内核契约四方比对闸门
//
// 四方：① docs/kernel-contract.json（机器真值） ② crates/nemo-kernel/src/contract.rs（crate 常量）
//       ③ 内核 op 调用点（src-tauri / kernel 内部 match op）  ④ 宿主分发（src-tauri/src/bridge.rs）
//
// M0 阶段：① ↔ ② 已绿；③ ④ 源码尚未落（M1）→ 本闸门**按设计报红**（M0 验收就要求 G3 会红）。
// 用法：node tools/test/kernel-contract.test.js        （退出码 0 绿 / 1 红）

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const jsonPath = path.join(ROOT, 'docs', 'kernel-contract.json');
const rsPath = path.join(ROOT, 'crates', 'nemo-kernel', 'src', 'contract.rs');
const cargoPath = path.join(ROOT, 'crates', 'nemo-kernel', 'Cargo.toml');
const bridgePath = path.join(ROOT, 'src-tauri', 'src', 'bridge.rs');

let failed = 0;
const ok = (m) => console.log(`  ok   ${m}`);
const bad = (m) => { failed++; console.log(`  FAIL ${m}`); };
const eq = (label, a, b) => {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A === B) ok(label); else bad(`${label}\n       json  = ${A}\n       crate = ${B}`);
};

if (!fs.existsSync(jsonPath) || !fs.existsSync(rsPath)) {
  console.error('missing docs/kernel-contract.json or crates/nemo-kernel/src/contract.rs');
  process.exit(1);
}
const spec = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const rs = fs.readFileSync(rsPath, 'utf8');

function strArrayConst(name) {
  const re = new RegExp(`pub const ${name}\\s*:\\s*\\[&str;\\s*\\d+\\]\\s*=\\s*\\[([\\s\\S]*?)\\];`);
  const m = rs.match(re);
  if (!m) return null;
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
}
function strConst(name) {
  const m = rs.match(new RegExp(`pub const ${name}\\s*:\\s*&str\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
}
function num(name) {
  const m = rs.match(new RegExp(`pub const ${name}\\s*:\\s*\\w+\\s*=\\s*([0-9_]+)`));
  return m ? Number(m[1].replace(/_/g, '')) : null;
}

console.log('G3 · kernel-contract 四方比对');

// ① ↔ ② 身份
eq('schema', spec.schema, strConst('SCHEMA'));
eq('contract', spec.contract, strConst('CONTRACT_VERSION'));
eq('revision', spec.revision, num('REVISION'));
{
  const cargo = fs.readFileSync(cargoPath, 'utf8');
  const v = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
  eq('crate_version (Cargo.toml)', spec.crate_version, v);
  const metaContract = (cargo.match(/\[package\.metadata\.kernel\][\s\S]*?contract\s*=\s*"([^"]+)"/) || [])[1];
  eq('package.metadata.kernel.contract', spec.contract, metaContract);
  const metaSchema = (cargo.match(/\[package\.metadata\.kernel\][\s\S]*?schema\s*=\s*"([^"]+)"/) || [])[1];
  eq('package.metadata.kernel.schema', spec.schema, metaSchema);
}

// ① ↔ ② 清单
eq('ops', spec.ops, strArrayConst('OPS'));
eq('events', spec.events, strArrayConst('EVENTS'));
eq('errors', spec.errors, strArrayConst('ERRORS'));
eq('media_spec.required', spec.media_spec.required, strArrayConst('MEDIA_SPEC_REQUIRED'));
eq('media_spec.optional', spec.media_spec.optional, strArrayConst('MEDIA_SPEC_OPTIONAL'));
eq('player_config', spec.player_config, strArrayConst('PLAYER_CONFIG'));
eq('mpv_options_allowlist', spec.mpv_options_allowlist, strArrayConst('MPV_OPTIONS_ALLOWLIST'));
eq('set_option_allowlist', spec.set_option_allowlist, strArrayConst('SET_OPTION_ALLOWLIST'));
eq('tombstones', spec.tombstones, strArrayConst('TOMBSTONES'));
eq('compat.consumer_range', spec.compat.consumer_range, strConst('COMPAT_CONSUMER_RANGE'));
eq('compat.major_parallel_releases', spec.compat.major_parallel_releases, num('COMPAT_MAJOR_PARALLEL_RELEASES'));
// limits 在 crate 里是 `pub const LIMITS: Limits = Limits { 字段: 值 }`
const limitsBlock = (rs.match(/pub const LIMITS\s*:\s*Limits\s*=\s*Limits\s*\{([\s\S]*?)\};/) || [])[1] || '';
for (const [k, v] of Object.entries(spec.limits)) {
  const m = limitsBlock.match(new RegExp(`${k}\\s*:\\s*([0-9_]+)`));
  eq(`limits.${k}`, v, m ? Number(m[1].replace(/_/g, '')) : null);
}

// 重复项自检
for (const [k, arr] of Object.entries({
  ops: spec.ops, events: spec.events, errors: spec.errors,
  mpv_options_allowlist: spec.mpv_options_allowlist, set_option_allowlist: spec.set_option_allowlist,
})) {
  if (new Set(arr).size !== arr.length) bad(`${k} has duplicates`); else ok(`${k} unique (${arr.length})`);
}

// ③ 调用点：src-tauri 落盘后检查每个 op 至少被 dispatch 一处引用
console.log('\n③ op 调用点');
const srcTauri = path.join(ROOT, 'src-tauri', 'src');
if (!fs.existsSync(srcTauri)) {
  bad('src-tauri/src 不存在（M1 待落）—— 调用点无法核对');
} else {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) files.push(p);
    }
  })(srcTauri);
  const blob = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const missing = spec.ops.filter((op) => !blob.includes(`"${op}"`));
  if (missing.length) bad(`未被 dispatch 引用的 op: ${missing.join(', ')}`); else ok(`10 op 均有调用点（${files.length} 文件）`);
}

// ④ 宿主分发：bridge.rs 必须把 8 个桥事件各自映射到域事件
console.log('\n④ 宿主分发（bridge.rs）');
if (!fs.existsSync(bridgePath)) {
  bad('src-tauri/src/bridge.rs 不存在（M1 待落）—— 宿主分发无法核对');
} else {
  const bridge = fs.readFileSync(bridgePath, 'utf8');
  const missing = spec.events.filter((ev) => !bridge.includes(ev));
  if (missing.length) bad(`bridge.rs 未出现的桥事件: ${missing.join(', ')}`); else ok('8 事件全部在 bridge.rs 出现');
}

console.log(`\n结果：${failed === 0 ? '绿（0 失败）' : `红（${failed} 项失败 / 待落）`}`);
process.exit(failed === 0 ? 0 : 1);
