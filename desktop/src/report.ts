// Front-end error reporting for the packaged Wails window. WebView console
// output is invisible in a release build, so window.onerror and unhandled
// rejections land in the same JSONL log as the Go backend.

import { Bridge } from "./bridge.ts";

const maxReportsPerMinute = 20;
let reports: number[] = [];

function rateLimited(): boolean {
  const now = Date.now();
  reports = reports.filter((value) => now - value < 60_000);
  if (reports.length >= maxReportsPerMinute) return true;
  reports.push(now);
  return false;
}

function messageOf(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return String(reason);
}

/** Installs automatic error reporting exactly once per window. */
export function installErrorReporting(): void {
  window.addEventListener("error", (event) => {
    if (rateLimited()) return;
    void Bridge.log({
      level: "error",
      event: "ui.error",
      where: event.filename || "window",
      message: messageOf(event.error ?? event.message),
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    if (rateLimited()) return;
    void Bridge.log({
      level: "error",
      event: "ui.rejection",
      where: "promise",
      message: messageOf(event.reason),
    });
  });
}
