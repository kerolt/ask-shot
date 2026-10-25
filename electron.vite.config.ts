import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import type { Plugin } from "vite";

// 生产 CSP 与旧版一致：全部自托管、无外部连接。开发态额外允许
// react-refresh 的内联 preamble、JS 注入样式与 HMR WebSocket。
const CSP_PROD =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'";
const CSP_DEV =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws:; object-src 'none'";

function cspPlugin(): Plugin {
  return {
    name: "snap-solver:csp",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        return html.replaceAll("%CSP%", ctx.server ? CSP_DEV : CSP_PROD);
      },
    },
  };
}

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
    plugins: [react(), tailwindcss(), cspPlugin()],
    root: path.resolve(import.meta.dirname, "src/renderer"),
    build: {
      outDir: path.resolve(import.meta.dirname, "out/renderer"),
      rollupOptions: {
        input: path.resolve(import.meta.dirname, "src/renderer/index.html"),
      },
    },
  },
});
