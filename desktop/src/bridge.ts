import * as Business from "./generated/github.com/kerolt/ask-shot/internal/shell/businessbridge.js";
import * as Diagnostic from "./generated/github.com/kerolt/ask-shot/internal/shell/diagnosticbridge.js";
import type {
  HotkeyState as GeneratedHotkeyState,
  LogEntry as GeneratedLogEntry,
  PromptDetail as GeneratedPromptDetail,
  PromptInfo as GeneratedPromptInfo,
  StateResult as GeneratedStateResult,
  UpdateState as GeneratedUpdateState,
} from "./generated/github.com/kerolt/ask-shot/internal/contracts/models.js";
import type {
  ConnectionState,
  HotkeyBinding,
  HotkeyState,
  LogEntry,
  PromptDetail,
  PromptInfo,
  SnapBridge,
  UpdateState,
  UpdateStatus,
} from "./contracts.ts";
// The Wails asset server injects the runtime at this absolute URL. It is not a
// file on disk, so TypeScript cannot resolve it and the error is expected.
// @ts-expect-error - /wails/runtime.js is provided by Wails at runtime.
import { Events } from "/wails/runtime.js";

// hotkeyEventName matches the Go constant in internal/shell/hotkeys.go.
const hotkeyEventName = "hotkey";
// updateEventName and updateOpenEventName match the Go constants in
// internal/shell/update.go.
const updateEventName = "update";
const updateOpenEventName = "update-open";

function toState(state: GeneratedStateResult): ConnectionState {
  return {
    ...state,
    networks: state.networks ?? [],
    devices: state.devices ?? [],
    qr: state.qr ?? "",
    harness: state.harness ?? "",
    appPath: state.appPath ?? "",
  };
}

function toPromptInfo(prompt: GeneratedPromptInfo): PromptInfo {
  return {
    id: prompt.id,
    name: prompt.name,
    description: prompt.description,
    custom: prompt.custom,
  };
}

function toPromptDetail(prompt: GeneratedPromptDetail): PromptDetail {
  return {
    ...toPromptInfo(prompt),
    content: prompt.content,
  };
}

function toBinding(binding: {
  id: string;
  hotkey: string;
  promptId: string;
  error?: string;
}): HotkeyBinding {
  return {
    id: binding.id,
    hotkey: binding.hotkey,
    promptId: binding.promptId,
    ...(binding.error ? { error: binding.error } : {}),
  };
}

function toHotkeyState(state: GeneratedHotkeyState): HotkeyState {
  return {
    bindings: (state.bindings ?? []).map(toBinding),
    prompts: (state.prompts ?? []).map(toPromptInfo),
  };
}

function toUpdateState(state: GeneratedUpdateState): UpdateState {
  return {
    currentVersion: state.currentVersion ?? "",
    status: (state.status as UpdateStatus) ?? "disabled",
    version: state.version ?? "",
    notes: state.notes ?? "",
    publishedAt: state.publishedAt ?? 0,
    progress: state.progress ?? 0,
    downloaded: state.downloaded ?? 0,
    total: state.total ?? 0,
    error: state.error ?? "",
    canUpdate: Boolean(state.canUpdate),
    revision: state.revision ?? 0,
  };
}

/**
 * Bridge implements the window.snap.* surface used by the desktop components.
 * Only this file knows about the generated Wails bindings and runtime events.
 */
export const Bridge: SnapBridge = {
  state: async () => toState(await Business.State()),
  refreshCode: async () => toState(await Business.RefreshCode()),
  selectNetwork: async (address) => toState(await Business.SelectNetwork(address)),
  revoke: async (id) => toState(await Business.Revoke(id)),
  pause: async (value) => toState(await Business.Pause(value)),
  permission: () => Business.Permission(),
  copyText: (text) => Business.CopyText(text),
  testCapture: () => Business.TestCapture(),
  copyAddress: () => Business.CopyAddress(),
  openPhonePreview: () => Business.OpenPhonePreview(),
  quit: () => Business.Quit(),
  hotkeys: async () => toHotkeyState(await Business.Hotkeys()),
  saveHotkey: async (id, hotkey, promptId) =>
    toHotkeyState(
      await Business.SaveHotkey({ id: id ?? "", hotkey, promptId }),
    ),
  removeHotkey: async (id) =>
    toHotkeyState(await Business.RemoveHotkey(id)),
  prompts: async () => ((await Business.Prompts()) ?? []).map(toPromptDetail),
  savePrompt: async (id, data) =>
    ((await Business.SavePrompt(id ?? "", data)) ?? []).map(toPromptDetail),
  deletePrompt: async (id) =>
    ((await Business.DeletePrompt(id)) ?? []).map(toPromptDetail),
  // Front-end failures use the diagnostic bridge; a logging failure must never
  // bring down the UI path that reported it.
  log: async (entry: LogEntry) => {
    try {
      await Diagnostic.Log(entry as GeneratedLogEntry);
    } catch {
      // Diagnostics are best-effort by design.
    }
  },
  onHotkeyEvent: (callback) => {
    if (!Events?.On) return () => undefined;
    return Events.On<{ text?: string; error?: boolean }>(
      hotkeyEventName,
      (event: { data?: { text?: string; error?: boolean } }) => {
        callback({
          text: String(event.data?.text ?? ""),
          error: Boolean(event.data?.error),
        });
      },
    );
  },
  updateState: async () => toUpdateState(await Business.UpdateState()),
  checkUpdate: async () => toUpdateState(await Business.CheckUpdate()),
  installUpdate: async () => toUpdateState(await Business.InstallUpdate()),
  restartUpdate: () => Business.RestartUpdate(),
  openReleasePage: () => Business.OpenReleasePage(),
  onUpdateEvent: (callback) => {
    if (!Events?.On) return () => undefined;
    return Events.On<GeneratedUpdateState>(
      updateEventName,
      (event: { data?: GeneratedUpdateState }) => {
        if (!event.data) return;
        callback(toUpdateState(event.data));
      },
    );
  },
  onUpdateOpen: (callback) => {
    if (!Events?.On) return () => undefined;
    return Events.On(updateOpenEventName, () => callback());
  },
};

declare global {
  interface Window {
    snap: SnapBridge;
  }
}

window.snap = Bridge;
