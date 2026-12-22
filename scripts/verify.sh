#!/usr/bin/env bash
# verify.sh — M1 一键验收（单测 + 两道闸门 + 前端构建）
# 用法：scripts/verify.sh
#
# 退出码：0 = 全绿；非 0 = 有失败项。任何一步失败都会让本脚本变红（不再用 `| tail` 吞 `$?`）。
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$PATH"
cd "$ROOT"
fail=0
step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
check() { # check <label> <cmd...>
  local label="$1"; shift
  "$@"; local rc=$?
  if [ $rc -eq 0 ]; then printf '  ✅ %s\n' "$label"; else printf '  ❌ %s (exit %d)\n' "$label" "$rc"; fail=1; fi
}

# run_cargo_test <label> <cargo args...>
# 捕获输出 → 看真实退出码（不靠 tail / PIPESTATUS 猜）→ 原样显示每段的
# `Running` / `Doc-tests` / `test result:`（含真实 passed 数）；失败时贴末 20 行。
run_cargo_test() {
  local label="$1"; shift
  local out rc
  out="$(cargo "$@" 2>&1)"; rc=$?
  printf '%s\n' "$out" | grep -E '^[[:space:]]*(Running|Doc-tests|test result:)' | sed 's/^/  /'
  if [ "$rc" -eq 0 ] && printf '%s\n' "$out" | grep -q 'test result: ok'; then
    printf '  ✅ %s\n' "$label"
  else
    printf '  ❌ %s (exit %d)\n' "$label" "$rc"
    printf '%s\n' "$out" | tail -20 | sed 's/^/  | /'
    fail=1
  fi
}

step "1/5 nemo-kernel 单测"
run_cargo_test "nemo-kernel 单测" test --offline -p nemo-kernel

step "2/5 G3 内核契约闸门（JSON ↔ crate ↔ 调用点 ↔ bridge）"
check "kernel-contract.test.js" node tools/test/kernel-contract.test.js

step "3/5 IPC 契约闸门（IPC.md ↔ commands.rs ↔ lib.rs ↔ ipc.ts）"
check "ipc-contract.test.js" node tools/test/ipc-contract.test.js

step "4/5 后端单测（nemotube --lib）"
run_cargo_test "nemotube --lib 单测" test --offline -p nemotube --lib

step "5/5 前端（tsc + npm test + vite build）"
if [ -d web/node_modules ]; then
  (cd web && npx tsc --noEmit); rc=$?
  [ $rc -eq 0 ] && echo "  ✅ tsc --noEmit" || { echo "  ❌ tsc --noEmit (exit $rc)"; fail=1; }
  (cd web && npm test) 2>&1 | grep -E '^. (tests|pass|fail)|^✖|not ok' | sed 's/^/  /'
  rc=${PIPESTATUS[0]:-1}
  [ $rc -eq 0 ] && echo "  ✅ web npm test（state/播放守卫 7 例）" || { echo "  ❌ web npm test (exit $rc)"; fail=1; }
  (cd web && npm run build) 2>&1 | tail -6
  rc=${PIPESTATUS[0]:-1}
  [ $rc -eq 0 ] && echo "  ✅ web build" || { echo "  ❌ web build (exit $rc)"; fail=1; }
else
  echo "  ❌ web/node_modules 不存在（先 cd web && npm install）"; fail=1
fi

echo; [ $fail -eq 0 ] && echo "✅ 全部通过" || echo "❌ 有失败项"
exit $fail
