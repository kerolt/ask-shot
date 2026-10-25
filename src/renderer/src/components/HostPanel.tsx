import { MonitorSmartphone, ScanLine } from "lucide-react";
import { Badge, type BadgeVariant } from "../../../ui/components/badge.tsx";
import { Button } from "../../../ui/components/button.tsx";
import type { ConnectionState } from "../../../shared/contracts.ts";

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
}

export function HostPanel({
  state,
  status,
  testing,
  onPermission,
  onTest,
}: HostPanelProps) {
  const granted = state?.permission === "granted";
  return (
    <aside className="hidden w-72 shrink-0 flex-col border-r border-border bg-card md:flex">
      <div className="flex items-center gap-2.5 px-6 py-5">
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ScanLine className="size-4.5" aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold tracking-tight">
          Snap-Solver
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-5 px-6 pb-6">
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
              : "在系统设置中允许 " +
                (state?.appName || "这个应用") +
                " 录屏，然后重启。"}
          </p>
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

      <div className="flex items-center gap-2 border-t border-border px-6 py-3.5 text-xs text-muted-foreground">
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
