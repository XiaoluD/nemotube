#!/usr/bin/env bash
# dev-mpv.sh — 把 小丑鱼.app 内嵌的 libmpv + 依赖拷进 workspace 的 target（不进 git）
#
# 为什么：本机没有系统 mpv（PATH/brew 都没有）。小丑鱼.app 把 libmpv（client api 2.6）与
# 50 个 dylib 打在 Contents/Frameworks（D-20 版本钉死），其依赖写成 @executable_path/../Frameworks/…。
# 本仓是 cargo workspace（target 在仓根 target/）：dev 二进制在 target/debug/nemotube，
# @executable_path/../Frameworks → target/Frameworks ✓（ffi::probe 也先看 <exe_dir>/../Frameworks）。
# 测试/示例在 target/debug/deps|examples 下，靠 target/debug/Frameworks 软链回到 ../Frameworks。
#
# 用法：scripts/dev-mpv.sh   （可重复执行；只读 小丑鱼.app）
# 换来源：NEMO_MPV_SRC="/path/to/Contents/Frameworks" scripts/dev-mpv.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${NEMO_MPV_SRC:-/Applications/小丑鱼.app/Contents/Frameworks}"
DST="$ROOT/target/Frameworks"

if [ ! -d "$SRC" ]; then
  echo "找不到 $SRC（小丑鱼.app 不在？可用 NEMO_MPV_SRC 指定 libmpv 依赖目录：需含 libmpv.2.dylib + 50 个 dylib）" >&2
  exit 1
fi
if [ ! -f "$SRC/libmpv.2.dylib" ]; then
  echo "$SRC 里没有 libmpv.2.dylib（不是 libmpv 的 Frameworks 目录？）" >&2
  exit 1
fi
mkdir -p "$DST" "$ROOT/target/debug"
rsync -a --delete "$SRC/" "$DST/"
ln -sfn ../Frameworks "$ROOT/target/debug/Frameworks"
ls "$DST"/libmpv*.dylib
echo "libmpv -> $DST ($(ls "$DST" | wc -l | tr -d ' ') files); symlink target/debug/Frameworks -> ../Frameworks"
