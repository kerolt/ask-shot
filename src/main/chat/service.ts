import { streamText } from "ai";
import path from "node:path";
import { readJson, writeJson } from "../pairing.ts";
import type { ModelMessage } from "ai";
import type {
  ChatMessage,
  ChatStreamEvent,
  ConversationSummary,
  ModelSummary,
  PromptDetail,
  PromptInfo,
  ProvidersInfo,
} from "../../shared/contracts.ts";
import promptsConfig from "../../../config/prompts.json" with { type: "json" };
import { scope } from "../product-scope.ts";
import { PromptStore, isCustomPromptId, type PromptChanges } from "./prompt-store.ts";
import { ProviderStore } from "./provider-store.ts";
import { modelSummaries, resolveModel } from "./providers.ts";
import { ChatStore } from "./store.ts";

export interface ChatRequest {
  conversationId?: string;
  model?: unknown;
  content?: unknown;
  images?: unknown;
  promptId?: unknown;
}

interface PromptSeed {
  name?: unknown;
  content?: unknown;
  description?: unknown;
}

// 内置聊天层：会话存储 + 提供方配置 + AI SDK 流式转发，全部跑在主进程里。
function mediaTypeOf(dataUrl: string): string {
  const match = /^data:([^;,]+)/.exec(dataUrl);
  return match?.[1] || "image/jpeg";
}

interface ServiceSettings {
  model?: string;
}

export class ChatService {
  ready = false;
  error = "";
  conversations: ChatStore;
  providers: ProviderStore;
  directory: string;
  private settings: ServiceSettings;
  private active = new Map<string, AbortController>();
  // 手机端上报的“当前打开的对话”：快捷键截图追加到这里，避免每次新建。
  private phoneConversation?: string;
  private prompts: Record<string, PromptSeed> = {};
  private promptStore: PromptStore;

  constructor(
    directory: string,
    options: { legacyDirectory?: string } = {},
  ) {
    this.directory = directory;
    this.conversations = new ChatStore(path.join(directory, "chat"));
    this.providers = new ProviderStore(
      path.join(directory, "providers"),
      options,
    );
    this.settings = readJson<ServiceSettings>(
      path.join(directory, "settings.json"),
      {},
    );
    this.promptStore = new PromptStore(path.join(directory, "prompts"));
    this.rebuildPrompts();
    // 目录调整后已保存的默认模型可能不再存在，清空并回退到首个可用模型。
    if (
      this.settings.model &&
      !resolveModel(this.providers, this.settings.model)
    ) {
      this.settings.model = "";
      writeJson(path.join(directory, "settings.json"), this.settings);
    }
  }

  start(): void {
    this.ready = true;
  }

  stop(): void {
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
    this.conversations.close();
    this.ready = false;
  }

  promptList(): PromptInfo[] {
    return this.promptsDetail().map(({ id, name, description, custom }) => ({
      id,
      name,
      description,
      custom,
    }));
  }

  promptsDetail(): PromptDetail[] {
    return Object.entries(this.prompts).map(([id, prompt]) => ({
      id,
      name: String(prompt.name || id),
      description: String(prompt.description || ""),
      content: String(prompt.content || ""),
      custom: isCustomPromptId(id),
    }));
  }

  savePrompt(id: string | undefined, changes: PromptChanges): PromptDetail[] {
    this.promptStore.save(id, changes);
    this.rebuildPrompts();
    return this.promptsDetail();
  }

  deletePrompt(id: string): PromptDetail[] {
    this.promptStore.remove(id);
    this.rebuildPrompts();
    return this.promptsDetail();
  }

  // 内置种子在前、自定义在后合并；自定义内容直接参与流式请求。
  private rebuildPrompts(): void {
    const merged: Record<string, PromptSeed> = {
      ...(promptsConfig as Record<string, PromptSeed>),
    };
    for (const prompt of this.promptStore.list())
      merged[prompt.id] = {
        name: prompt.name,
        description: prompt.description,
        content: prompt.content,
      };
    this.prompts = merged;
  }

  providersInfo(): ProvidersInfo {
    return this.providers.info();
  }

  saveProvider(
    id: string,
    changes: Parameters<ProviderStore["save"]>[1],
  ): { success: true } {
    return this.providers.save(id, changes);
  }

  models(): ModelSummary[] {
    return modelSummaries(this.providers);
  }

  list(): ConversationSummary[] {
    return this.conversations.list();
  }

  create(title = "新对话"): ConversationSummary {
    return this.conversations.create(title);
  }

  remove(id: string): void {
    this.conversations.delete(id);
  }

  rename(id: string, title: string): void {
    if (!title.trim()) throw new Error("标题不能为空");
    this.conversations.rename(id, title.trim().slice(0, 60));
  }

  history(id: string): ChatMessage[] {
    return this.conversations.messages(id);
  }

