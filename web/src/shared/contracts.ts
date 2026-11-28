// Phone-facing copy of the shared contract types. Field names and JSON shapes
// mirror internal/contracts one for one; web/ stays self-contained so it can
// be built and embedded on its own.

export interface NetworkAddress {
  name: string;
  address: string;
}

export interface DisplayInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface CapturedImage {
  image: string;
  width: number;
  height: number;
  displayId: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
}

export type PublicDevice = DeviceInfo;

export interface PairingInfo {
  token: string;
  code: string;
  expiresAt: number;
}

// 手机端状态接口。服务端总是返回全部字段；客户端在断连时会保留旧的局部状态。
export interface StatusInfo {
  ready: boolean;
  paused: boolean;
  error: string;
  permission?: string;
  displays?: DisplayInfo[];
  maxImages?: number;
  disconnected?: boolean;
}

export interface ProviderInfo {
  id: string;
  name: string;
  models: string[];
  source: string;
  baseUrl: string;
  configured: boolean;
  custom: boolean;
  apiType: string;
}

export interface ProvidersInfo {
  verifiedAt: string;
  providers: ProviderInfo[];
}

export interface AvailableModels {
  available: boolean;
}

// ---- 内置聊天层 ----

export interface ModelSummary {
  id: string;
  name: string;
  providerName: string;
  configured: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images: string[];
  model: string;
  createdAt: number;
}

export interface PromptInfo {
  id: string;
  name: string;
  description: string;
  custom: boolean;
}

export interface PromptDetail extends PromptInfo {
  content: string;
}

export interface HotkeyBinding {
  id: string;
  hotkey: string;
  promptId: string;
  error?: string;
}

export interface HotkeyState {
  bindings: HotkeyBinding[];
  lastResult?: string;
  lastError?: boolean;
}

export type ChatStreamEvent =
  | { t: "start"; conversationId: string; userMessageId: string }
  | { t: "delta"; text: string }
  | { t: "done"; assistantMessageId: string; stopped: boolean }
  | { t: "error"; error: string };

export interface GatewayState {
  ready: boolean;
  error: string;
  paused: boolean;
  networks: NetworkAddress[];
  selectedAddress: string;
  baseUrl: string;
  pairingUrl: string;
  code: string;
  expiresAt: number;
  qr: string;
  devices: DeviceInfo[];
  permission: string;
  platform: string;
  harness: string;
}

export interface ConnectionState extends GatewayState {
  appName: string;
  appPath: string;
  packaged: boolean;
  backgroundAvailable: boolean;
}

export interface SnapBridge {
  state(): Promise<ConnectionState>;
  refreshCode(): Promise<ConnectionState>;
  selectNetwork(address: string): Promise<ConnectionState>;
  revoke(id: string): Promise<ConnectionState>;
  pause(value: boolean): Promise<ConnectionState>;
  permission(): Promise<void>;
  copyText(text: string): Promise<void>;
  testCapture(): Promise<{ width: number; height: number }>;
  copyAddress(): Promise<void>;
  openPhonePreview(): Promise<void>;
  quit(): Promise<void>;
  hotkeys(): Promise<{
    bindings: HotkeyBinding[];
    prompts: PromptInfo[];
  }>;
  saveHotkey(
    id: string | undefined,
    hotkey: string,
    promptId: string,
  ): Promise<{ bindings: HotkeyBinding[]; prompts: PromptInfo[] }>;
  removeHotkey(
    id: string,
  ): Promise<{ bindings: HotkeyBinding[]; prompts: PromptInfo[] }>;
  prompts(): Promise<PromptDetail[]>;
  savePrompt(
    id: string | undefined,
    data: { name: string; description: string; content: string },
  ): Promise<PromptDetail[]>;
  deletePrompt(id: string): Promise<PromptDetail[]>;
  onHotkeyEvent(callback: (state: { text: string; error: boolean }) => void): () => void;
}
