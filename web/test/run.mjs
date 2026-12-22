// web/test/run.mjs —— 最小单测入口（不新增任何依赖）
// 1) 用已安装的 esbuild（vite 的传递依赖）把 src/store/state.ts + playGuards.ts 打成 ESM
// 2) 用 Node 22 自带的 node --test 跑 test/playState.test.mjs
// 用法：cd web && npm test
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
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

mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, "src/store/state.ts"), path.join(root, "src/store/playGuards.ts")],
  outdir: outDir,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  outExtension: { ".js": ".mjs" },
  logLevel: "error",
});

const r = spawnSync(process.execPath, ["--test", path.join(here, "playState.test.mjs")], { stdio: "inherit" });
process.exit(r.status ?? 1);
