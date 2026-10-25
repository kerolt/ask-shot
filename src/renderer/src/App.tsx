import { Eye, LogOut, PauseCircle, PlayCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnectionState, SnapBridge } from "../../shared/contracts.ts";
import { DevicesSection, type DeviceRow } from "./components/DevicesSection.tsx";
import { HostPanel, type HostStatus } from "./components/HostPanel.tsx";
import { HotkeySection } from "./components/HotkeySection.tsx";
import { ManualSection } from "./components/ManualSection.tsx";
import { QrSection } from "./components/QrSection.tsx";
import { Button } from "../../ui/components/button.tsx";

declare global {
  interface Window {
    snap: SnapBridge;
  }
}

// 窗口为无标题栏样式：顶部拖拽条高度按平台对齐系统控件。
const isDarwin = navigator.userAgent.includes("Macintosh");

interface Notice {
  text: string;
  error: boolean;
  source: "action" | "system";
}

function deviceActivity(lastSeen: number): string {
  const minutes = Math.floor((Date.now() - lastSeen) / 60000);
  if (minutes < 1) return "刚刚访问";
  if (minutes < 60) return minutes + " 分钟前访问";
  if (minutes < 1440) return Math.floor(minutes / 60) + " 小时前访问";
  return Math.floor(minutes / 1440) + " 天前访问";
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method .*?: /, "")
    : String(error);
}

function statusOf(state: ConnectionState | null): HostStatus {
  if (state?.error) return { text: "启动失败", variant: "destructive" };
  if (state?.paused) return { text: "手机访问已暂停", variant: "secondary" };
  if (state && !state.networks.length)
    return { text: "电脑未联网", variant: "secondary" };
  if (state?.ready) return { text: "可以连接手机", variant: "success" };
  return { text: "正在启动", variant: "secondary" };
}

function coverTextOf(state: ConnectionState | null): string {
  if (state?.error) return "启动失败";
  if (state?.paused) return "恢复访问后可扫码";
  if (state && !state.networks.length) return "请先连接 Wi-Fi 或有线网络";
  return "正在启动…";
}

