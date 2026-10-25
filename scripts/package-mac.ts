import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { packager } from "@electron/packager";
import { build as buildElectronApp } from "electron-vite";
import { buildPhone } from "./build-phone.ts";

const root = path.resolve(import.meta.dirname, "..");
const build = path.join(root, "build");
const stage = path.join(build, "stage");
const output = path.join(build, "dist");

function run(
  command: string,
  args: string[],
  cwd = root,
  stdio: "inherit" | "ignore" = "inherit",
): void {
  const result = spawnSync(command, args, { cwd, stdio, shell: false });
  if (result.error || result.status !== 0) {
    console.error(
      result.error?.message ||
        command + " " + args.join(" ") + " 失败（退出码 " + result.status + "）",
    );
    process.exit(1);
  }
}

function copyTree(source: string, target: string): void {
  fs.mkdirSync(target, { recursive: true });
  run("cp", ["-Rc", source + "/.", target]);
}

function copyEntry(source: string, target: string): void {
  if (fs.statSync(source).isDirectory()) {
    copyTree(source, target);
    return;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  run("cp", ["-c", source, target]);
}

function electronZipDirectory(
  version: string,
  arch: string,
): string | undefined {
  const cache = path.join(os.homedir(), "Library/Caches/electron");
  if (!fs.existsSync(cache)) return undefined;
  const zip = "electron-v" + version + "-darwin-" + arch + ".zip";
  for (const entry of fs.readdirSync(cache)) {
    const directory = path.join(cache, entry);
    if (fs.existsSync(path.join(directory, zip))) return directory;
  }
  return undefined;
}

async function main(): Promise<void> {
  if (process.platform !== "darwin") {
    console.error("这个打包脚本只处理 macOS 应用。");
    process.exit(1);
  }
  await buildPhone();
  await buildElectronApp();

  const venv = path.join(root, ".runtime");
  const pythonLink = path.join(venv, "bin/python");
  if (!fs.existsSync(pythonLink)) {
    console.error("缺少 Python 运行环境，请先运行 npm run setup。");
    process.exit(1);
  }
  const base = path.dirname(path.dirname(fs.realpathSync(pythonLink)));
  run(path.join(venv, "bin/python"), [
    "-c",
    'from importlib.metadata import version; assert version("open-webui") == "0.12.2", "Open WebUI 版本不匹配"',
  ]);

  console.log("清理输出目录…");
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  console.log("复制项目文件…");
  // 运行层已打包进 out/（主进程、preload、桌面窗口与手机页面产物），
  // 源码目录不需要进入应用包。
  for (const entry of [
    "out",
    "runtime",
    "config",
    "resources",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "package.json",
    "package-lock.json",
  ]) {
    copyEntry(path.join(root, entry), path.join(stage, entry));
  }

  console.log("安装生产依赖…");
  run(
    "npm",
    [
      "ci",
      "--omit=dev",
      "--replace-registry-host=always",
      "--no-audit",
      "--no-fund",
    ],
    stage,
  );

  console.log("构建自包含的 Python 运行层…");
  copyTree(venv, path.join(stage, ".runtime"));
  const stagedRuntime = path.join(stage, ".runtime");
  const stagedBin = path.join(stagedRuntime, "bin");
  fs.rmSync(path.join(stagedRuntime, "pyvenv.cfg"), { force: true });
  fs.rmSync(path.join(stagedRuntime, ".lock"), { force: true });
  // 先去掉指向外部安装的符号链接，否则合并时会克隆到链接目标。
  for (const name of ["python", "python3", "python3.12"]) {
    fs.rmSync(path.join(stagedBin, name), { force: true });
  }
  copyTree(base, stagedRuntime);
  if (!fs.lstatSync(path.join(stagedBin, "python3.12")).isFile()) {
    console.error("python3.12 应当是真实现有的可执行文件。");
    process.exit(1);
  }

  const probe = [
    "import sys",
    "from importlib.metadata import version",
    "import open_webui, psutil",
    "assert sys.version_info[:2] == (3, 12), sys.version",
    "assert sys.prefix == sys.argv[1], (sys.prefix, sys.argv[1])",
    'assert version("open-webui") == "0.12.2", version("open-webui")',
    'print("Python", sys.version.split()[0], "prefix", sys.prefix, "open-webui", version("open-webui"))',
  ].join("; ");
  run(path.join(stagedBin, "python"), ["-c", probe, stagedRuntime]);

  console.log("生成 macOS 应用图标…");
  const iconset = path.join(build, "icon.iconset");
  const iconPng = path.join(build, "icon-source.png");
  const icns = path.join(build, "icon.icns");
  fs.rmSync(iconset, { recursive: true, force: true });
  fs.mkdirSync(iconset, { recursive: true });
  run(
    "sips",
    ["-s", "format", "png", path.join(root, "resources/app.ico"), "--out", iconPng],
    root,
    "ignore",
  );
  const variants: Array<[string, number]> = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [name, size] of variants) {
    run(
      "sips",
      [
        "-z",
        String(size),
        String(size),
        iconPng,
        "--out",
        path.join(iconset, name),
      ],
      root,
      "ignore",
    );
  }
  fs.rmSync(icns, { force: true });
  run("iconutil", ["-c", "icns", iconset, "-o", icns], root, "ignore");

  console.log("生成 macOS 应用…");
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const electronVersion = (
    JSON.parse(
      fs.readFileSync(
        path.join(root, "node_modules/electron/package.json"),
        "utf8",
      ),
    ) as { version: string }
  ).version;
  let localZipDirectory = electronZipDirectory(electronVersion, arch);
  if (!localZipDirectory) {
    const localCache = path.join(build, "electron-cache");
    const localZip = path.join(
      localCache,
      "electron-v" + electronVersion + "-darwin-" + arch + ".zip",
    );
    const dist = path.join(root, "node_modules/electron/dist");
    if (
      !fs.existsSync(localZip) &&
      fs.existsSync(path.join(dist, "Electron.app"))
    ) {
      fs.mkdirSync(localCache, { recursive: true });
      console.log("从本地 Electron 安装生成打包缓存…");
      run("zip", ["-qry", localZip, "."], dist);
    }
    if (fs.existsSync(localZip)) localZipDirectory = localCache;
  }
  const results = await packager({
    dir: stage,
    out: output,
    name: "Snap-Solver",
    platform: "darwin",
    arch,
    appBundleId: "com.snapsolver.desktop",
    appVersion: "2.0.0",
    buildVersion: "2.0.0",
    appCategoryType: "public.app-category.productivity",
    overwrite: true,
    asar: false,
    prune: false,
    icon: icns,
    ...(localZipDirectory ? { electronZipDir: localZipDirectory } : {}),
  });
  for (const result of results) {
    const app = result.endsWith(".app")
      ? result
      : path.join(result, "Snap-Solver.app");
    if (!fs.existsSync(app)) throw new Error("打包结果缺少应用：" + app);
    console.log("签名应用…");
    run("codesign", ["--force", "--deep", "--sign", "-", app]);
    run("codesign", ["--verify", "--deep", "--strict", app]);
    const size = spawnSync("du", ["-sk", app], { encoding: "utf8" });
    const mb = Math.round(Number(size.stdout.split("\t")[0]) / 1024);
    console.log("完成：" + app);
    console.log("大小：" + mb + " MB");
  }
  fs.rmSync(stage, { recursive: true, force: true });
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
