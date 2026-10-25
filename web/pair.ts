import { byId } from "../shared/dom.ts";

const form = byId<HTMLFormElement>("pair-form");
const status = byId<HTMLElement>("pair-error");
const button = byId<HTMLButtonElement>("connect");
let pending = false;

async function connect(credential: string): Promise<void> {
  if (pending) return;
  pending = true;
  button.disabled = true;
  button.textContent = "正在连接…";
  status.textContent = "";
  const ua = navigator.userAgent;
  const name = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android 手机"
        : "浏览器";
  try {
    const response = await fetch("/snap/api/pair", {
      signal: AbortSignal.timeout(15000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Snap-Client": "mobile",
      },
      body: JSON.stringify({ credential, name }),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error);
    location.replace("/");
  } catch (error) {
    const offline =
      error instanceof TypeError ||
      (error instanceof Error && error.name === "TimeoutError");
    status.textContent = offline
      ? "连接中断，请确认电脑 App 正在运行"
      : error instanceof Error
        ? error.message
        : "无法连接，请重新扫码";
  } finally {
    pending = false;
    button.disabled = false;
    button.textContent = "连接电脑";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  connect(byId<HTMLInputElement>("credential").value.trim());
});

function connectFromLink(): void {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token) {
    history.replaceState(null, "", location.pathname);
    connect(token);
  }
}

window.addEventListener("hashchange", connectFromLink);
connectFromLink();
