import type {
  CapturedImage,
  ChatMessage,
  ChatStreamEvent,
  ConversationSummary,
  DeviceInfo,
  DisplayInfo,
  ModelSummary,
  PromptInfo,
  ProvidersInfo,
} from "../shared/contracts.ts";
import type { ChatRequest } from "./chat/service.ts";

export interface Device extends DeviceInfo {
  tokenHash: string;
}

export interface NativeAdapter {
  permission(): string;
  displays(): DisplayInfo[];
  capture(displayId?: string): Promise<CapturedImage>;
  openPermission(): Promise<void>;
  copy(text: string): void;
}

export type GatewayNative = Pick<
  NativeAdapter,
  "permission" | "displays" | "capture"
>;

export interface ProviderChanges {
  apiKey?: unknown;
  baseUrl?: unknown;
  name?: unknown;
  models?: unknown;
  apiType?: unknown;
  remove?: unknown;
}

// 网关对内置聊天层的最小依赖，测试用桩实现同一接口。
export interface GatewayChat {
  ready: boolean;
  error: string;
  models(): ModelSummary[];
  promptList(): PromptInfo[];
  list(): ConversationSummary[];
  create(title?: string): ConversationSummary;
  remove(id: string): void;
  rename(id: string, title: string): void;
  history(id: string): ChatMessage[];
  defaultModel(): string;
  setDefaultModel(modelId: string): void;
  setCurrentConversation(id: string | null): void;
  stopStream(conversationId: string): void;
  stream(
    request: ChatRequest,
    emit: (event: ChatStreamEvent) => void,
  ): Promise<void>;
  providersInfo(): ProvidersInfo;
  saveProvider(
    id: string,
    data: ProviderChanges,
  ): { success: true };
}

export interface CatalogProvider {
  id: string;
  name: string;
  legacyKey: string;
  envKey: string;
  baseUrl: string;
  apiType: string;
  models: string[];
  source: string;
  labels: Record<string, string>;
}

export interface Catalog {
  verifiedAt: string;
  providers: CatalogProvider[];
}
