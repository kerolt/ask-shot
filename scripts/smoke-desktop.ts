// Development acceptance check. Uses isolated data and no model credentials.
import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import catalogConfig from "../config/providers.json" with { type: "json" };
import type { Catalog } from "../src/main/contracts.ts";
import { build as buildElectronApp } from "electron-vite";
import { buildPhone } from "./build-phone.ts";

const root = path.resolve(import.meta.dirname, "..");
const catalog = catalogConfig as unknown as Catalog;

async function main(): Promise<void> {
  await buildPhone();
  await buildElectronApp();
  const directory = path.join(
    root,
    ".test-data",
    "desktop-smoke-" + Date.now(),
  );
  fs.mkdirSync(path.join(root, "artifacts"), { recursive: true });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined) env[key] = value;
  // 在 Electron 宿主（如代理/CI 环境）里继承的该变量会让子进程以纯 Node
  // 模式启动，拿不到 electron 内置模块。
  delete env.ELECTRON_RUN_AS_NODE;
  env.SNAP_DATA_DIR = directory;
  env.SNAP_LEGACY_DIR = path.join(directory, "no-legacy");
  for (const provider of catalog.providers) env[provider.envKey] = "";
  const app = await electron.launch({ args: [root], env });
  try {
    const page = await app.firstWindow();
    await expect
      .poll(
        async () => {
          const state = await page.evaluate(() => window.snap.state());
          if (state.error) throw new Error(state.error);
          return state.ready;
        },
        { timeout: 120000, intervals: [500] },
      )
      .toBe(true);
    await expect(page.locator("#qr-cover")).toBeHidden();
    await expect(page.locator("#service-status")).toHaveText("可以连接手机");
    await expect(
      page.getByRole("button", { name: "检查截屏", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "暂停手机访问", exact: true })
      .click();
    await expect(page.locator("#service-status")).toHaveText("手机访问已暂停");
    await expect(page.locator("#qr-cover")).toHaveText("恢复访问后可扫码");
    await page.screenshot({
      path: path.join(root, "artifacts/desktop-paused.png"),
      scale: "css",
    });
    await page
      .getByRole("button", { name: "恢复手机访问", exact: true })
      .click();
    await expect(page.locator("#qr-cover")).toBeHidden();
    const state = await page.evaluate(() => window.snap.state());
    await page.screenshot({
      path: path.join(root, "artifacts/desktop.png"),
      scale: "css",
    });
    // 提示词管理与快捷键录制界面截图（收起状态下不占版面）。
    await page.locator("summary").filter({ hasText: "提示词" }).click();
    await page.locator("#add-prompt").click();
    await expect(page.locator("#prompt-dialog")).toBeVisible();
    await page.screenshot({
      path: path.join(root, "artifacts/desktop-prompts.png"),
      scale: "css",
    });
    await page.getByRole("button", { name: "取消" }).click();
    // 连接信息（地址 / 连接码 / 局域网地址）位于左侧栏。
    const inSidebar = await page.evaluate(() => {
      const aside = document.querySelector("aside");
      return Boolean(
        aside?.querySelector("#address") &&
          aside?.querySelector("#code") &&
          aside?.querySelector("#networks"),
      );
    });
    expect(inSidebar).toBe(true);
    // 点击地址即复制，且复制提示不占用主栏提示区。
    await page.locator("#address").click();
    const copiedText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copiedText).toContain("http://");
    await expect(page.locator("#notice")).not.toContainText("已复制");
    // 检查截屏的提示显示在左栏权限卡片内并可关闭，主栏提示区不出现。
    await page.locator("#test").click();
    await expect(page.locator("#capture-notice")).toBeVisible();
    expect(
      await page.evaluate(() =>
        Boolean(document.querySelector("#capture-notice")?.closest("aside")),
      ),
    ).toBe(true);
    await expect(page.locator("#notice")).not.toContainText("截屏");
    await page.screenshot({
      path: path.join(root, "artifacts/desktop-capture-notice.png"),
      scale: "css",
    });
    await page.getByRole("button", { name: "关闭截屏提示" }).click();
    await expect(page.locator("#capture-notice")).toHaveCount(0);
    await page.locator("summary").filter({ hasText: "快捷键截图" }).click();
    await page.locator("#hotkey-recorder").click();
    await page.keyboard.press("Control+Alt+J");
    await expect(page.locator("#hotkey-recorder")).toContainText("Ctrl+Alt+J");
    await page.screenshot({
      path: path.join(root, "artifacts/desktop-hotkey-recorder.png"),
      scale: "css",
    });
    const capture = await page.evaluate(async () => {
      try {
        return { success: true, ...(await window.snap.testCapture()) };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
    const hotkeyState = await page.evaluate(async () => {
      const state = await window.snap.hotkeys();
      return {
        bindings: state.bindings.length,
        prompts: state.prompts.length,
        errors: state.bindings
          .filter((binding) => binding.error)
          .map((binding) => binding.hotkey + ": " + binding.error),
      };
    });
    expect(hotkeyState.bindings).toBeGreaterThanOrEqual(2);
    expect(hotkeyState.prompts).toBeGreaterThanOrEqual(9);
    const closeToTray = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.close();
      return { visible: window.isVisible(), destroyed: window.isDestroyed() };
    });
    expect(closeToTray).toEqual({ visible: false, destroyed: false });
    // 回归：菜单需含「关闭窗口」（close role 自带 Cmd+W，触控板手势与
    // 系统 App 快捷键也按此标题匹配）。
    const closeItem = await app.evaluate(({ Menu }) => {
      for (const top of Menu.getApplicationMenu()?.items ?? [])
        for (const item of top.submenu?.items ?? [])
          if (item.label === "关闭窗口")
            return { role: item.role, visible: item.visible };
      return null;
    });
    expect(closeItem).toEqual({ role: "close", visible: true });
    // 回归：窗口销毁后 Dock 激活 / 二次启动事件不得触碰已销毁窗口。
    // 修复前这里抛 "TypeError: Object has been destroyed"。
    await app.evaluate(({ app, BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].destroy();
      app.emit("activate");
      app.emit("second-instance", [], process.cwd());
    });
    // 退出阶段回归：quit 期间的事件回调不得触碰已销毁窗口
    // （"Object has been destroyed" 未捕获异常），且进程须在时限内退出
    // （回归：before-quit 被 preventDefault 后再次 app.quit() 卡死、
    // Dock 图标残留只能右键退出的问题）。
    let output = "";
    const collect = (chunk: Buffer): void => {
      output += chunk.toString();
    };
    app.process().stdout?.on("data", collect);
    app.process().stderr?.on("data", collect);
    await app.evaluate(({ app }) => app.quit());
    await new Promise<void>((resolve, reject) => {
      if (app.process().exitCode !== null) return resolve();
      const deadline = setTimeout(
        () => reject(new Error("退出超时：quit 后进程未在 8 秒内退出")),
        8000,
      );
      app.process().once("exit", () => {
        clearTimeout(deadline);
        resolve();
      });
    });
    expect(output).not.toContain("Object has been destroyed");
    expect(output).not.toContain("Uncaught Exception");
    const report = {
      at: new Date().toISOString(),
      platform: process.platform,
      ready: state.ready,
      permission: state.permission,
      capture,
      hotkeys: hotkeyState,
      closeToTray,
    };
    fs.writeFileSync(
      path.join(root, "artifacts/native-check.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report));
  } finally {
    await app
      .evaluate(({ app }) => app.quit())
      .catch(() => {});
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
