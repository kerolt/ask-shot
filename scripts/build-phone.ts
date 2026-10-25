import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

const ROOT = path.resolve(import.meta.dirname, "..");

// 浏览器不能直接执行 TypeScript。手机端页面与聊天扩展由 Vite 生成到
// out/phone，主进程、preload 与桌面窗口由 electron-vite 构建。
export async function buildPhone(): Promise<void> {
  await build({ configFile: path.join(ROOT, "vite.phone.config.ts") });
  // 手写样式用绝对路径 /snap/assets/<name>.css 引用，不进 Vite 管线，
  // 原样复制到产物目录。
  const source = path.join(ROOT, "src/phone");
  const output = path.join(ROOT, "out/phone");
  for (const file of fs.readdirSync(source)) {
    if (file.endsWith(".css"))
      fs.copyFileSync(path.join(source, file), path.join(output, file));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await buildPhone();
}
