import fs from "node:fs";
import path from "node:path";

export interface LegacyUserDataOptions {
  /** Electron 的 appData 目录（macOS 为 ~/Library/Application Support）。 */
  appData: string;
  /** 当前应用名，也是新 userData 目录名。 */
  currentName: string;
  /** 改名前的应用名，也是旧 userData 目录名。 */
  legacyName: string;
  log?: (message: string) => void;
}

// 应用从 Snap-Solver 改名为 AskShot 后，Electron 的 userData 目录名跟着应用名
// 变化：旧目录里的密钥、快捷键、提示词与聊天记录不会自动跟过来。首次启动时
// 把旧目录整体复制成新目录，旧目录保持原样，方便回退旧版本。已有新目录时
// 不覆盖，迁移失败也不阻塞启动。
export function migrateLegacyUserData(
  options: LegacyUserDataOptions,
): boolean {
  const target = path.join(options.appData, options.currentName);
  const legacy = path.join(options.appData, options.legacyName);
  if (fs.existsSync(target) || !fs.existsSync(legacy)) return false;
  // 先复制到临时目录再整体改名：中途失败或进程被杀不会留下一个看起来已
  // 迁移完成的半成品 userData。
  const staging = target + ".migrating";
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    fs.cpSync(legacy, staging, { recursive: true });
    fs.renameSync(staging, target);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    options.log?.(
      "旧应用数据迁移失败：" +
        (error instanceof Error ? error.message : String(error)),
    );
    return false;
  }
  options.log?.("已把旧应用数据从 " + legacy + " 复制到 " + target);
  return true;
}
