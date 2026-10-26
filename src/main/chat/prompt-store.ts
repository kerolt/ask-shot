import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "../pairing.ts";

export interface CustomPrompt {
  id: string;
  name: string;
  description: string;
  content: string;
}

interface PromptFile {
  custom: CustomPrompt[];
}

export interface PromptChanges {
  name?: unknown;
  description?: unknown;
  content?: unknown;
}

const ID = /^custom-[0-9a-f]{8}$/;
const NAME_MAX = 60;
const DESCRIPTION_MAX = 200;
const CONTENT_MAX = 8000;

export function isCustomPromptId(id: string): boolean {
  return ID.test(id);
}

function parseName(value: unknown, fallback?: string): string {
  const name =
    typeof value === "string" ? value.trim().replace(/\s+/g, " ") : fallback;
  if (!name) throw new Error("请填写提示词名称");
  if (name.length > NAME_MAX)
    throw new Error("提示词名称不能超过 " + NAME_MAX + " 个字符");
  return name;
}

function parseDescription(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") throw new Error("提示词说明格式不正确");
  const description = value.trim();
  if (description.length > DESCRIPTION_MAX)
    throw new Error("提示词说明不能超过 " + DESCRIPTION_MAX + " 个字符");
  return description;
}

function parseContent(value: unknown, fallback?: string): string {
  const content =
    typeof value === "string" ? value.trim() : fallback?.trim() || "";
  if (!content) throw new Error("请填写提示词内容");
  if (content.length > CONTENT_MAX)
    throw new Error("提示词内容不能超过 " + CONTENT_MAX + " 个字符");
  return content;
}

// 自定义提示词保存在 userData 的 prompts.json；内置种子来自
// config/prompts.json，只读且优先展示。
export class PromptStore {
  file: string;
  data: PromptFile;

  constructor(directory: string) {
    this.file = path.join(directory, "prompts.json");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stored = readJson<Partial<PromptFile>>(this.file, {});
    this.data = {
      custom: Array.isArray(stored.custom)
        ? stored.custom.filter(
            (prompt) =>
              prompt &&
              isCustomPromptId(prompt.id) &&
              typeof prompt.name === "string" &&
              typeof prompt.content === "string",
          )
        : [],
    };
  }

  list(): CustomPrompt[] {
    return this.data.custom;
  }

  find(id: string): CustomPrompt | undefined {
    return this.data.custom.find((prompt) => prompt.id === id);
  }

  save(id: string | undefined, changes: PromptChanges): CustomPrompt {
    if (id === undefined) {
      const prompt: CustomPrompt = {
        id: this.createId(),
        name: parseName(changes.name),
        description: parseDescription(changes.description),
        content: parseContent(changes.content),
      };
      this.data.custom.push(prompt);
      this.persist();
      return prompt;
    }
    const prompt = this.find(id);
    if (!prompt) throw new Error("提示词不存在，请刷新页面");
    prompt.name = parseName(changes.name, prompt.name);
    prompt.description = parseDescription(changes.description);
    prompt.content = parseContent(changes.content, prompt.content);
    this.persist();
    return prompt;
  }

  remove(id: string): void {
    const index = this.data.custom.findIndex((prompt) => prompt.id === id);
    if (index === -1) throw new Error("提示词不存在，请刷新页面");
    this.data.custom.splice(index, 1);
    this.persist();
  }

  private createId(): string {
    for (;;) {
      const id = "custom-" + crypto.randomBytes(4).toString("hex");
      if (!this.find(id)) return id;
    }
  }

  private persist(): void {
    writeJson(this.file, this.data);
  }
}
