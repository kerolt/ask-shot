// 键盘事件 → Electron accelerator 字符串。桌面端录制快捷键与单元测试共用，
// 只在浏览器/渲染层运行，不依赖 Electron 运行时。

export interface KeyLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
]);

// 命名按键：KeyboardEvent.code → Electron accelerator 键名。
const NAMED: Record<string, string> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Space: "Space",
  Enter: "Return",
  NumpadEnter: "Return",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  NumpadAdd: "Plus",
  NumpadSubtract: "-",
  NumpadMultiply: "*",
  NumpadDivide: "/",
  NumpadDecimal: ".",
};

const DISPLAY_MODIFIERS: Record<string, string> = {
  Control: "Ctrl",
  Command: "Cmd",
  CommandOrControl: "Cmd/Ctrl",
  Alt: "Alt",
  Shift: "Shift",
};

// 命名按键的规范拼写（手打输入时也接受 "up"/"UP"）。
const CANONICAL_KEYS = new Map(
  [
    "Up",
    "Down",
    "Left",
    "Right",
    "Space",
    "Return",
    "Escape",
    "Tab",
    "Backspace",
    "Delete",
    "Delete",
    "Insert",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Plus",
    "Numlock",
    "Capslock",
  ].map((name) => [name.toLowerCase(), name]),
);

export function normalizeKeyName(raw: string): string {
  if (raw.length <= 1) return raw.toUpperCase();
  const canonical = CANONICAL_KEYS.get(raw.toLowerCase());
  if (canonical) return canonical;
  // 未列出的命名键（如 F1-F24）沿用大写写法：f5 → F5。
  return raw.toUpperCase();
}

function codeToKey(code: string): string | undefined {
  const named = NAMED[code];
  if (named) return named;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return "num" + numpad[1];
  const fn = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code);
  if (fn) return "F" + fn[1];
  return undefined;
}

// 返回 null 表示这次按键还不能构成快捷键（只按了修饰键 / 没有主键）。
export function acceleratorFromKeyEvent(event: KeyLike): string | null {
  if (MODIFIER_CODES.has(event.code)) return null;
  const key = codeToKey(event.code);
  if (!key) return null;
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("Control");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  if (event.metaKey) modifiers.push("Command");
  // 全局快捷键必须带修饰键，否则会抢占普通输入。
  if (!modifiers.length) return null;
  return [...modifiers, key].join("+");
}

// 展示用：Control+Alt+X → Ctrl+Alt+X。
export function formatAccelerator(accelerator: string): string {
  return accelerator
    .split("+")
    .map((part) => DISPLAY_MODIFIERS[part] || part)
    .join("+");
}
