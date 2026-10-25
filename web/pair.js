"use strict";
(() => {
  // shared/dom.ts
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error("\u7F3A\u5C11\u754C\u9762\u5143\u7D20\uFF1A" + id);
    return element;
  }

  // web/pair.ts
  var form = byId("pair-form");
  var status = byId("pair-error");
  var button = byId("connect");
  var pending = false;
  async function connect(credential) {
    if (pending) return;
    pending = true;
    button.disabled = true;
    button.textContent = "\u6B63\u5728\u8FDE\u63A5\u2026";
    status.textContent = "";
    const ua = navigator.userAgent;
    const name = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android \u624B\u673A" : "\u6D4F\u89C8\u5668";
    try {
      const response = await fetch("/snap/api/pair", {
        signal: AbortSignal.timeout(15e3),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Snap-Client": "mobile"
        },
        body: JSON.stringify({ credential, name })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      location.replace("/");
    } catch (error) {
      const offline = error instanceof TypeError || error instanceof Error && error.name === "TimeoutError";
      status.textContent = offline ? "\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u786E\u8BA4\u7535\u8111 App \u6B63\u5728\u8FD0\u884C" : error instanceof Error ? error.message : "\u65E0\u6CD5\u8FDE\u63A5\uFF0C\u8BF7\u91CD\u65B0\u626B\u7801";
    } finally {
      pending = false;
      button.disabled = false;
      button.textContent = "\u8FDE\u63A5\u7535\u8111";
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    connect(byId("credential").value.trim());
  });
  function connectFromLink() {
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    if (token) {
      history.replaceState(null, "", location.pathname);
      connect(token);
    }
  }
  window.addEventListener("hashchange", connectFromLink);
  connectFromLink();
})();
