"use strict";
(() => {
  // shared/dom.ts
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error("\u7F3A\u5C11\u754C\u9762\u5143\u7D20\uFF1A" + id);
    return element;
  }

  // web/unavailable.ts
  var title = byId("connection-state");
  var help = byId("connection-help");
  var retry = byId("connection-retry");
  async function checkConnection(resume = false) {
    retry.disabled = true;
    retry.textContent = "\u68C0\u67E5\u4E2D\u2026";
    try {
      const response = await fetch("/snap/api/status", {
        signal: AbortSignal.timeout(1e4)
      });
      if (response.status === 401) {
        location.replace("/snap/pair");
        return;
      }
      if (!response.ok) throw new Error("connection");
      const state = await response.json();
      if (state.ready && !state.paused && !state.error) {
        if (resume) location.reload();
        else {
          title.textContent = "\u9875\u9762\u6682\u65F6\u65E0\u6CD5\u6253\u5F00";
          help.textContent = "\u7535\u8111\u5DF2\u8FDE\u63A5\uFF0C\u53EF\u91CD\u65B0\u5C1D\u8BD5\u3002";
        }
        return;
      }
      title.textContent = state.paused ? "\u624B\u673A\u8BBF\u95EE\u5DF2\u6682\u505C" : state.error ? "\u7535\u8111\u542F\u52A8\u5931\u8D25" : "\u7535\u8111\u6B63\u5728\u542F\u52A8";
      help.textContent = state.paused ? "\u8BF7\u5728\u7535\u8111 App \u4E2D\u6062\u590D\u624B\u673A\u8BBF\u95EE\u3002" : state.error ? "\u8BF7\u67E5\u770B\u7535\u8111 App \u4E2D\u7684\u9519\u8BEF\u63D0\u793A\u3002" : "\u7535\u8111\u51C6\u5907\u597D\u540E\uFF0C\u70B9\u4E0B\u65B9\u6309\u94AE\u7EE7\u7EED\u3002";
    } catch {
      title.textContent = "\u7535\u8111\u8FDE\u63A5\u5DF2\u65AD\u5F00";
      help.textContent = "\u8BF7\u786E\u8BA4\u624B\u673A\u4E0E\u7535\u8111\u5728\u540C\u4E00\u5C40\u57DF\u7F51\uFF0C\u4E14\u7535\u8111 App \u6B63\u5728\u8FD0\u884C\u3002";
    } finally {
      retry.disabled = false;
      retry.textContent = "\u91CD\u65B0\u68C0\u67E5";
    }
  }
  retry.onclick = () => checkConnection(true);
  checkConnection();
})();
