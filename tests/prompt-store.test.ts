import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { PromptStore } from "../src/main/chat/prompt-store.ts";
import { HotkeyManager, validPromptIds } from "../src/main/hotkeys.ts";

function tempDirectory(t: TestContext): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-prompt-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("自定义提示词新增、编辑、校验与持久化", (t) => {
  const directory = tempDirectory(t);
  const store = new PromptStore(directory);
  assert.equal(store.list().length, 0);

  const created = store.save(undefined, {
    name: "  面试   算法题 ",
    description: " 给面试用 ",
    content: " 请给出最优解 ",
  });
  assert.match(created.id, /^custom-[0-9a-f]{8}$/);
  assert.equal(created.name, "面试 算法题"); // 连续空白归一
  assert.equal(created.description, "给面试用");

  // 重启后仍在
  const reopened = new PromptStore(directory);
  assert.equal(reopened.list().length, 1);

  const updated = reopened.save(created.id, {
    name: "改名后的提示词",
    description: "",
    content: "内容 B",
  });
  assert.equal(updated.name, "改名后的提示词");
  assert.equal(updated.content, "内容 B");

  assert.throws(
    () => reopened.save(undefined, { name: "", content: "x" }),
    /名称/,
  );
  assert.throws(
    () => reopened.save(undefined, { name: "ok", content: "   " }),
    /内容/,
  );
  assert.throws(
    () => reopened.save(undefined, { name: "ok", content: "x".repeat(8001) }),
    /不能超过/,
  );
  assert.throws(
    () => reopened.save("custom-deadbeef", { name: "x", content: "y" }),
    /不存在/,
  );

  reopened.remove(created.id);
  assert.equal(reopened.list().length, 0);
});

test("快捷键可绑定自定义提示词，未知提示词被拒绝", (t) => {
  const directory = tempDirectory(t);
  const prompts = new PromptStore(path.join(directory, "prompts"));
  const custom = prompts.save(undefined, { name: "自定义", content: "内容" });
  const manager = new HotkeyManager(
    directory,
    () => undefined,
    undefined,
    () => new Set([...validPromptIds(), custom.id]),
  );
  const bindings = manager.save(undefined, "Control+Alt+J", custom.id);
  assert.equal(bindings.at(-1)?.promptId, custom.id);
  assert.throws(
    () => manager.save(undefined, "Control+Alt+K", "custom-missing"),
    /提示词不存在/,
  );
});
