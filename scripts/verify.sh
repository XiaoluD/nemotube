#!/usr/bin/env bash
# verify.sh — M1 一键验收（单测 + 两道契约闸门 + 前端构建 + 设计闸门）
# 用法：scripts/verify.sh
#
# 退出码：0 = 全绿；非 0 = 有失败项。任何一步失败都会让本脚本变红（不再用 `| tail` 吞 `$?`）。
#
# 给 AI 的机器可读出口（GOALS 块，见 AGENTS.md「闭环」）：
#   末尾固定打印 `goal <n> label="<步骤>" cmd="<复现命令>" hint="<去哪看/怎么修>"` 若干行，
#   最后一行是 `VERDICT: PASS` 或 `VERDICT: FAIL open=<n>`。
#   读法：grep '^goal \|^VERDICT' 即可；逐条消掉 → 重跑本脚本 → 直到 VERDICT: PASS。
#   本块只增不改：退出码仍是唯一判绿依据，VERDICT 与退出码恒一致。
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$PATH"
cd "$ROOT"
fail=0
step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }

# ── GOALS 累加器（bash 3.2 无关联数组：编号数组 + 计数器，别改回 ${#ARR[@]}——空数组 + set -u 在 3.2 会炸）──
GOAL_N=0
GOAL_LABEL=(); GOAL_CMD=()
record_goal() { # record_goal <label> <cmd>
  GOAL_LABEL[$GOAL_N]="$1"; GOAL_CMD[$GOAL_N]="$2"; GOAL_N=$((GOAL_N + 1))
}
hint_for() { # hint_for <label> → 去哪看 / 怎么修（一行，纯文本）
  case "$1" in
    *"nemo-kernel 单测"*)   echo "crates/nemo-kernel：跑 cargo test --offline -p nemo-kernel -- --nocapture；形状看 contract.rs，行为不变量看 tests/invariants.rs" ;;
    *kernel-contract*)      echo "G3 四方比对：docs/kernel-contract.json ↔ crates/nemo-kernel/src/contract.rs ↔ 调用点 ↔ src-tauri/src/bridge.rs；改契约先写 ADR（docs/ADR-001…）" ;;
    *ipc-contract*)         echo "IPC 真值 docs/IPC.md ↔ src-tauri/src/commands.rs ↔ lib.rs invoke_handler ↔ web/src/core/{ipc,errors,events}.ts" ;;
    *"--lib 单测"*)         echo "src-tauri 域层：cargo test --offline -p nemotube --lib -- --nocapture；看首个失败的 domain::* 模块" ;;
    *tsc*)                  echo "cd web && npx tsc --noEmit：修第一个类型错误，别加 any 绕过" ;;
    *"web npm test"*)       echo "cd web && npm test（run.mjs：esbuild bundle + node --test）；先单跑 web/test 下对应文件" ;;
    *"web build"*)          echo "cd web && npm run build：看报错模块（vite/rollup）" ;;
    *sync-tokens*)          echo "设计闸门：tools/design/sync-tokens.mjs --check（web tokens.css 与上游不同步）；重生成方式见脚本头注释" ;;
    *sync-icons*)           echo "设计闸门：tools/design/sync-icons.mjs --check（icon-paths.gen.ts 过期）；重生成方式见脚本头注释" ;;
    *tokens.lint*)          echo "设计闸门：tools/design/design-gates/tokens.lint.js（词汇表棘轮：只许少不许多），读它打印的结论行" ;;
    *skin-palette*)         echo "设计闸门：tools/design/design-gates/skin-palette.test.js（10 组 × 22 条对比度判据）" ;;
    *icons.lint*)           echo "设计闸门：tools/design/design-gates/icons.lint.js（字符不许当图标）" ;;
    *contract.lint*)        echo "设计闸门：tools/design/design-gates/contract.lint.js（docs/UI-CONTRACT.md §8 五条）" ;;
    *)                      echo "看上方该步骤的失败输出；修完重跑 bash scripts/verify.sh" ;;
  esac
}

check() { # check <label> <cmd...>
  local label="$1"; shift
  "$@"; local rc=$?
  if [ $rc -eq 0 ]; then printf '  ✅ %s\n' "$label"; else printf '  ❌ %s (exit %d)\n' "$label" "$rc"; fail=1; record_goal "$label" "$*"; fi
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
    fail=1; record_goal "$label" "cargo $*"
  fi
}

