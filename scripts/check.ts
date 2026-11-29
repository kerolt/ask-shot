// Repository guard rails. This is the single static check entry point for the
// Wails-only tree: it validates the model catalog, product scope, packaging
// metadata, the absence of test-only servers and Electron/migration leftovers.
import fs from "node:fs";
import path from "node:path";
import catalogConfig from "../config/providers.json" with { type: "json" };
import scopeConfig from "../config/product-scope.json" with { type: "json" };

const ROOT = path.resolve(import.meta.dirname, "..");

// Directories that never hold first-party source we want to scan.
const SCAN_SKIP = new Set([
  ".git",
  ".runtime",
  "build",
  "desktop/dist",
  "node_modules",
  "web/dist",
]);
const SCAN_EXTENSIONS = new Set([".go", ".ts", ".tsx", ".json", ".yml", ".yaml"]);
const SCAN_ROOT_FILES = new Set(["Makefile"]);
// Upstream attribution is allowed to name the original project and its data
// directory; these files are the license surface, not runtime code.
const ATTRIBUTION_FILES = new Set(["NOTICE", "LICENSE"]);

function walk(directory: string, skip = SCAN_SKIP): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const file = path.join(directory, item.name);
    const relative = path.relative(ROOT, file).split(path.sep).join("/");
    if (skip.has(relative) || skip.has(item.name)) return [];
    return item.isDirectory() ? walk(file, skip) : [file];
  });
}

function fail(message: string): never {
  throw new Error(message);
}

function requireFile(relative: string): string {
  const file = path.join(ROOT, relative);
  if (!fs.existsSync(file)) fail("缺少打包/构建资产：" + relative);
  return file;
}

function readJSON(relative: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(requireFile(relative), "utf8")) as Record<
    string,
    unknown
  >;
}

// ---- 模型目录与产品范围 ----
const catalog = catalogConfig as unknown as {
  providers: Array<{ id: string; models: string[]; baseUrl: string }>;
};
const ids = new Set<string>();
for (const provider of catalog.providers) {
  if (ids.has(provider.id)) fail("模型目录 provider.id 重复：" + provider.id);
  if (!provider.models.length) fail("模型目录 provider.models 为空：" + provider.id);
  if (new URL(provider.baseUrl).protocol !== "https:")
    fail("模型目录 baseUrl 必须是 HTTPS：" + provider.id);
  ids.add(provider.id);
}
const scope = scopeConfig as unknown as { maxImages?: number };
if (!Number.isSafeInteger(scope.maxImages) || (scope.maxImages || 0) < 1)
  fail("附件上限必须是正整数");

// ---- 版本唯一来源与 Wails/Go 版本 ----
const buildConfig = fs.readFileSync(requireFile("build/config.yml"), "utf8");
const version = /^\s{2}version:\s*"([^"]+)"/m.exec(buildConfig)?.[1];
if (!version) fail("build/config.yml 缺少 info.version");
if (!/^\s{2}productIdentifier:\s*"com\.askshot\.desktop"/m.test(buildConfig))
  fail("build/config.yml 的 productIdentifier 必须是 com.askshot.desktop");
const goMod = fs.readFileSync(requireFile("go.mod"), "utf8");
if (!/^module github\.com\/kerolt\/ask-shot$/m.test(goMod))
  fail("go.mod 的 module 必须是 github.com/kerolt/ask-shot");
if (!/github\.com\/wailsapp\/wails\/v3 v3\.1\.0/.test(goMod))
  fail("go.mod 必须固定 wails v3.1.0");
if (!/^go 1\.27\.3$/m.test(goMod)) fail("go.mod 必须固定 Go 1.27.3");

// ---- 打包资产与许可证 ----
for (const file of [
  "build/darwin/Info.plist",
  "build/darwin/icons.icns",
  "build/darwin/dmg-background.png",
  "build/windows/info.json",
  "build/windows/icon.ico",
  "build/windows/wails.exe.manifest",
  "build/windows/nsis/project.nsi",
  "build/windows/nsis/wails_tools.nsh",
  "LICENSE",
  "NOTICE",
])
  requireFile(file);
const manifest = fs.readFileSync(path.join(ROOT, "build/windows/wails.exe.manifest"), "utf8");
if (!/permonitorv2/.test(manifest)) fail("Windows manifest 必须保留 permonitorv2 DPI 感知");
const nsis = fs.readFileSync(path.join(ROOT, "build/windows/nsis/project.nsi"), "utf8");
for (const name of ["LICENSE", "NOTICE"]) {
  if (!nsis.includes(name)) fail("NSIS 安装器未包含 " + name);
}
const winInfo = JSON.parse(
  fs.readFileSync(path.join(ROOT, "build/windows/info.json"), "utf8"),
) as {
  fixed?: { file_version?: string; product_version?: string };
  info?: Record<string, { FileVersion?: string; ProductVersion?: string }>;
};
if (
  winInfo.fixed?.file_version !== "0.0.0" ||
  winInfo.fixed?.product_version !== "0.0.0" ||
  Object.values(winInfo.info ?? {}).some(
    (entry) =>
      entry.FileVersion !== "0.0.0" || entry.ProductVersion !== "0.0.0",
  )
)
  fail("build/windows/info.json 的版本必须是 0.0.0 占位，由 scripts/release wininfo 注入");

