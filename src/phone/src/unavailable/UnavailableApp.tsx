import { MonitorOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../../ui/components/button.tsx";

interface StatusResponse {
  ready: boolean;
  paused: boolean;
  error: string;
}

export function UnavailableApp() {
  const [title, setTitle] = useState("正在连接电脑");
  const [help, setHelp] = useState("正在检查电脑 App 的状态…");
  const [checking, setChecking] = useState(false);

  const check = useCallback(async (resume: boolean) => {
    setChecking(true);
    try {
      const response = await fetch("/snap/api/status", {
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401) {
        location.replace("/snap/pair");
        return;
      }
      if (!response.ok) throw new Error("connection");
      const state = (await response.json()) as StatusResponse;
      if (state.ready && !state.paused && !state.error) {
        // 保留原对话 / 设置 URL 与上游草稿。
        if (resume) location.reload();
        else {
          setTitle("页面暂时无法打开");
          setHelp("电脑已连接，可重新尝试。");
        }
        return;
      }
      setTitle(
        state.paused ? "手机访问已暂停" : state.error ? "电脑启动失败" : "电脑正在启动",
      );
      setHelp(
        state.paused
          ? "请在电脑 App 中恢复手机访问。"
          : state.error
            ? "请查看电脑 App 中的错误提示。"
            : "电脑准备好后，点下方按钮继续。",
      );
    } catch {
      setTitle("电脑连接已断开");
      setHelp("请确认手机与电脑在同一局域网，且电脑 App 正在运行。");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check(false);
  }, [check]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center px-6 py-10 text-center">
      <div className="mb-8 flex items-center gap-2 text-sm font-semibold">
        <span
          className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground"
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8" />
          </svg>
        </span>
        Snap-Solver
      </div>

      <div
        className="mb-8 flex h-32 w-full items-center justify-center rounded-xl border border-border bg-muted/50"
        aria-hidden="true"
      >
        <MonitorOff className="size-11 text-muted-foreground/50" />
      </div>

      <h1 id="connection-state" role="status" className="text-xl font-semibold tracking-tight">
        {title}
      </h1>
      <p id="connection-help" className="mt-2 text-sm text-muted-foreground">
        {help}
      </p>
      <Button
        id="connection-retry"
        className="mt-6 h-11 w-full max-w-56 text-sm"
        disabled={checking}
        onClick={() => void check(true)}
      >
        {checking ? "检查中…" : "重新检查"}
      </Button>

      <footer className="mt-auto pt-10 text-xs text-muted-foreground">
        Snap-Solver <span aria-hidden="true">＋</span> Open WebUI
      </footer>
    </main>
  );
}
