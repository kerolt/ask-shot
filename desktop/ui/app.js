"use strict";
(() => {
  // shared/dom.ts
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error("\u7F3A\u5C11\u754C\u9762\u5143\u7D20\uFF1A" + id);
    return element;
  }

  // desktop/ui/app.ts
  var $ = byId;
  var state;
  var busy = false;
  function notice(text, error = false, source = "action") {
    $("notice").textContent = text;
    $("notice").classList.toggle("error", error);
    $("notice").dataset.source = source;
  }
  function render(next) {
    state = next;
    const online = next.ready && !next.paused && !next.error && next.networks.length > 0;
    $("service-status").textContent = next.error ? "\u542F\u52A8\u5931\u8D25" : next.paused ? "\u624B\u673A\u8BBF\u95EE\u5DF2\u6682\u505C" : !next.networks.length ? "\u7535\u8111\u672A\u8054\u7F51" : next.ready ? "\u53EF\u4EE5\u8FDE\u63A5\u624B\u673A" : "\u6B63\u5728\u542F\u52A8";
    $("service-status").className = "pill " + (next.error ? "error" : online ? "ready" : "");
    $("qr").src = next.qr;
    $("qr-cover").hidden = online;
    $("qr-cover").textContent = next.error ? "\u542F\u52A8\u5931\u8D25" : next.paused ? "\u6062\u590D\u8BBF\u95EE\u540E\u53EF\u626B\u7801" : !next.networks.length ? "\u8BF7\u5148\u8FDE\u63A5 Wi-Fi \u6216\u6709\u7EBF\u7F51\u7EDC" : "\u6B63\u5728\u542F\u52A8\u2026";
    $("code").textContent = next.code.slice(0, 3) + " " + next.code.slice(3);
    $("address").textContent = next.baseUrl;
    $("expiry").textContent = Math.max(1, Math.ceil((next.expiresAt - Date.now()) / 6e4)) + " \u5206\u949F\u5185\u6709\u6548";
    const networks = $("networks");
    const networkKey = JSON.stringify(next.networks);
    if (networks.dataset.key !== networkKey) {
      networks.replaceChildren(
        ...next.networks.map((item) => {
          const option = document.createElement("option");
          option.value = item.address;
          option.textContent = item.name + " \xB7 " + item.address;
          return option;
        })
      );
      networks.dataset.key = networkKey;
    }
    networks.value = next.selectedAddress;
    const granted = next.permission === "granted";
    $("permission-icon").textContent = granted ? "\u2713" : "!";
    $("permission-icon").classList.toggle("ready", granted);
    $("permission-title").textContent = granted ? "\u5DF2\u5141\u8BB8\u622A\u5C4F" : "\u622A\u5C4F\u672A\u6388\u6743";
    $("permission-hint").textContent = granted ? "" : "\u5728\u7CFB\u7EDF\u8BBE\u7F6E\u4E2D\u5141\u8BB8 " + (next.appName || "\u8FD9\u4E2A\u5E94\u7528") + " \u5F55\u5C4F\uFF0C\u7136\u540E\u91CD\u542F\u3002";
    $("permission").hidden = granted || next.platform !== "darwin";
    $("pause").textContent = next.paused ? "\u6062\u590D\u624B\u673A\u8BBF\u95EE" : "\u6682\u505C\u624B\u673A\u8BBF\u95EE";
    $("background-note").textContent = next.backgroundAvailable === false ? "\u5173\u95ED\u7A97\u53E3\u5C06\u9000\u51FA App" : "\u5173\u95ED\u7A97\u53E3\u540E\u7EE7\u7EED\u8FD0\u884C";
    $("device-count").textContent = next.devices.length + " \u53F0";
    $("preview").disabled = !online;
    const devices = next.devices.map((device) => {
      const minutes = Math.floor((Date.now() - device.lastSeen) / 6e4);
      const activity = next.paused ? "\u8BBF\u95EE\u5DF2\u6682\u505C" : minutes < 1 ? "\u521A\u521A\u8BBF\u95EE" : minutes < 60 ? minutes + " \u5206\u949F\u524D\u8BBF\u95EE" : minutes < 1440 ? Math.floor(minutes / 60) + " \u5C0F\u65F6\u524D\u8BBF\u95EE" : Math.floor(minutes / 1440) + " \u5929\u524D\u8BBF\u95EE";
      return { ...device, activity };
    });
    const list = $("devices");
    if (list.dataset.key !== JSON.stringify(devices)) {
      list.replaceChildren();
      if (!next.devices.length) {
        const p = document.createElement("p");
        p.className = "empty";
        p.textContent = "\u7B49\u5F85\u624B\u673A\u8FDE\u63A5";
        list.append(p);
      }
      for (const device of devices) {
        const row = document.createElement("div");
        row.className = "device";
        const icon = document.createElement("span");
        icon.className = "device-icon";
        icon.innerHTML = '<svg viewBox="0 0 20 28"><rect x="3" y="1" width="14" height="26" rx="3"/><path d="M8 4h4m-3 19h2"/></svg>';
        const label = document.createElement("div");
        label.className = "device-label";
        const name = document.createElement("span");
        name.textContent = device.name;
        const status = document.createElement("small");
        status.textContent = device.activity;
        const remove = document.createElement("button");
        remove.className = "text-button";
        remove.textContent = "\u53D6\u6D88\u914D\u5BF9";
        remove.onclick = () => action(async () => {
          const result = await window.snap.revoke(device.id);
          notice("\u5DF2\u53D6\u6D88\u914D\u5BF9\u3002\u8FD9\u53F0\u8BBE\u5907\u9700\u91CD\u65B0\u626B\u7801\u8FDE\u63A5\u3002");
          return result;
        });
        label.append(name, status);
        row.append(icon, label, remove);
        list.append(row);
      }
      list.dataset.key = JSON.stringify(devices);
    }
    if (next.error) notice(next.error, true, "system");
    else if (!next.networks.length)
      notice("\u8BF7\u5148\u8FDE\u63A5 Wi-Fi \u6216\u6709\u7EBF\u7F51\u7EDC\u3002", true, "system");
    else if ($("notice").dataset.source === "system") notice("");
  }
  async function action(fn) {
    if (busy) return;
    busy = true;
    try {
      const result = await fn();
      if (result && typeof result === "object" && "networks" in result)
        render(result);
    } catch (error) {
      notice(
        error instanceof Error ? error.message.replace(/^Error invoking remote method .*?: /, "") : String(error),
        true
      );
    } finally {
      busy = false;
    }
  }
  $("copy").onclick = () => action(async () => {
    await window.snap.copyAddress();
    notice("\u8FDE\u63A5\u5730\u5740\u5DF2\u590D\u5236\u3002\u624B\u673A\u6D4F\u89C8\u5668\u6253\u5F00\u540E\uFF0C\u8F93\u5165\u8FDE\u63A5\u7801\u5373\u53EF\u3002");
  });
  $("refresh-code").onclick = () => action(async () => {
    const result = await window.snap.refreshCode();
    notice("\u8FDE\u63A5\u7801\u5DF2\u66F4\u65B0\uFF0C\u5DF2\u914D\u5BF9\u8BBE\u5907\u4E0D\u53D7\u5F71\u54CD\u3002");
    return result;
  });
  $("networks").onchange = () => action(() => window.snap.selectNetwork($("networks").value));
  $("pause").onclick = () => action(() => window.snap.pause(!state?.paused));
  $("permission").onclick = () => action(() => window.snap.permission());
  $("test").onclick = () => action(async () => {
    const button = $("test");
    button.disabled = true;
    button.textContent = "\u68C0\u67E5\u4E2D\u2026";
    try {
      const result = await window.snap.testCapture();
      notice(
        "\u622A\u5C4F\u6210\u529F \xB7 " + result.width + " \xD7 " + result.height + "\uFF0C\u53EF\u4EE5\u5728\u624B\u673A\u4E0A\u5F00\u59CB\u4F7F\u7528\u3002"
      );
    } finally {
      button.disabled = false;
      button.textContent = "\u68C0\u67E5\u622A\u5C4F";
    }
  });
  $("preview").onclick = () => action(() => window.snap.openPhonePreview());
  $("quit").onclick = () => window.snap.quit();
  async function refresh() {
    try {
      render(await window.snap.state());
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error), true);
    }
  }
  refresh();
  setInterval(refresh, 2500);
})();
