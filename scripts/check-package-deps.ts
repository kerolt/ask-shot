// 运行时依赖检查：electron-builder 只沿 package.json 的 dependencies /
// optionalDependencies 收集安装包里的 node_modules，peerDependencies 不会被打包。
// AI SDK 这类把 zod 声明成 peer 的包必须在根 package.json 显式依赖，否则安装到
// /Applications 后主进程会 ERR_MODULE_NOT_FOUND（2.0.0 的回归就是这么来的）。
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

interface PackageMeta {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function resolvePackage(name: string, from: string): string | null {
  let directory = from;
  while (true) {
    const candidate = path.join(directory, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function readMeta(directory: string): PackageMeta {
  return JSON.parse(
    fs.readFileSync(path.join(directory, "package.json"), "utf8"),
  ) as PackageMeta;
}

const rootMeta = readMeta(ROOT);
const visited = new Set<string>();
const unavailable: string[] = [];
const queue = Object.keys(rootMeta.dependencies || {}).map((name) => ({
  name,
  from: ROOT,
}));

while (queue.length) {
  const { name, from } = queue.shift()!;
  if (visited.has(name)) continue;
  const directory = resolvePackage(name, from);
  if (!directory) {
    unavailable.push(name);
    continue;
  }
  visited.add(name);
  const meta = readMeta(directory);
  for (const dependency of [
    ...Object.keys(meta.dependencies || {}),
    ...Object.keys(meta.optionalDependencies || {}),
  ])
    if (!visited.has(dependency))
      queue.push({ name: dependency, from: directory });
}

const problems: string[] = unavailable.map(
  (name) => "生产依赖没有安装：" + name,
);
for (const name of visited) {
  const directory = resolvePackage(name, ROOT);
  if (!directory) continue;
  const meta = readMeta(directory);
  const optional = meta.peerDependenciesMeta || {};
  for (const [peer, range] of Object.entries(meta.peerDependencies || {})) {
    // Electron 由运行时本身提供，不需要进 node_modules。
    if (peer === "electron" || optional[peer]?.optional) continue;
    if (!visited.has(peer))
      problems.push(
        name +
          "@" +
          meta.version +
          " 的 peer 依赖 " +
          peer +
          "（" +
          range +
          "）不在 dependencies 里，安装包会缺包",
      );
  }
}

if (problems.length) {
  console.error("运行时依赖检查失败：");
  for (const problem of problems) console.error("- " + problem);
  console.error(
    "\n把上面这些包加进 package.json 的 dependencies：" +
      "electron-builder 不会把 peerDependencies 打进安装包。",
  );
  process.exit(1);
}

console.log("运行时依赖检查通过：" + visited.size + " 个生产依赖，peer 依赖齐全。");
