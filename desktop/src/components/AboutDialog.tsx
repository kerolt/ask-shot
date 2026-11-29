import { Download, RefreshCw, RotateCw, ScanLine, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UpdateState, UpdateStatus } from "../contracts.ts";
import { Button } from "../ui/components/button.tsx";

interface AboutDialogProps {
  open: boolean;
  update: UpdateState | null;
  onClose: () => void;
  onCheck: () => Promise<void>;
  onInstall: () => Promise<void>;
  onRestart: () => Promise<void>;
  onOpenRelease: () => Promise<void>;
}

const busyStatuses: UpdateStatus[] = [
  "checking",
  "downloading",
  "verifying",
  "installing",
];

const isDarwin = navigator.userAgent.includes("Macintosh");

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 MB";
  const megabytes = value / (1024 * 1024);
  return megabytes >= 100
    ? Math.round(megabytes) + " MB"
    : megabytes.toFixed(1) + " MB";
}

function versionLabel(version: string | undefined): string {
  if (!version) return "";
  if (version === "dev") return "开发版";
  return "v" + version;
}

function statusText(update: UpdateState | null): string {
  if (!update) return "正在读取更新状态…";
  switch (update.status) {
    case "checking":
      return "正在检查更新…";
    case "up-to-date":
      return "已是最新版本。";
    case "available":
      return "发现新版本 v" + update.version + "。";
    case "downloading":
      return (
        "正在下载 " +
        update.progress +
        "%（" +
        formatBytes(update.downloaded) +
        " / " +
        formatBytes(update.total) +
        "）"
      );
    case "verifying":
      return "正在校验更新包…";
    case "installing":
      return "正在准备更新…";
    case "ready":
      return "更新包已就绪，重启后生效。";
    case "error":
      return update.error || "更新失败，请稍后重试。";
    case "disabled":
      return update.currentVersion === "dev"
        ? "开发构建不检查更新。"
        : "更新模块不可用，可打开发布页手动下载。";
    default:
      return "尚未检查更新。";
  }
}

function actionLabel(status: UpdateStatus): string {
  switch (status) {
    case "available":
      return "安装更新";
    case "ready":
      return "重启并安装";
    case "checking":
      return "正在检查…";
    case "downloading":
      return "正在下载…";
    case "verifying":
      return "正在校验…";
    case "installing":
      return "正在准备…";
    default:
      return "检查更新";
  }
}

// 左栏底部的「关于」入口：应用简介、版本号与自更新都收在这个弹窗里。
export function AboutDialog({
  open,
  update,
  onClose,
  onCheck,
  onInstall,
  onRestart,
  onOpenRelease,
}: AboutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState("");
  const status = update?.status ?? "disabled";
  const busy = busyStatuses.includes(status) || pending !== "";
  const showAction = !busy && status !== "disabled";
  const showProgress =
    status === "downloading" ||
    status === "verifying" ||
    status === "installing";
  const showNotes =
    Boolean(update?.notes) &&
    (status === "available" ||
      status === "ready" ||
      status === "downloading" ||
      status === "verifying" ||
      status === "installing");
  const showMacNotice =
    isDarwin &&
    (status === "available" ||
      status === "ready" ||
      status === "downloading");
  const showReleaseButton =
    status === "available" || status === "error" || status === "disabled";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  async function run(
    kind: string,
    task: () => Promise<void>,
    confirmation?: string,
  ): Promise<void> {
    if (busy) return;
    if (confirmation && !confirm(confirmation)) return;
    setPending(kind);
    try {
      await task();
    } finally {
      setPending("");
    }
  }

  function act(): void {
    if (status === "available") {
      void run(
        "install",
        onInstall,
        isDarwin
          ? "更新会重启 AskShot。新版本的签名会变化，重启后需要在系统设置里重新允许「屏幕录制」。现在下载并安装？"
          : "更新会重启 AskShot。现在下载并安装？",
      );
      return;
    }
    if (status === "ready") {
      void run(
        "restart",
        onRestart,
        "立即重启 AskShot 完成更新？手机端会在重启后自动恢复连接。",
      );
      return;
    }
    void run("check", onCheck);
  }

  return (
    <dialog
      ref={dialogRef}
      id="about-dialog"
      aria-label="关于 AskShot"
      className="m-auto w-[min(92vw,30rem)] rounded-xl border border-border bg-card p-0 text-foreground shadow-lg backdrop:bg-foreground/25"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ScanLine className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">AskShot</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              手机扫码连接这台电脑，截图与提问都在手机上完成。
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭"
          title="关闭"
          onClick={onClose}
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="px-5 py-4">
        <p className="text-xs font-medium">
          {versionLabel(update?.currentVersion)}
          {update?.version ? " → v" + update.version : ""}
        </p>
        <p
          className={
            "mt-1.5 flex items-center gap-1.5 text-xs leading-relaxed break-words " +
            (status === "error" ? "text-destructive" : "text-muted-foreground")
          }
        >
          {busy && (
            <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
          )}
          {statusText(update)}
        </p>

        {showProgress && (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{
                width:
                  status === "downloading"
                    ? Math.min(100, Math.max(0, update?.progress ?? 0)) + "%"
                    : "100%",
              }}
            />
          </div>
        )}

        {showNotes && update && (
          <details className="mt-3 rounded-md bg-muted/40 px-3 py-2 text-xs">
            <summary className="cursor-pointer select-none font-medium">
              更新说明
            </summary>
            <p className="mt-2 max-h-48 overflow-y-auto break-words whitespace-pre-line leading-relaxed text-muted-foreground">
              {update.notes}
            </p>
          </details>
        )}

        {showMacNotice && (
          <p className="mt-3 text-xs leading-relaxed text-amber-600">
            更新会重启 AskShot；macOS 会把新版本当成新应用，重启后需要重新允许屏幕录制。
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
        <div>
          {showReleaseButton && (
            <Button
              id="update-release"
              variant="ghost"
              size="sm"
              onClick={() => void onOpenRelease()}
            >
              打开发布页
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={onClose}>
            关闭
          </Button>
          {showAction && (
            <Button id="update-action" size="sm" onClick={act}>
              {status === "available" ? (
                <Download aria-hidden="true" />
              ) : status === "ready" ? (
                <RotateCw aria-hidden="true" />
              ) : null}
              {actionLabel(status)}
            </Button>
          )}
        </div>
      </div>
    </dialog>
  );
}
