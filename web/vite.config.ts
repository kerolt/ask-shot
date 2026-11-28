import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: path.resolve(import.meta.dirname),
  plugins: [react(), tailwindcss()],
  base: "/snap/assets/",
  build: {
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: ["chrome120", "safari16"],
    rollupOptions: {
      input: {
        chat: path.resolve(import.meta.dirname, "chat.html"),
        models: path.resolve(import.meta.dirname, "models.html"),
        pair: path.resolve(import.meta.dirname, "pair.html"),
        unavailable: path.resolve(import.meta.dirname, "unavailable.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
