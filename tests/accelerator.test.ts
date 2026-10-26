import assert from "node:assert/strict";
import test from "node:test";
import {
  acceleratorFromKeyEvent,
  formatAccelerator,
  normalizeKeyName,
} from "../src/shared/accelerator.ts";
import { validateAccelerator } from "../src/main/hotkeys.ts";

function key(
  code: string,
  modifiers: {
    ctrl?: boolean;
    alt?: boolean;
    shift?: boolean;
    meta?: boolean;
  } = {},
) {
  return {
    code,
    key: code,
    ctrlKey: Boolean(modifiers.ctrl),
    altKey: Boolean(modifiers.alt),
    shiftKey: Boolean(modifiers.shift),
    metaKey: Boolean(modifiers.meta),
  };
}

test("实体按键事件转换为 Electron accelerator", () => {
  assert.equal(
    acceleratorFromKeyEvent(key("KeyX", { ctrl: true, alt: true })),
    "Control+Alt+X",
  );
  assert.equal(
    acceleratorFromKeyEvent(key("Digit3", { ctrl: true, shift: true })),
    "Control+Shift+3",
  );
  assert.equal(acceleratorFromKeyEvent(key("F5", { ctrl: true })), "Control+F5");
  assert.equal(acceleratorFromKeyEvent(key("F13", { ctrl: true })), "Control+F13");
  assert.equal(acceleratorFromKeyEvent(key("ArrowUp", { meta: true })), "Command+Up");
  assert.equal(acceleratorFromKeyEvent(key("Space", { alt: true })), "Alt+Space");
  assert.equal(acceleratorFromKeyEvent(key("Enter", { ctrl: true })), "Control+Return");
  assert.equal(acceleratorFromKeyEvent(key("Minus", { ctrl: true })), "Control+-");
  assert.equal(acceleratorFromKeyEvent(key("Numpad1", { ctrl: true })), "Control+num1");
  assert.equal(acceleratorFromKeyEvent(key("NumpadAdd", { ctrl: true })), "Control+Plus");
});

test("不完整或不受支持的按键不产生快捷键", () => {
  // 全局快捷键必须带修饰键，否则会抢占普通输入。
  assert.equal(acceleratorFromKeyEvent(key("KeyA")), null);
  assert.equal(acceleratorFromKeyEvent(key("ControlLeft", { ctrl: true })), null);
  assert.equal(acceleratorFromKeyEvent(key("ShiftLeft", { shift: true })), null);
  assert.equal(acceleratorFromKeyEvent(key("F25", { ctrl: true })), null);
});

test("录制结果能通过校验规范化，并显示为紧凑写法", () => {
  assert.equal(validateAccelerator("ctrl+alt+up"), "Control+Alt+Up");
  assert.equal(validateAccelerator("cmd+shift+s"), "Command+Shift+S");
  assert.equal(validateAccelerator("Control+Alt+Space"), "Control+Alt+Space");
  assert.throws(() => validateAccelerator("KeyX"), /修饰键/);
  assert.equal(formatAccelerator("Control+Alt+X"), "Ctrl+Alt+X");
  assert.equal(formatAccelerator("Command+Shift+S"), "Cmd+Shift+S");
  assert.equal(normalizeKeyName("pageup"), "PageUp");
  assert.equal(normalizeKeyName("q"), "Q");
  assert.equal(normalizeKeyName("="), "=");
});
