import path from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

// Electron 三段构建：主进程与 preload 打包到 out/，渲染层输出 out/renderer/。
// 依赖（express/http-proxy/qrcode）保持 external，由 node_modules 提供，
// 与打包脚本的产物结构一致。
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: path.resolve(import.meta.dirname, "src/main/index.ts"),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: path.resolve(import.meta.dirname, "src/preload/index.ts"),
        output: {
          // sandbox 关闭时 preload 可用 ESM，但 CJS 输出在所有 Electron
          // 版本都稳定；package 是 type:module，故用 .cjs 后缀。
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: path.resolve(import.meta.dirname, "src/renderer"),
    build: {
      outDir: path.resolve(import.meta.dirname, "out/renderer"),
      rollupOptions: {
        input: path.resolve(import.meta.dirname, "src/renderer/index.html"),
      },
    },
  },
});
