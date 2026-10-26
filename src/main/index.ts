import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ConnectionState } from "../shared/contracts.ts";
import { Gateway } from "./gateway.ts";
import { createNative } from "./native.ts";
import { addresses } from "./network.ts";
import { ChatService } from "./chat/service.ts";
import { HotkeyManager } from "./hotkeys.ts";
import { migrateLegacyUserData } from "./user-data.ts";

// src/main 与 out/main 同为两层深度；node --test 直接执行源码与 electron-vite
// 产物（out/main/index.js）都能用同一条相对路径回到仓库/应用根目录。
const ROOT = path.resolve(import.meta.dirname, "../..");
const page = path.join(ROOT, "out/renderer/index.html");
let window: BrowserWindow | undefined;
let tray: Tray | null = null;
let chat: ChatService | undefined;
let gateway: Gateway | undefined;
let hotkeys: HotkeyManager | undefined;
let quitting = false;
let shutDown = false;

// 窗口销毁后事件回调仍可能触发：窗口的显示与通知集中走这两个入口，
// 避免 "Object has been destroyed" 未捕获异常。
function showWindow(): void {
  const target = window;
  if (!target || target.isDestroyed()) return;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

function notifyWindow(payload: { text: string; error: boolean }): void {
  const target = window;
  if (!target || target.isDestroyed()) return;
  target.webContents.send("snap:hotkey", payload);
}

app.setName("AskShot");
if (process.env.SNAP_DATA_DIR)
  app.setPath("userData", path.resolve(process.env.SNAP_DATA_DIR));
else
  // 改名后 userData 目录从 Snap-Solver 变成 AskShot，首次启动复制旧数据，
  // 避免密钥、快捷键、提示词与聊天记录看起来丢失。测试/隔离启动通过
  // SNAP_DATA_DIR 指定目录，不做迁移。
  migrateLegacyUserData({
    appData: app.getPath("appData"),
    currentName: "AskShot",
    legacyName: "Snap-Solver",
    log: (message) => console.log(message),
  });
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      dialog.showErrorBox(
        "无法启动 AskShot",
        error instanceof Error ? error.message : String(error),
      );
      app.quit();
    });
}

