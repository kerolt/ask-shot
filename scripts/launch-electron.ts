import { spawn } from "node:child_process";
import path from "node:path";

// electron-vite dev/preview 会把当前环境原样传给 Electron。
// 从 Electron 宿主（IDE/DSH 等）的集成终端启动时，继承的
// ELECTRON_RUN_AS_NODE 会让 Electron 以纯 Node 模式运行，
// `import 'electron'` 解析到 npm 包装模块而没有具名导出。
const ROOT = path.resolve(import.meta.dirname, "..");
if (process.env.ELECTRON_RUN_AS_NODE) {
  delete process.env.ELECTRON_RUN_AS_NODE;
  console.log("已清除继承的 ELECTRON_RUN_AS_NODE 环境变量。");
}
const child = spawn(
  process.execPath,
  [path.join(ROOT, "node_modules/electron-vite/bin/electron-vite.js"), ...process.argv.slice(2)],
  { stdio: "inherit" },
);
child.on("exit", (code) => process.exit(code ?? 0));
child.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
