import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HotkeyManager,
  validateAccelerator,
  type ShortcutRegistrar,
} from "../src/main/hotkeys.ts";

function recordingRegistrar(
  fail?: string,
): ShortcutRegistrar & { registered: string[]; cleared: number } {
  const state = { registered: [] as string[], cleared: 0 };
  return {
    registered: state.registered,
    get cleared() {
      return state.cleared;
    },
    register(accelerator: string) {
      if (fail && accelerator.toLowerCase().includes(fail)) return false;
      state.registered.push(accelerator);
      return true;
    },
    unregisterAll() {
      state.cleared++;
    },
  };
}

test("快捷键格式校验与规范化", () => {
  assert.equal(validateAccelerator("Ctrl+Alt+X"), "Control+Alt+X");
  assert.equal(validateAccelerator("ctrl+shift+f5"), "Control+Shift+F5");
  assert.equal(validateAccelerator("CommandOrControl+Alt+V"), "CommandOrControl+Alt+V");
  assert.throws(() => validateAccelerator("X"), /修饰键/);
  assert.throws(() => validateAccelerator("Meta+X"), /修饰键/);
  assert.throws(() => validateAccelerator("Ctrl+Alt"), /末尾/);
});

test("默认绑定、保存、冲突与删除，配置重启后恢复", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-hotkey-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const registrar = recordingRegistrar();
  const manager = new HotkeyManager(
    directory,
    () => {},
    registrar,
  );
  manager.registerAll();
  assert.equal(manager.bindings.length, 2);
  assert.deepEqual(
    registrar.registered.sort(),
    ["Control+Alt+V", "Control+Alt+X"],
  );

  manager.save(undefined, "Ctrl+Alt+S", "xingce");
  assert.equal(manager.bindings.length, 3);
  assert.ok(registrar.registered.includes("Control+Alt+S"));
  assert.throws(() => manager.save(undefined, "ctrl+alt+s", "coding"), /重复/);
  assert.throws(() => manager.save(undefined, "Ctrl+Alt+K", "nope"), /提示词/);

  const reopened = new HotkeyManager(directory, () => {}, registrar);
  assert.equal(reopened.bindings.length, 3);
  assert.ok(
    reopened.bindings.some(
      (binding) =>
        binding.hotkey === "Control+Alt+S" && binding.promptId === "xingce",
    ),
  );

  reopened.remove(reopened.bindings[0].id);
  assert.equal(reopened.bindings.length, 2);
});

test("注册失败会记录错误且不影响其他快捷键", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-hotkey-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const registrar = recordingRegistrar("+x");
  const manager = new HotkeyManager(
    directory,
    () => {},
    registrar,
  );
  manager.registerAll();
  assert.equal(manager.errors.size, 1);
  assert.match([...manager.errors.values()][0], /冲突|注册失败/);
  assert.ok(registrar.registered.includes("Control+Alt+V"));
});
