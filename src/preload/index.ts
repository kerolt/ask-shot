import { contextBridge, ipcRenderer } from "electron";
import type { HotkeyBinding, PromptInfo, SnapBridge } from "../shared/contracts.ts";

const bridge: SnapBridge = {
  state: () => ipcRenderer.invoke("snap:state"),
  refreshCode: () => ipcRenderer.invoke("snap:refresh-code"),
  selectNetwork: (address) => ipcRenderer.invoke("snap:network", address),
  revoke: (id) => ipcRenderer.invoke("snap:revoke", id),
  pause: (value) => ipcRenderer.invoke("snap:pause", value),
  permission: () => ipcRenderer.invoke("snap:permission"),
  copyText: (text) => ipcRenderer.invoke("snap:copy-text", text),
  testCapture: () => ipcRenderer.invoke("snap:test-capture"),
  copyAddress: () => ipcRenderer.invoke("snap:copy"),
  openPhonePreview: () => ipcRenderer.invoke("snap:preview"),
  quit: () => ipcRenderer.invoke("snap:quit"),
  hotkeys: () => ipcRenderer.invoke("snap:hotkeys"),
  saveHotkey: (id, hotkey, promptId) =>
    ipcRenderer.invoke("snap:hotkeys:save", id, hotkey, promptId),
  removeHotkey: (id) => ipcRenderer.invoke("snap:hotkeys:remove", id),
  prompts: () => ipcRenderer.invoke("snap:prompts"),
  savePrompt: (id, data) => ipcRenderer.invoke("snap:prompts:save", id, data),
  deletePrompt: (id) => ipcRenderer.invoke("snap:prompts:remove", id),
  onHotkeyEvent: (callback) => {
    const listener = (
      _event: unknown,
      state: { text: string; error: boolean },
    ) => callback(state);
    ipcRenderer.on("snap:hotkey", listener);
    return () => ipcRenderer.removeListener("snap:hotkey", listener);
  },
};

contextBridge.exposeInMainWorld("snap", bridge);
export type { HotkeyBinding, PromptInfo };
