#!/usr/bin/env bash
# bundle-app.sh — 打 macOS .app（含 app 内嵌 libmpv，D-20 交付形态）
#
# 为什么需要这个脚本（而不是直接 `tauri build`）：
#   1) src-tauri/tauri.conf.json 的 bundle.macOS.files 把 `../target/Frameworks`
#      （= 50 个 dylib，脚本 dev-mpv.sh 从 小丑鱼.app 同步来的，64MB，不进 git）
#      拷进 .app/Contents/Frameworks。这个目录不存在时 Tauri 会直接报
#      「Failed to copy "../target/Frameworks" to "Frameworks". does not exist.」
#      ——本脚本先替你补上。
#   2) 打包后自动自检：dylib 数量、codesign 封印、入口二进制架构。
#   3) 可选冒烟（NEMO_BUNDLE_SMOKE=1）：无头起一次打包后的二进制，抓 stderr
#      确认 `[mpv] kernel ready`（这是「打包产物真能播放」的唯一凭据）。
#
# 用法：
#   bash scripts/bundle-app.sh                  # 只出 .app
#   NEMO_BUNDLE_SMOKE=1 bash scripts/bundle-app.sh
#   NEMO_MPV_SRC=/path/to/Frameworks bash scripts/bundle-app.sh   # 换 libmpv 来源
#
# 注意：脚本自己会 cd 到仓库根——Tauri CLI 以 src-tauri/ 为基准解析
# bundle.macOS.files 里的相对路径（所以配置里写的是 `../target/Frameworks`）。
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
export CARGO_NET_OFFLINE="${CARGO_NET_OFFLINE:-true}"

APP="$ROOT/target/release/bundle/macos/NemoTube.app"
FW_SRC="$ROOT/target/Frameworks"

echo "== 1/3 libmpv 依赖（50 dylib，64MB，不进 git）"
if [ ! -f "$FW_SRC/libmpv.2.dylib" ]; then
  echo "   target/Frameworks 缺 libmpv.2.dylib → 跑 scripts/dev-mpv.sh"
  bash "$ROOT/scripts/dev-mpv.sh"
fi
n=$(ls "$FW_SRC"/*.dylib 2>/dev/null | wc -l | tr -d ' ')
echo "   Frameworks 源：${FW_SRC}（${n} 个 dylib）"

BUNDLES="${NEMO_BUNDLE_TARGETS:-app}"   # app | dmg | all
echo "== 2/3 tauri build --bundles $BUNDLES"
"$ROOT/node_modules/.bin/tauri" build --bundles "$BUNDLES" "$@"

echo "== 3/3 打包产物自检"
[ -x "$APP/Contents/MacOS/nemotube" ] || { echo "FAIL: 缺 $APP/Contents/MacOS/nemotube" >&2; exit 1; }
n=$(ls "$APP/Contents/Frameworks"/*.dylib 2>/dev/null | wc -l | tr -d ' ')
echo "   Contents/Frameworks: ${n} 个 dylib"
if [ "$n" -lt 50 ]; then
  echo "FAIL: .app 内缺 libmpv 依赖（期望 >=50，实到 ${n}）——播放会报 MPV_UNAVAILABLE" >&2
  exit 1
fi
[ -f "$APP/Contents/Frameworks/libmpv.2.dylib" ] || { echo "FAIL: 缺 libmpv.2.dylib" >&2; exit 1; }
file "$APP/Contents/MacOS/nemotube" | sed 's/^/   /'
codesign --verify --deep --strict "$APP" && echo "   codesign --verify --deep --strict：valid"
du -sh "$APP" | sed 's/^/   体积：/'

if [ "${NEMO_BUNDLE_SMOKE:-0}" = "1" ]; then
  echo "== 冒烟：无头起一次打包后的二进制（12s，NEMO_MPV_VO=null）"
  log="$(mktemp -t nemotube-smoke)"
  env -u NEMO_LIBMPV_PATH NEMO_MPV_VO=null perl -e 'alarm 12; exec @ARGV' \
    "$APP/Contents/MacOS/nemotube" >/dev/null 2>"$log" || true
  sed 's/^/   /' "$log"
  if grep -q '\[mpv\] kernel ready' "$log"; then
    echo "   OK: mpv kernel ready（打包产物可用）"
  else
    echo "FAIL: 冒烟未见 [mpv] kernel ready —— .app 的 libmpv 没装上" >&2
    rm -f "$log"; exit 1
  fi
  rm -f "$log"
fi

echo "OK: $APP"
