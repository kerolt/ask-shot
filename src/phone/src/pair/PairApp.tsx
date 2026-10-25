import { Keyboard } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../ui/components/button.tsx";

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android 手机";
  return "浏览器";
}

export function PairApp() {
  const [credential, setCredential] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    if (token) {
      history.replaceState(null, "", location.pathname);
      void connect(token);
    }
    const onHash = () => {
      const next = new URLSearchParams(location.hash.slice(1)).get("token");
      if (next) {
        history.replaceState(null, "", location.pathname);
        void connect(next);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect(code: string): Promise<void> {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/snap/api/pair", {
        signal: AbortSignal.timeout(15000),
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
        body: JSON.stringify({ credential: code, name: deviceName() }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      location.replace("/");
    } catch (error) {
      const offline =
        error instanceof TypeError ||
        (error instanceof Error && error.name === "TimeoutError");
      setError(
        offline
          ? "连接中断，请确认电脑 App 正在运行"
          : error instanceof Error
            ? error.message
            : "无法连接，请重新扫码",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center px-6 py-10 text-center">
      <a
        className="mb-8 flex items-center gap-2 text-sm font-semibold text-foreground"
        href="/"
      >
        <span
          className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground"
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8" />
          </svg>
        </span>
        Snap-Solver
      </a>

      <div
        className="mb-8 flex h-36 w-full items-center justify-center rounded-xl border border-border bg-muted/50"
        aria-hidden="true"
      >
        <Keyboard className="size-12 text-primary/30" />
      </div>

      <h1 className="text-xl font-semibold tracking-tight">连接你的电脑</h1>

      <form
        id="pair-form"
        className="mt-6 w-full space-y-3 text-left"
        onSubmit={(event) => {
          event.preventDefault();
          void connect(credential.trim());
        }}
      >
        <label htmlFor="credential" className="block text-sm font-medium">
          电脑 App 上的 6 位连接码
        </label>
        <input
          id="credential"
          name="credential"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          required
          pattern="[0-9]{6}"
          aria-describedby="pair-error"
          value={credential}
          onChange={(event) => setCredential(event.target.value)}
          className="h-12 w-full rounded-lg border border-input bg-card text-center text-2xl font-semibold tracking-[0.4em] shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <Button id="connect" className="h-11 w-full text-sm" disabled={pending}>
          {pending ? "正在连接…" : "连接电脑"}
        </Button>
      </form>

      <p
        id="pair-error"
        role="status"
        aria-live="polite"
        className="mt-3 min-h-5 text-sm text-destructive"
      >
        {error}
      </p>

      <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
        保持与电脑在同一局域网。
        <br />
        已配对的手机可访问本机聊天记录与模型设置。
      </p>

      <footer className="mt-auto pt-10 text-xs text-muted-foreground">
        Snap-Solver <span aria-hidden="true">＋</span> Open WebUI
      </footer>
    </main>
  );
}