async function start(): Promise<void> {
  const native = createNative();
  const chatInstance = new ChatService(app.getPath("userData"), {
    legacyDirectory:
      process.env.SNAP_LEGACY_DIR || path.join(ROOT, ".snapsolver"),
  });
  chat = chatInstance;
  const gatewayInstance = new Gateway(
    app.getPath("userData"),
    native,
    chatInstance,
  );
  gateway = gatewayInstance;
  await gatewayInstance.start(Number(process.env.SNAP_PORT || 0));

  function handle<T>(
    channel: string,
    callback: (...args: any[]) => T,
  ): void {
    const devServerUrl = process.env.ELECTRON_RENDERER_URL;
    ipcMain.handle(channel, (event, ...args) => {
      const frame = event.senderFrame?.url;
      // 销毁后的窗口访问 webContents 属性会抛错，先判存活。
      const target = window;
      const fromWindow =
        Boolean(target && !target.isDestroyed()) &&
        event.sender === target?.webContents &&
        (frame === pathToFileURL(page).href ||
          Boolean(devServerUrl && frame?.startsWith(devServerUrl)));
      if (!fromWindow) throw new Error("不接受来自其他页面的桌面操作");
      return callback(...args);
    });
  }

  // 屏幕录制授权面板里出现的是可执行文件所在的 .app：开发模式是
  // node_modules 里的 Electron，而不是打包后的 AskShot。
  function appBundlePath(): string {
    const marker = ".app/";
    const index = process.execPath.indexOf(marker);
    return index === -1 ? process.execPath : process.execPath.slice(0, index + 4);
  }

  const connectionState = async (): Promise<ConnectionState> => ({
    ...(await gatewayInstance.state()),
    appName: app.isPackaged ? app.getName() : "Electron",
    appPath: process.platform === "darwin" ? appBundlePath() : "",
    packaged: app.isPackaged,
    backgroundAvailable: Boolean(tray),
  });
  handle("snap:state", connectionState);
  handle("snap:refresh-code", () => {
    gatewayInstance.pairing.rotate();
    return connectionState();
  });
  handle("snap:network", (address: unknown) => {
    if (
      typeof address !== "string" ||
      !addresses().some((item) => item.address === address)
    )
      throw new Error("网络地址已失效，请刷新");
    gatewayInstance.selectedAddress = address;
    return connectionState();
  });
  handle("snap:revoke", (id: unknown) => {
    gatewayInstance.revoke(String(id));
    return connectionState();
  });
  handle("snap:pause", (value: unknown) => {
    gatewayInstance.pause(value);
    return connectionState();
  });
  handle("snap:permission", () => native.openPermission());
  handle("snap:copy-text", (text: unknown) => {
    if (typeof text !== "string" || !text.length || text.length > 2048)
      throw new Error("内容格式不正确");
    native.copy(text);
  });
  handle("snap:test-capture", async () => {
    const result = await native.capture();
    return { width: result.width, height: result.height };
  });
  handle("snap:copy", async () =>
    native.copy((await gatewayInstance.state()).baseUrl),
  );
  handle("snap:preview", async () => {
    const state = await gatewayInstance.state();
    await shell.openExternal(state.pairingUrl);
  });
  handle("snap:quit", () => app.quit());

  const mainWindow = new BrowserWindow({
    title: "AskShot",
    width: 860,
    height: 740,
    minWidth: 780,
    minHeight: 700,
    backgroundColor: "#ffffff",
    show: false,
    autoHideMenuBar: true,
    // 无标题栏：macOS 保留红绿灯按钮，下移到页面标题带内（标题带即拖拽
    // 区，无冗余留白）；Windows 用原生 titleBarOverlay 保留最小化 / 关闭。
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(process.platform === "darwin" && {
      trafficLightPosition: { x: 20, y: 20 },
    }),
    ...(process.platform !== "darwin" && {
      titleBarOverlay: {
        color: "#ffffff",
        symbolColor: "#5f6b58",
        height: 36,
      },
    }),
    webPreferences: {
      preload: path.join(ROOT, "out/preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  window = mainWindow;
  mainWindow.on("closed", () => {
    window = undefined;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) =>
    event.preventDefault(),
  );
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false),
  );
  mainWindow.on("close", (event) => {
    if (!quitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  // electron-vite dev 通过本地 dev server 加载渲染层以获得热更新；
  // 生产与 preview 均直接加载构建产物文件。
  if (process.env.ELECTRON_RENDERER_URL)
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await mainWindow.loadFile(page);
  mainWindow.show();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "AskShot",
        submenu: [
          { label: "显示连接窗口", click: () => showWindow() },
          { type: "separator" },
          { role: "quit", label: "退出 AskShot" },
        ],
      },
      { role: "editMenu", label: "编辑" },
      {
        label: "窗口",
        submenu: [
          { role: "minimize", label: "最小化" },
          // Cmd+W 依赖此菜单项生效；触控板手势 / 系统 App 快捷键同样按标题匹配它。
          { role: "close", label: "关闭窗口" },
          { role: "zoom", label: "缩放" },
          { type: "separator" },
          { role: "front", label: "前置全部窗口" },
        ],
      },
    ]),
  );
  try {
    // nativeImage accepts bitmap/PNG, not SVG. Draw a small template bitmap so
    // the tray remains visible on both platforms and at Retina scale.
    const pixels = Buffer.alloc(44 * 44 * 4);
    const rectangles: Array<[number, number, number, number]> = [
      [6, 6, 10, 4],
      [6, 6, 4, 10],
      [28, 6, 10, 4],
      [34, 6, 4, 10],
      [6, 28, 4, 10],
      [6, 34, 10, 4],
      [34, 28, 4, 10],
      [28, 34, 10, 4],
      [15, 20, 14, 4],
      [20, 15, 4, 14],
    ];
    for (const [x, y, width, height] of rectangles) {
      for (let row = y; row < y + height; row++)
        for (let column = x; column < x + width; column++) {
          const index = (row * 44 + column) * 4;
          pixels[index] = 76;
          pixels[index + 1] = 130;
          pixels[index + 2] = 90;
          pixels[index + 3] = 255;
        }
    }
    const icon = nativeImage.createFromBitmap(pixels, {
      width: 44,
      height: 44,
      scaleFactor: 2,
    });
    if (process.platform === "darwin") icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip("AskShot · 手机连接服务");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "打开 AskShot", click: () => showWindow() },
        { label: "退出", click: () => app.quit() },
      ]),
    );
    tray.on("click", () => showWindow());
  } catch {
    tray = null; /* Without a tray, closing the window quits normally. */
  }
  // 全局快捷键：按下即截屏并按绑定的提示词自动发送；结果以事件通知窗口。
  const promptName = (promptId: string): string =>
    chatInstance.promptList().find((prompt) => prompt.id === promptId)?.name ||
    promptId;
  const hotkeyManager = new HotkeyManager(app.getPath("userData"), (binding) => {
    void (async () => {
      try {
        if (native.permission() !== "granted")
          throw new Error("未获得屏幕录制权限，无法使用快捷键截图");
        const shot = await native.capture();
        const sent = await chatInstance.sendCapture(binding.promptId, shot.image);
        notifyWindow({
          text:
            "已按「" +
            promptName(binding.promptId) +
            "」发送截图" +
            (sent.appended ? "到手机当前对话" : "为新对话") +
            "，手机上可查看。",
          error: false,
        });
      } catch (error) {
        notifyWindow({
          text: error instanceof Error ? error.message : "快捷键截图发送失败",
          error: true,
        });
      }
    })();
  }, {
    register: (accelerator, callback) =>
      globalShortcut.register(accelerator, callback),
    unregisterAll: () => globalShortcut.unregisterAll(),
  }, () => new Set(chatInstance.promptList().map((prompt) => prompt.id)));
  hotkeys = hotkeyManager;
  hotkeyManager.registerAll();

  const promptState = () => chatInstance.promptsDetail();
  handle("snap:prompts", () => promptState());
  handle(
    "snap:prompts:save",
    (id: unknown, data: unknown) => {
      const changes = (data || {}) as {
        name?: unknown;
        description?: unknown;
        content?: unknown;
      };
      return chatInstance.savePrompt(
        typeof id === "string" && id ? id : undefined,
        changes,
      );
    },
  );
  handle("snap:prompts:remove", (id: unknown) => {
    const promptId = String(id || "");
    if (
      hotkeyManager.bindings.some((binding) => binding.promptId === promptId)
    )
      throw new Error("有快捷键正在使用该提示词，请先修改或删除对应快捷键");
    return chatInstance.deletePrompt(promptId);
  });
  handle("snap:hotkeys", () => ({
    bindings: hotkeyManager.bindings.map((binding) => ({
      ...binding,
      error: hotkeyManager.errors.get(binding.id) || "",
    })),
    prompts: chatInstance.promptList(),
  }));
  handle("snap:hotkeys:save", (id: unknown, hotkey: unknown, promptId: unknown) => ({
    bindings: hotkeyManager.save(
      typeof id === "string" && id ? id : undefined,
      String(hotkey || ""),
      String(promptId || ""),
    ).map((binding) => ({
      ...binding,
      error: hotkeyManager.errors.get(binding.id) || "",
    })),
    prompts: chatInstance.promptList(),
  }));
  handle("snap:hotkeys:remove", (id: unknown) => ({
    bindings: hotkeyManager.remove(String(id || "")).map((binding) => ({
      ...binding,
      error: hotkeyManager.errors.get(binding.id) || "",
    })),
    prompts: chatInstance.promptList(),
  }));

  try {
    chatInstance.start();
  } catch (error) {
    chatInstance.error =
      error instanceof Error ? error.message : String(error);
    chatInstance.stop();
  }
}

app.on("activate", showWindow);
app.on("window-all-closed", () => {
  if (!tray) app.quit();
});
app.on("before-quit", (event) => {
  quitting = true;
  if (shutDown) return;
  event.preventDefault();
  // Electron 在 before-quit 被 preventDefault 后，收尾完成再次 app.quit()
  // 不会走到 will-quit（实测停在 window-all-closed，Dock 图标残留），
  // 因此收尾后直接退出进程；看门狗保证收尾卡住时也能退出。
  const finish = (): void => {
    if (shutDown) return;
    shutDown = true;
    try {
      hotkeys?.unregisterAll();
    } catch {
      /* 退出路径上的清理失败不阻塞退出 */
    }
    try {
      tray?.destroy();
    } catch {
      /* 同上 */
    }
    app.exit(0);
  };
  const watchdog = setTimeout(finish, 3000);
  void Promise.allSettled([gateway?.close(), chat?.stop()]).then(() => {
    clearTimeout(watchdog);
    finish();
  });
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => app.quit());
