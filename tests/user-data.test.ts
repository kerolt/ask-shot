import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateLegacyUserData } from "../src/main/user-data.ts";

function temporary(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "askshot-userdata-"));
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test("首次启动把旧应用目录复制成新目录", () => {
  const appData = temporary();
  const legacy = path.join(appData, "Snap-Solver");
  write(path.join(legacy, "hotkeys.json"), "[]");
  write(path.join(legacy, "chat", "chat.db"), "db");
  const messages: string[] = [];
  assert.equal(
    migrateLegacyUserData({
      appData,
      currentName: "AskShot",
      legacyName: "Snap-Solver",
      log: (message) => messages.push(message),
    }),
    true,
  );
  assert.equal(
    fs.readFileSync(path.join(appData, "AskShot", "hotkeys.json"), "utf8"),
    "[]",
  );
  assert.equal(
    fs.readFileSync(path.join(appData, "AskShot", "chat", "chat.db"), "utf8"),
    "db",
  );
  // 旧目录保留，便于回退旧版本；临时目录不残留。
  assert.equal(
    fs.readFileSync(path.join(legacy, "hotkeys.json"), "utf8"),
    "[]",
  );
  assert.equal(fs.existsSync(path.join(appData, "AskShot.migrating")), false);
  assert.equal(messages.length, 1);
});

test("已有新目录时不覆盖，也不读取旧目录", () => {
  const appData = temporary();
  write(path.join(appData, "Snap-Solver", "hotkeys.json"), "old");
  write(path.join(appData, "AskShot", "hotkeys.json"), "new");
  assert.equal(
    migrateLegacyUserData({
      appData,
      currentName: "AskShot",
      legacyName: "Snap-Solver",
    }),
    false,
  );
  assert.equal(
    fs.readFileSync(path.join(appData, "AskShot", "hotkeys.json"), "utf8"),
    "new",
  );
});

test("没有旧目录时不创建新目录", () => {
  const appData = temporary();
  assert.equal(
    migrateLegacyUserData({
      appData,
      currentName: "AskShot",
      legacyName: "Snap-Solver",
    }),
    false,
  );
  assert.equal(fs.existsSync(path.join(appData, "AskShot")), false);
});

test("清理上一次中断留下的临时目录后重新迁移", () => {
  const appData = temporary();
  write(path.join(appData, "Snap-Solver", "hotkeys.json"), "old");
  write(path.join(appData, "AskShot.migrating", "partial.json"), "half");
  assert.equal(
    migrateLegacyUserData({
      appData,
      currentName: "AskShot",
      legacyName: "Snap-Solver",
    }),
    true,
  );
  assert.equal(
    fs.readFileSync(path.join(appData, "AskShot", "hotkeys.json"), "utf8"),
    "old",
  );
  assert.equal(
    fs.existsSync(path.join(appData, "AskShot", "partial.json")),
    false,
  );
});
