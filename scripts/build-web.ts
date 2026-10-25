import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");
const target = ["chrome120", "safari16"];

// 浏览器不能直接执行 TypeScript。这里只生成页面引用的 JS 文件，
// 源码、测试与 Electron 主进程仍由 Node/Electron 直接执行 .ts。
export async function buildWeb(): Promise<void> {
  await build({
    absWorkingDir: ROOT,
    entryPoints: ["web/extension.ts"],
    outfile: "web/extension.js",
    bundle: true,
    format: "esm",
    platform: "browser",
    target,
    legalComments: "none",
    logLevel: "warning",
  });
  await build({
    absWorkingDir: ROOT,
    entryPoints: ["web/pair.ts", "web/models.ts", "web/unavailable.ts"],
    outdir: "web",
    bundle: true,
    format: "iife",
    platform: "browser",
    target,
    legalComments: "none",
    logLevel: "warning",
  });
  await build({
    absWorkingDir: ROOT,
    entryPoints: ["desktop/ui/app.ts"],
    outfile: "desktop/ui/app.js",
    bundle: true,
    format: "iife",
    platform: "browser",
    target,
    legalComments: "none",
    logLevel: "warning",
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildWeb();
}
