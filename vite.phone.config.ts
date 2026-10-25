import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 手机端多页构建：root 指向 src/phone，HTML 与 JS 都扁平输出到 out/phone。
// 网关把 out/phone 作为静态目录挂在 /snap/assets 下，页面路由（/snap/pair
// 等）由网关直接 sendFile。base 决定 HTML 内资源引用输出为
// /snap/assets/<name>.js；四个页面（聊天、配对、模型、等待）都是 React
// 应用，React 运行时由 Vite 自动拆成共享 chunk。
export default defineConfig({
  root: path.resolve(import.meta.dirname, "src/phone"),
  plugins: [react(), tailwindcss()],
  base: "/snap/assets/",
  build: {
    outDir: path.resolve(import.meta.dirname, "out/phone"),
    emptyOutDir: true,
    target: ["chrome120", "safari16"],
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        chat: path.resolve(import.meta.dirname, "src/phone/chat.html"),
        pair: path.resolve(import.meta.dirname, "src/phone/pair.html"),
        models: path.resolve(import.meta.dirname, "src/phone/models.html"),
        unavailable: path.resolve(
          import.meta.dirname,
          "src/phone/unavailable.html",
        ),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