step "1/6 nemo-kernel 单测"
run_cargo_test "nemo-kernel 单测" test --offline -p nemo-kernel

step "2/6 G3 内核契约闸门（JSON ↔ crate ↔ 调用点 ↔ bridge）"
check "kernel-contract.test.js" node tools/test/kernel-contract.test.js

step "3/6 IPC 契约闸门（IPC.md ↔ commands.rs ↔ lib.rs ↔ ipc.ts）"
check "ipc-contract.test.js" node tools/test/ipc-contract.test.js

step "4/6 后端单测（nemotube --lib）"
run_cargo_test "nemotube --lib 单测" test --offline -p nemotube --lib

step "5/6 前端（tsc + npm test + vite build）"
if [ -d web/node_modules ]; then
  (cd web && npx tsc --noEmit); rc=$?
  [ $rc -eq 0 ] && echo "  ✅ tsc --noEmit" || { echo "  ❌ tsc --noEmit (exit $rc)"; fail=1; record_goal "tsc --noEmit" "cd web && npx tsc --noEmit"; }
  (cd web && npm test) 2>&1 | grep -E '^. (tests|pass|fail)|^✖|not ok' | sed 's/^/  /'
  rc=${PIPESTATUS[0]:-1}
  [ $rc -eq 0 ] && echo "  ✅ web npm test（playState / platform / vidmeta / mock）" || { echo "  ❌ web npm test (exit $rc)"; fail=1; record_goal "web npm test" "cd web && npm test"; }
  (cd web && npm run build) 2>&1 | tail -6
  rc=${PIPESTATUS[0]:-1}
  [ $rc -eq 0 ] && echo "  ✅ web build" || { echo "  ❌ web build (exit $rc)"; fail=1; record_goal "web build" "cd web && npm run build"; }
else
  echo "  ❌ web/node_modules 不存在（先 cd web && npm install）"; fail=1; record_goal "web npm install" "cd web && npm install"
fi

# check_test <label> <test-file> —— node --test 的 TAP 输出太长，只留汇总行；退出码照真实 rc 判（不靠管道猜）
check_test() {
  local label="$1" file="$2" out rc
  out="$(node --test "$file" 2>&1)"; rc=$?
  printf '%s\n' "$out" | grep -E '^# (tests|pass|fail)' | sed 's/^/  /'
  if [ $rc -eq 0 ]; then printf '  ✅ %s\n' "$label"; else printf '  ❌ %s (exit %d)\n' "$label" "$rc"; printf '%s\n' "$out" | tail -30 | sed 's/^/  | /'; fail=1; record_goal "$label" "node --test $file"; fi
}

step "6/6 设计闸门（生成物新鲜度 + tokens 词汇 / 皮肤对比度 / 图标字形 / UI 契约）"
check "sync-tokens --check（tokens.css 新鲜度）" node tools/design/sync-tokens.mjs --check
check "sync-icons --check（icon-paths.gen.ts 新鲜度）" node tools/design/sync-icons.mjs --check
check "tokens.lint（词汇表棘轮）" node tools/design/design-gates/tokens.lint.js
check_test "skin-palette（10 组 × 22 条 = 220 判据）" tools/design/design-gates/skin-palette.test.js
check "icons.lint（字符不许当图标）" node tools/design/design-gates/icons.lint.js
check "contract.lint（UI 契约 §8 五条规则）" node tools/design/design-gates/contract.lint.js

echo
echo "———— GOALS（机器可读；grep '^goal \\|^VERDICT'）————————————"
if [ "$GOAL_N" -eq 0 ]; then
  echo "VERDICT: PASS"
  echo "✅ 全部通过"
  exit 0
fi
i=0
while [ "$i" -lt "$GOAL_N" ]; do
  printf 'goal %d label="%s" cmd="%s" hint="%s"\n' \
    "$((i + 1))" "${GOAL_LABEL[$i]}" "${GOAL_CMD[$i]}" "$(hint_for "${GOAL_LABEL[$i]}")"
  i=$((i + 1))
done
printf 'VERDICT: FAIL open=%d\n' "$GOAL_N"
echo "❌ 有失败项（消解上面 ${GOAL_N} 条 goal 后重跑 bash scripts/verify.sh）"
exit 1
