// Desktop-facing copies of the stable bridge contract. Field names mirror the
// Go contracts one for one; arrays are normalized to always be present so
// components can render without null checks.

export interface NetworkAddress {
  name: string;
  address: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
}

export interface DisplayInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  primary: boolean;
}

// ConnectionState mirrors Go contracts.StateResult plus the desktop-only
// metadata (appPath / packaged / backgroundAvailable).
export interface ConnectionState {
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
  appName: string;
  appPath: string;
  version: string;
  packaged: boolean;
  backgroundAvailable: boolean;
}

export type UpdateStatus =
  | "disabled"
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "verifying"
  | "installing"
  | "ready"
  | "error";

// UpdateState mirrors Go contracts.UpdateState.
export interface UpdateState {
  currentVersion: string;
  status: UpdateStatus;
  version: string;
  notes: string;
  publishedAt: number;
  progress: number;
  downloaded: number;
  total: number;
  error: string;
  canUpdate: boolean;
  revision: number;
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

export interface PromptChanges {
  name: string;
  description: string;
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
  prompts: PromptInfo[];
}

export interface HotkeyEvent {
  text: string;
  error: boolean;
}

export interface CaptureResult {
  width: number;
  height: number;
}

export interface LogEntry {
  level: string;
  event: string;
  where?: string;
  message: string;
}

/**
 * SnapBridge is the window.snap.* surface the desktop components call. The
 * implementation in bridge.ts talks to generated Wails bindings, so components
 * do not need to know how the bridge is produced.
 */
export interface SnapBridge {
  state(): Promise<ConnectionState>;
  refreshCode(): Promise<ConnectionState>;
  selectNetwork(address: string): Promise<ConnectionState>;
  revoke(id: string): Promise<ConnectionState>;
  pause(value: boolean): Promise<ConnectionState>;
  permission(): Promise<void>;
  copyText(text: string): Promise<void>;
  testCapture(): Promise<CaptureResult>;
  copyAddress(): Promise<void>;
  openPhonePreview(): Promise<void>;
  quit(): Promise<void>;
  hotkeys(): Promise<HotkeyState>;
  saveHotkey(
    id: string | undefined,
    hotkey: string,
    promptId: string,
  ): Promise<HotkeyState>;
  removeHotkey(id: string): Promise<HotkeyState>;
  prompts(): Promise<PromptDetail[]>;
  savePrompt(
    id: string | undefined,
    data: PromptChanges,
  ): Promise<PromptDetail[]>;
  deletePrompt(id: string): Promise<PromptDetail[]>;
  log(entry: LogEntry): Promise<void>;
  onHotkeyEvent(callback: (state: HotkeyEvent) => void): () => void;
  updateState(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  installUpdate(): Promise<UpdateState>;
  restartUpdate(): Promise<void>;
  openReleasePage(): Promise<void>;
  onUpdateEvent(callback: (state: UpdateState) => void): () => void;
  onUpdateOpen(callback: () => void): () => void;
}
