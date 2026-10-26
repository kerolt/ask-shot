import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import promptsConfig from "../../config/prompts.json" with { type: "json" };
import { normalizeKeyName } from "../shared/accelerator.ts";
import { readJson, writeJson } from "./pairing.ts";

export interface HotkeyBindingConfig {
  id: string;
  hotkey: string;
  promptId: string;
}

interface HotkeyFile {
  bindings: HotkeyBindingConfig[];
}

type PromptSeed = { name?: unknown; content?: unknown; description?: unknown };

// 注册器由调用方注入（主进程传 Electron globalShortcut；测试传桩），
// 保持本模块可在纯 Node 环境下单测。
export interface ShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  unregisterAll(): void;
}
const prompts = promptsConfig as Record<string, PromptSeed>;

const MODIFIERS = new Set([
  "ctrl",
  "control",
  "cmd",
  "command",
  "commandorcontrol",
  "cmdorctrl",
  "alt",
  "option",
  "shift",
]);

// 校验 Electron accelerator：若干修饰键 + 一个普通键。
export function validateAccelerator(value: string): string {
  const parts = value
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) throw new Error("快捷键需要修饰键（如 Ctrl+Alt）加一个按键");
  const key = parts.at(-1)!;
  const modifiers = parts.slice(0, -1);
  if (modifiers.some((modifier) => !MODIFIERS.has(modifier.toLowerCase())))
    throw new Error("修饰键只支持 Ctrl / Alt / Shift / Cmd");
  if (MODIFIERS.has(key.toLowerCase()) || key.length > 12)
    throw new Error("快捷键末尾应当是字母、数字或功能键（如 X、3、F5）");
  return parts
    .map((part, index) =>
      index === parts.length - 1 ? normalizeKeyName(part) : normalizeModifier(part),
    )
    .join("+");
}

function normalizeModifier(part: string): string {
  const lower = part.toLowerCase();
  if (lower === "ctrl") return "Control";
  if (lower === "cmd") return "Command";
  if (lower === "commandorcontrol" || lower === "cmdorctrl")
    return "CommandOrControl";
  if (lower === "option") return "Alt";
  return part[0].toUpperCase() + part.slice(1).toLowerCase();
}

export function validPromptIds(): Set<string> {
  return new Set(Object.keys(prompts));
}

// 全局快捷键：按下即截屏，并按绑定的提示词自动发送到默认模型。
export class HotkeyManager {
  file: string;
  bindings: HotkeyBindingConfig[];
  errors = new Map<string, string>();
  private trigger: (binding: HotkeyBindingConfig) => void;
  private registrar: ShortcutRegistrar | undefined;
  // 提示词集合由调用方注入：内置种子与自定义提示词都能被绑定。
  private existingPrompts: (() => Set<string>) | undefined;

  constructor(
    directory: string,
    trigger: (binding: HotkeyBindingConfig) => void,
    registrar?: ShortcutRegistrar,
    existingPrompts?: () => Set<string>,
  ) {
    this.existingPrompts = existingPrompts;
    this.file = path.join(directory, "hotkeys.json");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stored = readJson<Partial<HotkeyFile>>(this.file, {});
    this.trigger = trigger;
    this.registrar = registrar;
    this.bindings = Array.isArray(stored.bindings)
      ? stored.bindings.filter(
          (binding) => binding && typeof binding.hotkey === "string",
        )
      : this.defaults();
    if (!Array.isArray(stored.bindings)) this.persist();
  }

  private defaults(): HotkeyBindingConfig[] {
    return [
      { id: crypto.randomUUID(), hotkey: "Control+Alt+X", promptId: "ACM_hard" },
      {
        id: crypto.randomUUID(),
        hotkey: "Control+Alt+V",
        promptId: "pattern_reasoning",
      },
    ];
  }

  private persist(): void {
    writeJson(this.file, { bindings: this.bindings });
  }

  registerAll(): void {
    if (!this.registrar) return;
    this.registrar.unregisterAll();
    this.errors.clear();
    for (const binding of this.bindings) {
      try {
        const accelerator = validateAccelerator(binding.hotkey);
        const ok = this.registrar.register(accelerator, () =>
          this.trigger(binding),
        );
        if (ok === false) throw new Error("注册失败，可能与其他应用冲突");
        binding.hotkey = accelerator;
      } catch (error) {
        this.errors.set(
          binding.id,
          error instanceof Error ? error.message : "快捷键注册失败",
        );
      }
    }
  }

  unregisterAll(): void {
    this.registrar?.unregisterAll();
  }

  save(id: string | undefined, hotkey: string, promptId: string): HotkeyBindingConfig[] {
    const accelerator = validateAccelerator(hotkey);
    const promptIds = this.existingPrompts
      ? this.existingPrompts()
      : validPromptIds();
    if (!promptIds.has(promptId)) throw new Error("提示词不存在");
    if (
      this.bindings.some(
        (binding) =>
          binding.id !== id &&
          binding.hotkey.toLowerCase() === accelerator.toLowerCase(),
      )
    )
      throw new Error("快捷键重复：" + accelerator);
    const existing = id ? this.bindings.find((binding) => binding.id === id) : undefined;
    if (id && !existing) throw new Error("快捷键不存在，请刷新");
    if (existing) {
      existing.hotkey = accelerator;
      existing.promptId = promptId;
    } else {
      this.bindings.push({
        id: crypto.randomUUID(),
        hotkey: accelerator,
        promptId,
      });
    }
    this.persist();
    this.registerAll();
    return this.bindings;
  }

  remove(id: string): HotkeyBindingConfig[] {
    this.bindings = this.bindings.filter((binding) => binding.id !== id);
    this.persist();
    this.registerAll();
    return this.bindings;
  }
}