  stopStream(conversationId: string): void {
    this.active.get(conversationId)?.abort();
  }

  defaultModel(): string {
    return this.settings.model || "";
  }

  setDefaultModel(modelId: string): void {
    if (modelId && !resolveModel(this.providers, modelId))
      throw new Error("模型不存在");
    this.settings.model = modelId;
    writeJson(path.join(this.directory, "settings.json"), this.settings);
  }

  setCurrentConversation(id: string | null): void {
    if (id && !this.conversations.exists(id))
      throw new Error("对话不存在");
    this.phoneConversation = id || undefined;
  }

  currentConversation(): string | undefined {
    return this.phoneConversation &&
      this.conversations.exists(this.phoneConversation)
      ? this.phoneConversation
      : undefined;
  }

  // 快捷键截图发送：使用默认模型与绑定提示词，追加到手机当前打开的
  // 对话；手机没有打开任何对话时才新建。
  async sendCapture(
    promptId: string,
    image: string,
  ): Promise<{ conversationId: string; appended: boolean }> {
    const modelId = this.defaultModel();
    if (!modelId || !resolveModel(this.providers, modelId))
      throw new Error("尚未选择可用模型，请先在手机上发起一次对话");
    const target = this.currentConversation();
    let conversationId = target || "";
    let failure = "";
    await this.stream(
      {
        model: modelId,
        content: "",
        images: [image],
        promptId,
        conversationId: target,
      },
      (event) => {
        if (event.t === "start") conversationId = event.conversationId;
        if (event.t === "error") failure = event.error;
      },
    );
    if (failure) throw new Error(failure);
    return { conversationId, appended: Boolean(target) };
  }

  // 流式对话。emit 由网关的 SSE 路由提供；返回后流已结束（完成、停止或失败）。
  async stream(
    request: ChatRequest,
    emit: (event: ChatStreamEvent) => void,
  ): Promise<void> {
    const modelId = String(request.model || "").trim();
    const content = String(request.content || "");
    const images = Array.isArray(request.images)
      ? request.images.filter(
          (image: unknown): image is string =>
            typeof image === "string" &&
            image.startsWith("data:image/") &&
            image.length < 12_000_000,
        )
      : [];
    if (!modelId) throw new Error("请先选择模型");
    if (!content.trim() && !images.length)
      throw new Error("请输入问题或添加截图");
    if (images.length > scope.maxImages)
      throw new Error("最多发送 " + scope.maxImages + " 张图片");
    const resolved = resolveModel(this.providers, modelId);
    if (!resolved) throw new Error("模型不存在，请在模型设置中检查");

    const conversationId =
      typeof request.conversationId === "string" &&
      this.conversations.exists(request.conversationId)
        ? request.conversationId
        : this.conversations.create(
            content.trim().replace(/\s+/g, " ").slice(0, 24) || "截图对话",
          ).id;
    const userMessage = this.conversations.append(conversationId, {
      role: "user",
      content,
      images,
      model: modelId,
    });
    emit({ t: "start", conversationId, userMessageId: userMessage.id });

    const controller = new AbortController();
    this.active.set(conversationId, controller);
    let text = "";
    let stopped = false;
    try {
      // AI SDK v7：系统提示词走 instructions，不放进 messages。
      const promptId = String(request.promptId || "");
      const prompt = promptId ? this.prompts[promptId] : undefined;
      const instructions =
        prompt && typeof prompt.content === "string" ? prompt.content : "";
      const messages = this.buildMessages(conversationId);
      const result = streamText({
        model: resolved.model,
        messages,
        ...(instructions ? { instructions } : {}),
        abortSignal: controller.signal,
      });
      for await (const delta of result.textStream) {
        text += delta;
        emit({ t: "delta", text: delta });
      }
    } catch (error) {
      if (controller.signal.aborted) stopped = true;
      else {
        emit({
          t: "error",
          error:
            error instanceof Error
              ? error.message || "模型服务请求失败"
              : "模型服务请求失败",
        });
        return;
      }
    } finally {
      this.active.delete(conversationId);
    }
    const stoppedFinally = stopped || controller.signal.aborted;
    const assistant = this.conversations.append(conversationId, {
      role: "assistant",
      content: text,
      model: modelId,
    });
    emit({ t: "done", assistantMessageId: assistant.id, stopped: stoppedFinally });
  }

  private buildMessages(conversationId: string): ModelMessage[] {
    return this.conversations.messages(conversationId).map((stored) => {
      if (stored.role === "user" && stored.images.length) {
        return {
          role: "user" as const,
          content: [
            ...((stored.content
              ? [{ type: "text" as const, text: stored.content }]
              : []) as Array<{ type: "text"; text: string }>),
            ...stored.images.map((image) => ({
              type: "file" as const,
              data: image,
              mediaType: mediaTypeOf(image),
            })),
          ],
        };
      }
      return { role: stored.role, content: stored.content };
    });
  }
}
