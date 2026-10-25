import {
  clipboard,
  desktopCapturer,
  screen,
  shell,
  systemPreferences,
} from "electron";
import type { CapturedImage, DisplayInfo } from "../shared/contracts.ts";
import type { NativeAdapter } from "./contracts.ts";

export function createNative(): NativeAdapter {
  let capturing = false;

  function permission(): string {
    return process.platform === "darwin"
      ? systemPreferences.getMediaAccessStatus("screen")
      : "granted";
  }

  function displays(): DisplayInfo[] {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((item, index) => ({
      id: String(item.id),
      name: item.label || "屏幕 " + (index + 1),
      width: item.size.width,
      height: item.size.height,
      primary: item.id === primary,
    }));
  }

  async function capture(displayId?: string): Promise<CapturedImage> {
    if (capturing) throw new Error("正在截屏，请稍候");
    capturing = true;
    try {
      if (permission() !== "granted") {
        throw new Error(
          permission() === "not-determined"
            ? "尚未授权屏幕录制：请点「检查截屏」，在系统弹窗里选择允许"
            : "屏幕录制权限已被系统拒绝：请在 系统设置 › 隐私与安全性 › 屏幕录制 中允许，并完全退出后重启应用",
        );
      }
      const display =
        screen
          .getAllDisplays()
          .find((item) => String(item.id) === String(displayId)) ||
        screen.getPrimaryDisplay();
      const scale = Math.min(
        1,
        2560 /
          Math.max(
            display.size.width * display.scaleFactor,
            display.size.height * display.scaleFactor,
          ),
      );
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: {
          width: Math.round(display.size.width * display.scaleFactor * scale),
          height: Math.round(display.size.height * display.scaleFactor * scale),
        },
      });
      const source = sources.find(
        (item) => item.display_id === String(display.id),
      );
      if (!source || source.thumbnail.isEmpty())
        throw new Error("暂时无法读取屏幕，请确认电脑已解锁且显示器已连接");
      const size = source.thumbnail.getSize();
      return {
        image:
          "data:image/jpeg;base64," +
          source.thumbnail.toJPEG(92).toString("base64"),
        width: size.width,
        height: size.height,
        displayId: String(display.id),
      };
    } finally {
      capturing = false;
    }
  }

  return {
    permission,
    displays,
    capture,
    async openPermission() {
      if (process.platform === "darwin") {
        await shell.openExternal(
          "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        );
      }
    },
    copy(text: string) {
      clipboard.writeText(String(text));
    },
  };
}