export function App() {
  const [state, setState] = useState<ConnectionState | null>(null);
  const [notice, setNotice] = useState<Notice>({
    text: "",
    error: false,
    source: "action",
  });
  const [testing, setTesting] = useState(false);
  const busy = useRef(false);

  const applyState = useCallback((next: ConnectionState) => {
    setState(next);
    if (next.error)
      setNotice({ text: next.error, error: true, source: "system" });
    else if (!next.networks.length)
      setNotice({
        text: "请先连接 Wi-Fi 或有线网络。",
        error: true,
        source: "system",
      });
    else
      setNotice((previous) =>
        previous.source === "system"
          ? { text: "", error: false, source: "action" }
          : previous,
      );
  }, []);

  useEffect(() => {
    let stopped = false;
    const refresh = async () => {
      try {
        const next = await window.snap.state();
        if (!stopped) applyState(next);
      } catch (error) {
        if (!stopped)
          setNotice({
            text: errorMessage(error),
            error: true,
            source: "system",
          });
      }
    };
    void refresh();
    const timer = setInterval(refresh, 2500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [applyState]);

  const run = useCallback(
    async (task: () => Promise<unknown>, success?: string) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const result = await task();
        if (success)
          setNotice({ text: success, error: false, source: "action" });
        if (result && typeof result === "object" && "networks" in result)
          applyState(result as ConnectionState);
      } catch (error) {
        setNotice({ text: errorMessage(error), error: true, source: "action" });
      } finally {
        busy.current = false;
      }
    },
    [applyState],
  );

  const online = Boolean(
    state?.ready && !state.paused && !state.error && state.networks.length,
  );

  useEffect(() => {
    return window.snap.onHotkeyEvent((event) =>
      setNotice({ text: event.text, error: event.error, source: "system" }),
    );
  }, []);

  const devices: DeviceRow[] = (state?.devices ?? []).map((device) => ({
    id: device.id,
    name: device.name,
    activity: deviceActivity(device.lastSeen),
  }));

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {/* 无标题栏窗口的拖拽条：高度对应 macOS 红绿灯 / Windows overlay 控件。 */}
      <div
        aria-hidden="true"
        id="drag-strip"
        className={
          "w-full shrink-0 [-webkit-app-region:drag] " +
          (isDarwin ? "h-7" : "h-9")
        }
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <HostPanel
          state={state}
          status={statusOf(state)}
          testing={testing}
          onPermission={() => void run(() => window.snap.permission())}
          onCopyPath={() =>
            void run(
              () => window.snap.copyText(state?.appPath || ""),
              "已复制 App 路径",
            )
          }
          onTest={() => {
            if (testing) return;
            setTesting(true);
            void window.snap
              .testCapture()
              .then((result) =>
                setNotice({
                  text:
                    "截屏成功 · " +
                    result.width +
                    " × " +
                    result.height +
                    "，可以在手机上开始使用。",
                  error: false,
                  source: "action",
                }),
              )
              .catch((error: unknown) =>
                setNotice({
                  text: errorMessage(error),
                  error: true,
                  source: "action",
                }),
              )
              .finally(() => setTesting(false));
          }}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <main className="flex-1 overflow-y-auto px-6 py-6">
            <header className="mb-5">
              <h1 className="text-xl font-semibold tracking-tight">连接手机</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                手机负责提问，电脑提供屏幕。
              </p>
            </header>

            <div className="grid gap-5 xl:grid-cols-[auto_1fr]">
              <QrSection
                qr={state?.qr ?? ""}
                online={online}
                coverText={coverTextOf(state)}
                expiresAt={state?.expiresAt ?? Date.now()}
                onRefresh={() =>
                  void run(
                    () => window.snap.refreshCode(),
                    "连接码已更新，已配对设备不受影响。",
                  )
                }
              />
              <div className="flex flex-col gap-5">
                <DevicesSection
                  devices={devices}
                  paused={Boolean(state?.paused)}
                  onRevoke={(id) =>
                    void run(
                      () => window.snap.revoke(id),
                      "已取消配对。这台设备需重新扫码连接。",
                    )
                  }
                />
                <p
                  id="notice"
                  role="status"
                  aria-live="polite"
                  className={
                    "min-h-5 text-sm " +
                    (notice.error ? "text-destructive" : "text-muted-foreground")
                  }
                >
                  {notice.text}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-5">
              <HotkeySection
                onNotice={(text, error) =>
                  setNotice({ text, error: error ?? false, source: "action" })
                }
              />
            </div>
            <div className="mt-5">
              <ManualSection
                state={state}
                onCopy={() =>
                  void run(
                    () => window.snap.copyAddress(),
                    "连接地址已复制。手机浏览器打开后，输入连接码即可。",
                  )
                }
                onSelectNetwork={(address) =>
                  void run(() => window.snap.selectNetwork(address))
                }
              />
            </div>
          </main>

          <footer className="flex items-center justify-between border-t border-border bg-card px-6 py-3">
            <Button
              id="preview"
              variant="ghost"
              size="sm"
              disabled={!online}
              onClick={() => void run(() => window.snap.openPhonePreview())}
            >
              <Eye aria-hidden="true" />
              预览手机端
            </Button>
            <div className="flex items-center gap-1">
              <Button
                id="pause"
                variant="ghost"
                size="sm"
                onClick={() => void run(() => window.snap.pause(!state?.paused))}
              >
                {state?.paused ? (
                  <PlayCircle aria-hidden="true" />
                ) : (
                  <PauseCircle aria-hidden="true" />
                )}
                {state?.paused ? "恢复手机访问" : "暂停手机访问"}
              </Button>
              <Button
                id="quit"
                variant="ghost"
                size="sm"
                onClick={() => void window.snap.quit()}
              >
                <LogOut aria-hidden="true" />
                退出
              </Button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
