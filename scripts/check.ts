import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import catalogConfig from "../config/providers.json" with { type: "json" };
import scopeConfig from "../config/product-scope.json" with { type: "json" };
import type { Catalog } from "../desktop/contracts.ts";
import type { ProductScope } from "../desktop/product-scope.ts";
import { buildWeb } from "./build-web.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function walk(directory: string): string[] {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((item) => {
      const file = path.join(directory, item.name);
      return item.isDirectory() ? walk(file) : [file];
    });
}

const tsc = path.join(ROOT, "node_modules/typescript/bin/tsc");
const typed = spawnSync(process.execPath, [tsc, "--noEmit"], {
  cwd: ROOT,
  stdio: "inherit",
});
if (typed.status !== 0) process.exit(typed.status || 1);

for (const directory of ["desktop", "web", "scripts", "tests", "shared"]) {
  for (const file of walk(path.join(ROOT, directory))) {
    if (/\.(cjs|mjs|cts|mts)$/.test(file))
      throw new Error("不允许的模块后缀：" + path.relative(ROOT, file));
  }
}

await buildWeb();

const catalog = catalogConfig as unknown as Catalog;
const ids = new Set<string>();
for (const provider of catalog.providers) {
  if (
    ids.has(provider.id) ||
    !provider.models.length ||
    new URL(provider.baseUrl).protocol !== "https:"
  )
    throw new Error("模型目录格式错误");
  ids.add(provider.id);
}

const scope = scopeConfig as ProductScope;
if (!Number.isSafeInteger(scope.maxImages) || scope.maxImages < 1)
  throw new Error("附件上限必须是正整数");

const upstream = path.join(
  ROOT,
  ".runtime",
  process.platform === "win32"
    ? "Lib/site-packages/open_webui/config.py"
    : "lib/python3.12/site-packages/open_webui/config.py",
);
if (fs.existsSync(upstream)) {
  const source = fs.readFileSync(upstream, "utf8");
  for (const key of Object.keys(scope.runtime)) {
    if (!source.includes("'" + key + "':"))
      throw new Error("未知的上游功能开关：" + key);
  }
}
console.log("TypeScript 类型、浏览器构建、模型目录与产品开关检查通过。");
