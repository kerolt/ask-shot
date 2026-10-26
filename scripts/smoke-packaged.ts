// 打包产物冒烟检查：把 .app 复制到仓库外再启动。
//
// 打包后的应用只能依赖 asar 里的 node_modules。如果直接在 build/dist 里启动，
// Node 会沿真实目录向上解析到仓库根的 node_modules，把漏打的依赖掩盖掉——
// 2.0.0 就因此漏掉了 @ai-sdk/* 的 peer 依赖 zod，安装到 /Applications 后
// 主进程直接 ERR_MODULE_NOT_FOUND。
import { _electron as electron, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (process.platform !== "darwin") {
  console.error("打包产物启动检查目前只支持 macOS（依赖 .app 结构与 ditto）。");
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const source = path.resolve(
  process.argv[2] || path.join(root, "build/dist/mac-arm64/AskShot.app"),
);
const executable = path.join(source, "Contents/MacOS/AskShot");
if (!fs.existsSync(executable)) {
  console.error("找不到打包产物：" + executable + "\n先运行 npm run package:dir");
  process.exit(1);
}

// 不能用隐藏目录：Express 的 sendFile 默认忽略 dotfile 路径，/snap/pair 会 404。
const work = fs.mkdtempSync(path.join(os.homedir(), "askshot-smoke-"));
const target = path.join(work, "AskShot.app");
const logs: string[] = [];

async function main(): Promise<void> {
  console.log("复制打包产物到仓库外：" + target);
  // 必须用 ditto：fs.cpSync 复制 .app 会破坏 bundle 元数据，Electron 起来后
  // 找不到 icudtl.dat、GPU 进程直接退出（SIGTRAP）。非 macOS 退回 cpSync。
  const copy =
    process.platform === "darwin"
      ? spawnSync("ditto", [source, target], { stdio: "inherit" })
      : spawnSync("cp", ["-R", source, target], { stdio: "inherit" });
  if (copy.status !== 0) throw new Error("复制打包产物失败：" + copy.status);

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
  env.SNAP_DATA_DIR = path.join(work, "data");
  env.SNAP_LEGACY_DIR = path.join(work, "no-legacy");

  const app = await electron.launch({
    executablePath: path.join(target, "Contents/MacOS/AskShot"),
    env,
    // 主进程缺少依赖时会直接退出，没必要等 Playwright 的默认 3 分钟。
    timeout: 60000,
  });
  app.process().stderr?.on("data", (chunk: Buffer) => logs.push(chunk.toString()));
  try {
    const page = await app.firstWindow();
    await expect
      .poll(
        async () => {
          const state = await page.evaluate(
            () => (window as unknown as { snap: { state(): Promise<any> } }).snap.state(),
          );
          if (state.error) throw new Error(state.error);
          return state.ready;
        },
        { timeout: 90000, intervals: [500] },
      )
      .toBe(true);
    const state = await page.evaluate(
      () => (window as unknown as { snap: { state(): Promise<any> } }).snap.state(),
    );
    const pairing = await fetch(state.baseUrl + "/snap/pair");
    console.log(
      JSON.stringify(
        {
          title: await page.title(),
          appName: state.appName,
          packaged: state.packaged,
          ready: state.ready,
          phonePage: pairing.status,
        },
        null,
        2,
      ),
    );
    await expect(page).toHaveTitle("AskShot");
    expect(state.appName).toBe("AskShot");
    expect(state.packaged).toBe(true);
    expect(pairing.status).toBe(200);
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    "打包产物启动失败：" +
      (error instanceof Error ? error.message : String(error)) +
      "\n排查：npm run check:deps 看 asar 是否缺运行时依赖；再确认 out/phone 已构建。",
  );
  if (logs.length) console.error("主进程输出：\n" + logs.join(""));
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
