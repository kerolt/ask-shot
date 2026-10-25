import {
  app,
  BrowserWindow,
  dialog,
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
import { Runtime } from "./runtime.ts";

// src/main 与 out/main 同为两层深度；node --test 直接执行源码与 electron-vite
// 产物（out/main/index.js）都能用同一条相对路径回到仓库/应用根目录。
const ROOT = path.resolve(import.meta.dirname, "../..");
const page = path.join(ROOT, "out/renderer/index.html");
let window: BrowserWindow | undefined;
let tray: Tray | null = null;
let runtime: Runtime | undefined;
let gateway: Gateway | undefined;
let quitting = false;
let shutDown = false;

app.setName("Snap-Solver");
if (process.env.SNAP_DATA_DIR)
  app.setPath("userData", path.resolve(process.env.SNAP_DATA_DIR));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    window?.show();
    window?.focus();
  });
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      dialog.showErrorBox(
        "无法启动 Snap-Solver",
        error instanceof Error ? error.message : String(error),
      );
      app.quit();
    });
}

async function start(): Promise<void> {
  const native = createNative();
  const runtimeInstance = new Runtime(app.getPath("userData"), {
    legacyDirectory:
      process.env.SNAP_LEGACY_DIR || path.join(ROOT, ".snapsolver"),
  });
  runtime = runtimeInstance;
  const gatewayInstance = new Gateway(
    app.getPath("userData"),
    native,
    runtimeInstance,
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
      const fromWindow =
        event.sender === window?.webContents &&
        (frame === pathToFileURL(page).href ||
          Boolean(devServerUrl && frame?.startsWith(devServerUrl)));
      if (!fromWindow) throw new Error("不接受来自其他页面的桌面操作");
      return callback(...args);
    });
  }

  const connectionState = async (): Promise<ConnectionState> => ({
    ...(await gatewayInstance.state()),
    appName: app.getName(),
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
    title: "Snap-Solver",
    width: 860,
    height: 740,
    minWidth: 780,
    minHeight: 700,
    backgroundColor: "#ffffff",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, "out/preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  window = mainWindow;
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
        label: "Snap-Solver",
        submenu: [
          { label: "显示连接窗口", click: () => mainWindow.show() },
          { type: "separator" },
          { role: "quit", label: "退出 Snap-Solver" },
        ],
      },
      { role: "editMenu", label: "编辑" },
      { role: "windowMenu", label: "窗口" },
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
    tray.setToolTip("Snap-Solver · 手机连接服务");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "打开 Snap-Solver", click: () => mainWindow.show() },
        { label: "退出", click: () => app.quit() },
      ]),
    );
    tray.on("click", () => mainWindow.show());
  } catch {
    tray = null; /* Without a tray, closing the window quits normally. */
  }
  try {
    await runtimeInstance.start();
  } catch (error) {
    runtimeInstance.error =
      error instanceof Error ? error.message : String(error);
    await runtimeInstance.stop();
  }
}

app.on("activate", () => window?.show());
app.on("window-all-closed", () => {
  if (!tray) app.quit();
});
app.on("before-quit", (event) => {
  quitting = true;
  if (shutDown) return;
  event.preventDefault();
  Promise.allSettled([runtime?.stop(), gateway?.close()]).then(() => {
    shutDown = true;
    tray?.destroy();
    app.quit();
  });
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => app.quit());
