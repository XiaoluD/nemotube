// web/test/run.mjs —— 最小单测入口（不新增任何依赖）
// 1) 用已安装的 esbuild（vite 的传递依赖）把被测模块打成 ESM
// 2) 用 Node 22 自带的 node --test 跑 test/*.test.mjs
// 用法：cd web && npm test
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "node_modules", ".cache", "nt-test");

let esbuild;
try {
  esbuild = await import("esbuild");
} catch (e) {
  console.error("[test] 找不到 esbuild（应为 vite 的传递依赖，位于 web/node_modules/esbuild）:", e instanceof Error ? e.message : e);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [
    path.join(root, "src/store/state.ts"),
    path.join(root, "src/store/playGuards.ts"),
    path.join(root, "src/core/vidmeta.ts"),
    path.join(root, "src/core/locallib.ts"),
    path.join(root, "src/core/playlist.ts"),
    path.join(root, "src/core/chips.ts"),
    path.join(root, "src/core/mock.ts"),
  ],
  outdir: outDir,
  outbase: path.join(root, "src"),
  bundle: true,
  // 多个入口共享同一份被依赖模块（state.ts 与 locallib.ts / vidmeta.ts 必须共用同一个实例，模块级内存才不会分叉）
  splitting: true,
  format: "esm",
  platform: "node",
  target: "node20",
  outExtension: { ".js": ".mjs" },
  logLevel: "error",
});

const files = ["playState.test.mjs", "platform.test.mjs"].map((f) => path.join(here, f));
const r = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