// ---- 生产网关不含测试专用路由，也不保留测试服务器 ----
for (const file of walk(path.join(ROOT, "internal/gateway"))) {
  if (!file.endsWith(".go") || file.endsWith("_test.go")) continue;
  if (fs.readFileSync(file, "utf8").includes("__test__"))
    fail(path.relative(ROOT, file) + " 含测试专用路由");
}
for (const relative of ["internal/testserver", "cmd/ask-shot-testserver", "playwright.config.ts"]) {
  if (fs.existsSync(path.join(ROOT, relative)))
    fail("测试服务器/测试执行面仍然存在：" + relative);
}

// ---- 前端必须自包含 ----
const forbidden = [
  { directory: "web/src", pattern: /(\.\.\/)+src\// },
  { directory: "desktop/src", pattern: /(\.\.\/)+src\// },
];
for (const rule of forbidden) {
  for (const file of walk(path.join(ROOT, rule.directory))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    if (rule.pattern.test(fs.readFileSync(file, "utf8")))
      fail(path.relative(ROOT, file) + " 仍导入被移除的 Electron 源码");
  }
}

// ---- Electron 残留 ----
// Wails 的隐藏标题栏窗口靠 --wails-draggable 拖拽，Electron 的 app-region 在这里没有任何效果。
for (const file of walk(path.join(ROOT, "desktop/src"))) {
  if (!/\.(ts|tsx|css)$/.test(file)) continue;
  if (fs.readFileSync(file, "utf8").includes("-webkit-app-" + "region"))
    fail(path.relative(ROOT, file) + " 仍在使用 Electron 的拖拽区域写法");
}
for (const relative of [
  "src",
  "out",
  "electron-builder.yml",
  "electron.vite.config.ts",
  "vite.phone.config.ts",
]) {
  if (fs.existsSync(path.join(ROOT, relative)))
    fail("Electron 残留仍然存在：" + relative);
}
const packageConfig = readJSON("package.json") as {
  main?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
if (packageConfig.main) fail("package.json 不应再有 main 字段");
const REMOVED_DEPENDENCIES = [
  "ai",
  "electron",
  "electron-builder",
  "electron-vite",
  "express",
  "qrcode",
  "zod",
  "@ai-sdk/openai",
  "@ai-sdk/openai-compatible",
  "@types/express",
  "@types/qrcode",
  "@playwright/test",
];
for (const name of [
  ...Object.keys(packageConfig.dependencies ?? {}),
  ...Object.keys(packageConfig.devDependencies ?? {}),
]) {
  if (REMOVED_DEPENDENCIES.includes(name))
    fail("package.json 仍有已移除的依赖：" + name);
}

// ---- 迁移残留 ----
// Tokens are assembled from fragments so this file never contains the strings
// it forbids.
const MIGRATION_TOKENS = [
  "SNAP_" + "LEGACY_DIR",
  "Legacy" + "Directory",
  "Migrate" + "LegacyUserData",
  "import" + "Legacy",
  "legacy" + "Key",
  "env" + "Key",
  "snap" + "solver",
];
for (const file of walk(ROOT)) {
  const name = path.basename(file);
  if (ATTRIBUTION_FILES.has(name)) continue;
  const relative = path.relative(ROOT, file).split(path.sep).join("/");
  if (relative === "package-lock.json") continue;
  if (!SCAN_EXTENSIONS.has(path.extname(file)) && !SCAN_ROOT_FILES.has(name)) continue;
  const text = fs.readFileSync(file, "utf8");
  for (const token of MIGRATION_TOKENS) {
    if (text.includes(token)) fail(relative + " 仍含迁移残留：" + token);
  }
}

// ---- 冒烟测试不得回归 ----
for (const entry of fs.readdirSync(path.join(ROOT, "scripts"))) {
  if (/^smoke/i.test(entry)) fail("scripts/ 不应再有冒烟脚本：" + entry);
}
const NO_SMOKE_FILES = [
  "Makefile",
  "package.json",
  "README.md",
  "AGENTS.md",
  ...walk(path.join(ROOT, "docs"), new Set()).map((file) =>
    path.relative(ROOT, file).split(path.sep).join("/"),
  ),
  ...fs
    .readdirSync(path.join(ROOT, ".github/workflows"))
    .map((name) => ".github/workflows/" + name),
];
for (const relative of NO_SMOKE_FILES) {
  if (/smoke/i.test(fs.readFileSync(path.join(ROOT, relative), "utf8")))
    fail(relative + " 仍含冒烟测试说明或入口");
}
for (const name of Object.keys(packageConfig.scripts ?? {})) {
  if (/smoke/i.test(name) || /smoke|packaged/i.test(packageConfig.scripts?.[name] ?? ""))
    fail("package.json 仍有冒烟/打包自检脚本：" + name);
}
const makefile = fs.readFileSync(path.join(ROOT, "Makefile"), "utf8");
for (const target of ["check-wails", "test-wails", "check-npm"]) {
  if (new RegExp("^" + target + ":", "m").test(makefile))
    fail("Makefile 仍保留迁移期目标：" + target);
}

console.log(
  JSON.stringify(
    {
      version,
      providers: ids.size,
      maxImages: scope.maxImages,
      checks: [
        "catalog",
        "product-scope",
        "version-source",
        "module-path",
        "wails-version",
        "package-assets",
        "windows-version-template",
        "licenses",
        "test-routes-isolated",
        "no-test-server",
        "self-contained-frontends",
        "no-electron-leftovers",
        "no-electron-drag-region",
        "no-migration-leftovers",
        "no-smoke-tests",
      ],
    },
    null,
    2,
  ),
);
