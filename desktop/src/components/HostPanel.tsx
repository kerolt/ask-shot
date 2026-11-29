import { ArrowUp, Check, ScanLine, X } from "lucide-react";
import { useRef, useState } from "react";
import { Badge, type BadgeVariant } from "../ui/components/badge.tsx";
import { Button } from "../ui/components/button.tsx";
import type { ConnectionState, UpdateState } from "../contracts.ts";

// 隐藏标题栏窗口：顶部标题带是 Wails 拖拽区，双击由 Wails 交给系统缩放；macOS 红绿灯下移到带内，左侧留白避让。
const isDarwin = navigator.userAgent.includes("Macintosh");

export interface HostStatus {
  text: string;
  variant: BadgeVariant;
}

interface HostPanelProps {
  state: ConnectionState | null;
  update: UpdateState | null;
  status: HostStatus;
  onOpenUpdate: (check: boolean) => void;
  testing: boolean;
  onPermission: () => void;
  onTest: () => void;
  onCopyPath: () => void;
  onCopyAddress: () => void;
  onSelectNetwork: (address: string) => void;
  captureNotice: { text: string; error: boolean } | null;
  onDismissCaptureNotice: () => void;
}

function versionLabel(version: string | undefined): string {
  if (!version) return "";
  if (version === "dev") return "开发版";
  return "v" + version;
}

function updatePillLabel(update: UpdateState): string {
  switch (update.status) {
    case "downloading":
      return "更新 " + update.progress + "%";
    case "verifying":
      return "校验中";
    case "installing":
      return "准备中";
    case "ready":
      return "重启更新";
    default:
      return "更新";
  }
}

function updatePillTitle(update: UpdateState): string {
  const version = update.version ? "v" + update.version : "";
  switch (update.status) {
    case "downloading":
      return "正在下载 " + version;
    case "ready":
      return version + " 已就绪，重启后生效";
    case "error":
      return "更新 " + version + " 失败，点此查看";
    default:
      return "新版本 " + version;
  }
}

export function HostPanel({
  state,
  update,
  status,
  onOpenUpdate,
  testing,
  onPermission,
  onTest,
  onCopyPath,
  onCopyAddress,
  onSelectNetwork,
  captureNotice,
  onDismissCaptureNotice,
}: HostPanelProps) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const granted = state?.permission === "granted";
  const pending = state?.permission === "not-determined";
  const devMode = state ? !state.packaged : false;
  const version = update?.currentVersion || state?.version || "";
  const showUpdate = Boolean(update?.version) && update !== null && [
    "available",
    "downloading",
    "verifying",
    "installing",
    "ready",
    "error",
  ].includes(update.status);
  return (
    <aside className="hidden w-72 shrink-0 flex-col border-r border-border bg-card md:flex">
      <div
        className={
          "flex h-14 shrink-0 items-center gap-2.5 px-6 [--wails-draggable:drag] " +
          (isDarwin ? "pl-[96px]" : "")
        }
      >
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ScanLine className="size-4.5" aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold tracking-tight">
          AskShot
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-5 px-6 pb-6 pt-5">
        <div className="space-y-2.5">
          <h2 className="text-sm font-semibold">这台电脑</h2>
          <Badge id="service-status" variant={status.variant} role="status">
            {status.text}
          </Badge>
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4">
          <div>
            <p className="text-xs text-muted-foreground">
              点击复制，浏览器中打开
            </p>
            <button
              id="address"
              type="button"
              title={state?.baseUrl ?? ""}
              aria-label={"复制连接地址 " + (state?.baseUrl ?? "")}
              onClick={() => {
                onCopyAddress();
                setCopied(true);
                if (copyTimer.current) clearTimeout(copyTimer.current);
                copyTimer.current = setTimeout(() => setCopied(false), 1500);
              }}
              className="mt-1 flex w-full items-start gap-1 rounded border border-border bg-card px-2 py-1 text-left text-xs leading-snug break-all hover:bg-accent/40"
            >
              <span className="min-w-0 flex-1">{state?.baseUrl ?? ""}</span>
              <span className="flex size-3.5 shrink-0 items-center justify-center text-primary">
                {copied && <Check className="size-3.5" aria-hidden="true" />}
              </span>
            </button>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">连接码</p>
            <strong
              id="code"
              className="mt-0.5 block text-base font-semibold tracking-widest"
            >
              {state?.code
                ? state.code.slice(0, 3) + " " + state.code.slice(3)
                : "··· ···"}
            </strong>
          </div>
          <div>
            <label htmlFor="networks" className="text-xs text-muted-foreground">
              局域网地址
            </label>
            <select
              id="networks"
              value={state?.selectedAddress ?? ""}
              onChange={(event) => onSelectNetwork(event.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-input bg-card px-2 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {(state?.networks ?? []).map((item) => (
                <option key={item.address} value={item.address}>
                  {item.name + " · " + item.address}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            手机连不上时可换用个人热点。
          </p>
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
                  ? "开发模式由临时编译的 Go 程序请求录屏：系统设置里要允许同名的 AskShot 或运行它的终端。"
                  : "在系统设置中允许 " +
                    (state?.appName || "这个应用") +
                    " 录屏，然后重启。刚更新过 AskShot 时也要重新允许一次。"}
          </p>
          {devMode && state?.platform === "darwin" && !granted && (
            <details className="mt-2 rounded-md bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none font-medium">
                开启步骤
              </summary>
              <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 leading-relaxed">
                <li>
                  打开 系统设置 › 隐私与安全性 › 屏幕录制，允许
                  AskShot（开关已开时先关闭再打开）。
                </li>
                <li>
                  列表里没有 AskShot 时点「+」，按 Cmd+Shift+G 粘贴路径添加：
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
                  完全退出后重新启动（开发模式需 Ctrl+C 结束 make dev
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
          {captureNotice && (
            <div
              id="capture-notice"
              role="status"
              aria-live="polite"
              className={
                "mt-2 flex items-start gap-1 rounded-md border px-2 py-1.5 text-xs leading-relaxed " +
                (captureNotice.error
                  ? "border-destructive/30 bg-destructive/5 text-destructive"
                  : "border-primary/30 bg-primary/5 text-foreground")
              }
            >
              <span className="min-w-0 flex-1 break-words">
                {captureNotice.text}
              </span>
              <button
                type="button"
                aria-label="关闭截屏提示"
                title="关闭"
                onClick={onDismissCaptureNotice}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-6 text-xs text-muted-foreground">
        <button
          id="app-version"
          type="button"
          title="检查更新"
          onClick={() => onOpenUpdate(true)}
          className="rounded px-1 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
        >
          {versionLabel(version)}
        </button>
        {showUpdate && update && (
          <button
            id="update-pill"
            type="button"
            title={updatePillTitle(update)}
            aria-label={updatePillTitle(update)}
            onClick={() => onOpenUpdate(false)}
            className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
          >
            <ArrowUp className="size-3.5" aria-hidden="true" />
            {updatePillLabel(update)}
          </button>
        )}
      </div>
    </aside>
  );
}
