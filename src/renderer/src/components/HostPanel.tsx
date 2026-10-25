import { MonitorSmartphone, ScanLine } from "lucide-react";
import { Badge, type BadgeVariant } from "../../../ui/components/badge.tsx";
import { Button } from "../../../ui/components/button.tsx";
import type { ConnectionState } from "../../../shared/contracts.ts";

// 无标题栏窗口：侧栏标题带即拖拽区；macOS 红绿灯下移到带内，左侧留白避让。
const isDarwin = navigator.userAgent.includes("Macintosh");

export interface HostStatus {
  text: string;
  variant: BadgeVariant;
}

interface HostPanelProps {
  state: ConnectionState | null;
  status: HostStatus;
  testing: boolean;
  onPermission: () => void;
  onTest: () => void;
  onCopyPath: () => void;
}

export function HostPanel({
  state,
  status,
  testing,
  onPermission,
  onTest,
  onCopyPath,
}: HostPanelProps) {
  const granted = state?.permission === "granted";
  const pending = state?.permission === "not-determined";
  const devMode = state ? !state.packaged : false;
  return (
    <aside className="hidden w-72 shrink-0 flex-col border-r border-border bg-card md:flex">
      <div
        className={
          "flex h-14 shrink-0 items-center gap-2.5 px-6 [-webkit-app-region:drag] " +
          (isDarwin ? "pl-[96px]" : "")
        }
      >
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ScanLine className="size-4.5" aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold tracking-tight">
          Snap-Solver
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-5 px-6 pb-6 pt-5">
        <div
          className="flex h-32 items-center justify-center rounded-lg border border-border bg-muted/60"
          aria-hidden="true"
        >
          <MonitorSmartphone className="size-14 text-primary/35" />
        </div>

        <div className="space-y-2.5">
          <h2 className="text-sm font-semibold">这台电脑</h2>
          <Badge id="service-status" variant={status.variant} role="status">
            {status.text}
          </Badge>
        </div>

        <div className="rounded-lg border border-border bg-muted/40 p-4">
          <div className="flex items-center gap-2">
            <span
              id="permission-icon"
              aria-hidden="true"
              className={
                "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold " +
                (granted
                  ? "bg-success/15 text-success"
                  : "bg-amber-500/15 text-amber-600")
              }
            >
              {granted ? "✓" : "!"}
            </span>
            <span id="permission-title" className="text-sm">
              {granted ? "已允许截屏" : "截屏未授权"}
            </span>
          </div>
          <p
            id="permission-hint"
            className="mt-2 text-xs leading-relaxed text-muted-foreground"
          >
            {granted
              ? ""
              : pending
                ? "点击「检查截屏」，在系统弹窗里选择允许。"
                : devMode
                  ? "开发模式由 node_modules 里的 Electron 请求录屏：系统设置里要允许的是 Electron，不是 Snap-Solver。"
                  : "在系统设置中允许 " +
                    (state?.appName || "这个应用") +
                    " 录屏，然后重启。"}
          </p>
          {devMode && state?.platform === "darwin" && !granted && (
            <details className="mt-2 rounded-md bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none font-medium">
                开启步骤
              </summary>
              <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 leading-relaxed">
                <li>
                  打开 系统设置 › 隐私与安全性 › 屏幕录制，允许
                  Electron（开关已开时先关闭再打开）。
                </li>
                <li>
                  列表里没有 Electron 时点「+」，按 Cmd+Shift+G 粘贴路径添加：
                  <span className="mt-1 flex items-center gap-1">
                    <code
                      id="app-path"
                      className="min-w-0 flex-1 truncate rounded bg-card px-1.5 py-0.5 text-[11px]"
                    >
                      {state.appPath}
                    </code>
                    <Button
                      id="copy-app-path"
                      variant="ghost"
                      size="sm"
                      onClick={onCopyPath}
                    >
                      复制
                    </Button>
                  </span>
                </li>
                <li>
                  完全退出后重新启动（开发模式需 Ctrl+C 结束 npm run dev
                  再启动），权限只在启动时生效。
                </li>
                <li>
                  仍不生效时，把运行命令的终端 App（Terminal / iTerm / VS Code
                  等）也加入屏幕录制。
                </li>
              </ol>
            </details>
          )}
          <div className="mt-2 flex items-center justify-end gap-1">
            {state?.platform === "darwin" && !granted && (
              <Button
                id="permission"
                variant="ghost"
                size="sm"
                onClick={onPermission}
              >
                开启权限
              </Button>
            )}
            <Button
              id="test"
              variant="ghost"
              size="sm"
              disabled={testing}
              onClick={onTest}
            >
              {testing ? "检查中…" : "检查截屏"}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex h-14 shrink-0 items-center gap-2 border-t border-border px-6 text-xs text-muted-foreground">
        <span aria-hidden="true">↳</span>
        <span id="background-note">
          {state?.backgroundAvailable === false
            ? "关闭窗口将退出 App"
            : "关闭窗口后继续运行"}
        </span>
      </div>
    </aside>
  );
}
