import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 手机端多页构建：root 指向 src/phone，HTML 与 JS 都扁平输出到 out/phone。
// 网关把 out/phone 作为静态目录挂在 /snap/assets 下，页面路由（/snap/pair
// 等）由网关直接 sendFile。base 决定 HTML 内资源引用输出为
// /snap/assets/<name>.js；扩展脚本 extension.js 由网关注入上游聊天页
// 使用，文件名保持稳定，不做 hash。配对 / 模型 / 等待页是 React 应用，
// 聊天扩展仍是直接注入上游页面的普通脚本。
export default defineConfig({
  root: path.resolve(import.meta.dirname, "src/phone"),
  plugins: [react()],
  base: "/snap/assets/",
  build: {
    outDir: path.resolve(import.meta.dirname, "out/phone"),
    emptyOutDir: true,
    target: ["chrome120", "safari16"],
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        pair: path.resolve(import.meta.dirname, "src/phone/pair.html"),
        models: path.resolve(import.meta.dirname, "src/phone/models.html"),
        unavailable: path.resolve(
          import.meta.dirname,
          "src/phone/unavailable.html",
        ),
        extension: path.resolve(import.meta.dirname, "src/phone/extension.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
