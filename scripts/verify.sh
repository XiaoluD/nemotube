#!/usr/bin/env bash
# verify.sh — M1 一键验收（单测 + 两道闸门 + 前端构建）
# 用法：scripts/verify.sh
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

step "1/5 nemo-kernel 单测"
cargo test --offline -p nemo-kernel 2>&1 | tail -4

step "2/5 G3 内核契约闸门（JSON ↔ crate ↔ 调用点 ↔ bridge）"
check "kernel-contract.test.js" node tools/test/kernel-contract.test.js

step "3/5 IPC 契约闸门（IPC.md ↔ commands.rs ↔ lib.rs ↔ ipc.ts）"
check "ipc-contract.test.js" node tools/test/ipc-contract.test.js

step "4/5 后端单测（nemotube --lib）"
cargo test --offline -p nemotube --lib 2>&1 | tail -6

step "5/5 前端构建（tsc + vite build）"
if [ -d web/node_modules ]; then
  (cd web && npx tsc --noEmit && npm run build) 2>&1 | tail -6
  [ ${PIPESTATUS[0]:-0} -eq 0 ] && echo "  ✅ web build" || { echo "  ❌ web build"; fail=1; }
else
  echo "  ❌ web/node_modules 不存在（先 cd web && npm install）"; fail=1
fi

echo; [ $fail -eq 0 ] && echo "✅ 全部通过" || echo "❌ 有失败项"
exit $fail
