import {
  clipboard,
  desktopCapturer,
  screen,
  shell,
  systemPreferences,
} from "electron";
import type { CapturedImage, DisplayInfo } from "../shared/contracts.ts";
import type { NativeAdapter } from "./contracts.ts";
import { pickSource } from "./screen-source.ts";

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
      const all = screen.getAllDisplays();
      const display =
        all.find((item) => String(item.id) === String(displayId)) ||
        screen.getPrimaryDisplay();
      const index = Math.max(
        0,
        all.findIndex((item) => item.id === display.id),
      );
      const scale = Math.min(
        1,
        2560 /
          Math.max(
            display.size.width * display.scaleFactor,
            display.size.height * display.scaleFactor,
          ),
      );
      const thumbnail = {
        width: Math.round(display.size.width * display.scaleFactor * scale),
        height: Math.round(display.size.height * display.scaleFactor * scale),
      };
      const grab = (size: { width: number; height: number }) =>
        desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
      const sources = await grab(thumbnail);
      let source = pickSource(sources, String(display.id), index);
      if (sources.length && (!source || source.thumbnail.isEmpty())) {
        // 请求尺寸偏大时部分 Windows 驱动会返回空帧，减半再试一次。
        const retry = pickSource(
          await grab({
            width: Math.max(1, Math.round(thumbnail.width / 2)),
            height: Math.max(1, Math.round(thumbnail.height / 2)),
          }),
          String(display.id),
          index,
        );
        if (retry && !retry.thumbnail.isEmpty()) source = retry;
      }
      if (!source || source.thumbnail.isEmpty())
        throw new Error(
          process.platform === "win32"
            ? "暂时无法读取屏幕：请确认电脑已解锁、没在用远程桌面；关闭 HDR 或用 --disable-gpu 启动后重试"
            : "暂时无法读取屏幕，请确认电脑已解锁且显示器已连接",
        );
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
