"use strict";
(() => {
  // shared/dom.ts
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error("\u7F3A\u5C11\u754C\u9762\u5143\u7D20\uFF1A" + id);
    return element;
  }

  // web/models.ts
  var $ = byId;
  var providers = [];
  var selected;
  var saving = false;
  var initials = {
    openai: "O",
    anthropic: "A",
    google: "G",
    alibaba: "\u5343",
    doubao: "\u8C46",
    moonshot: "K"
  };
  function emptyCustom() {
    return {
      id: "custom",
      name: "",
      models: [],
      source: "",
      baseUrl: "",
      configured: false,
      custom: true,
      apiType: "chat"
    };
  }
  function openDialog() {
    const dialog = $("provider-dialog");
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  function busy(value, text, custom) {
    saving = value;
    for (const id of ["save", "remove", "custom-save", "custom-remove"])
      $(id).disabled = value;
    $("close-provider").disabled = value;
    if (value) {
      if (custom) $("custom-save").textContent = text;
      else $("save").textContent = text;
    } else {
      $("save").textContent = "\u4FDD\u5B58\u5E76\u8FD4\u56DE";
      $("custom-save").textContent = "\u4FDD\u5B58\u5E76\u8FD4\u56DE";
    }
  }
  function failure(error) {
    const offline = error instanceof TypeError || error instanceof Error && error.name === "TimeoutError";
    if (offline) return "\u672A\u786E\u8BA4\u4FDD\u5B58\u7ED3\u679C\uFF0C\u8BF7\u68C0\u67E5\u7535\u8111\u8FDE\u63A5\u540E\u91CD\u65B0\u6253\u5F00\u8BBE\u7F6E";
    return error instanceof Error ? error.message : "\u4FDD\u5B58\u5931\u8D25";
  }
  async function postProvider(id, body) {
    const response = await fetch("/snap/api/providers/" + id, {
      signal: AbortSignal.timeout(3e4),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Snap-Client": "mobile"
      },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    location.assign("/");
  }
  function choose(provider) {
    selected = provider;
    $("custom-form").hidden = true;
    $("provider-form").hidden = false;
    $("provider-name").textContent = provider.name;
    $("model-list").replaceChildren(
      ...provider.models.map((model) => {
        const line = document.createElement("div");
        line.textContent = model;
        return line;
      })
    );
    $("api-key").value = "";
    $("base-url").value = provider.baseUrl;
    $("api-key").placeholder = provider.configured ? "\u5DF2\u4FDD\u5B58 \xB7 \u7559\u7A7A\u4FDD\u7559" : "\u7C98\u8D34\u4F60\u7684 API Key";
    $("api-key").required = !provider.configured;
    $("key-note").textContent = provider.configured ? "\u586B\u5199\u65B0\u5BC6\u94A5\u53EF\u66FF\u6362\u5DF2\u6709\u5BC6\u94A5" : "\u5BC6\u94A5\u4EC5\u4FDD\u5B58\u5728\u7535\u8111";
    $("remove").hidden = !provider.configured;
    $("save-error").textContent = "";
    $("provider-form").querySelector("details").open = false;
    openDialog();
  }
  function chooseCustom(provider) {
    selected = provider ?? emptyCustom();
    $("provider-form").hidden = true;
    $("custom-form").hidden = false;
    $("custom-name").value = provider?.name ?? "";
    $("custom-base-url").value = provider?.baseUrl ?? "";
    $("custom-api-key").value = "";
    $("custom-api-key").placeholder = provider ? "\u7559\u7A7A\u4FDD\u7559\u5F53\u524D\u8BBE\u7F6E" : "\u53EF\u9009\uFF0C\u672C\u673A\u670D\u52A1\u53EF\u7559\u7A7A";
    $("custom-key-note").textContent = provider ? "\u7559\u7A7A\u4FDD\u7559\u5F53\u524D\u8BBE\u7F6E\uFF0C\u586B\u5199\u65B0\u5BC6\u94A5\u53EF\u66FF\u6362" : "\u5BC6\u94A5\u53EF\u9009\uFF0C\u4EC5\u4FDD\u5B58\u5728\u7535\u8111";
    $("custom-api-type").value = provider?.apiType === "responses" ? "responses" : "chat";
    $("custom-models").value = provider?.models.join("\n") ?? "";
    $("custom-remove").hidden = !provider;
    $("custom-error").textContent = "";
    openDialog();
  }
  async function saveCatalog(remove = false) {
    if (saving || !selected || selected.custom) return;
    const provider = selected;
    busy(true, remove ? "\u6B63\u5728\u79FB\u9664\u2026" : "\u6B63\u5728\u4FDD\u5B58\u2026", false);
    $("save-error").textContent = "";
    try {
      await postProvider(provider.id, {
        apiKey: remove ? "" : $("api-key").value.trim(),
        baseUrl: $("base-url").value.trim(),
        remove
      });
    } catch (error) {
      $("save-error").textContent = failure(error);
    } finally {
      busy(false, "", false);
    }
  }
  async function saveCustom(remove = false) {
    if (saving || !selected?.custom) return;
    const models = $("custom-models").value.split(/\r?\n/).map((model) => model.trim()).filter(Boolean);
    const unique = [...new Set(models)];
    if (!remove) {
      if (!unique.length) {
        $("custom-error").textContent = "\u8BF7\u586B\u5199\u81F3\u5C11\u4E00\u4E2A\u6A21\u578B\u540D";
        return;
      }
      if (unique.length > 32) {
        $("custom-error").textContent = "\u6BCF\u4E2A\u81EA\u5B9A\u4E49\u670D\u52A1\u6700\u591A 32 \u4E2A\u6A21\u578B";
        return;
      }
    }
    const provider = selected;
    busy(true, remove ? "\u6B63\u5728\u79FB\u9664\u2026" : "\u6B63\u5728\u4FDD\u5B58\u2026", true);
    $("custom-error").textContent = "";
    try {
      await postProvider(provider.id, {
        name: $("custom-name").value.trim(),
        baseUrl: $("custom-base-url").value.trim(),
        apiKey: remove ? "" : $("custom-api-key").value.trim(),
        apiType: $("custom-api-type").value,
        models: unique,
        remove
      });
    } catch (error) {
      $("custom-error").textContent = failure(error);
    } finally {
      busy(false, "", true);
    }
  }
  function providerButton(provider) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "provider-button";
    button.dataset.id = provider.id;
    button.classList.toggle("custom-provider", provider.custom);
    button.classList.toggle("configured", provider.configured);
    const mark = document.createElement("span");
    mark.className = "provider-mark";
    mark.textContent = initials[provider.id] || Array.from(provider.name)[0] || "\u81EA";
    const title = document.createElement("span");
    title.textContent = provider.name;
    const note = document.createElement("small");
    note.textContent = provider.custom ? provider.configured ? provider.models.length + " \u4E2A\u6A21\u578B \xB7 \u5DF2\u542F\u7528" : "\u5F85\u5B8C\u5584" : provider.configured ? "\u5BC6\u94A5\u5DF2\u5B58" : "\u6DFB\u52A0\u5BC6\u94A5";
    button.setAttribute("aria-label", provider.name + " \xB7 " + note.textContent);
    button.append(mark, title, note);
    button.onclick = () => provider.custom ? chooseCustom(provider) : choose(provider);
    return button;
  }
  function addCustomButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.id = "add-custom";
    button.className = "provider-add";
    button.setAttribute("aria-label", "\u6DFB\u52A0\u81EA\u5B9A\u4E49\u670D\u52A1");
    const mark = document.createElement("span");
    mark.className = "provider-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = "\uFF0B";
    const title = document.createElement("span");
    title.textContent = "\u81EA\u5B9A\u4E49\u670D\u52A1";
    const note = document.createElement("small");
    note.textContent = "\u586B\u5199\u7AEF\u70B9\u5730\u5740\u4E0E\u6A21\u578B\u540D";
    button.append(mark, title, note);
    button.onclick = () => chooseCustom();
    return button;
  }
  $("provider-form").onsubmit = (event) => {
    event.preventDefault();
    void saveCatalog();
  };
  $("custom-form").onsubmit = (event) => {
    event.preventDefault();
    void saveCustom();
  };
  $("close-provider").onclick = () => $("provider-dialog").close();
  $("provider-dialog").addEventListener(
    "cancel",
    (event) => {
      if (saving) event.preventDefault();
    }
  );
  $("remove").onclick = () => {
    if (confirm("\u79FB\u9664\u8FD9\u5BB6\u670D\u52A1\u7684\u5BC6\u94A5\uFF1F\u804A\u5929\u8BB0\u5F55\u4F1A\u4FDD\u7559\u3002")) void saveCatalog(true);
  };
  $("custom-remove").onclick = () => {
    if (confirm("\u79FB\u9664\u8FD9\u4E2A\u81EA\u5B9A\u4E49\u670D\u52A1\uFF1F\u804A\u5929\u8BB0\u5F55\u4F1A\u4FDD\u7559\u3002"))
      void saveCustom(true);
  };
  fetch("/snap/api/providers", { signal: AbortSignal.timeout(15e3) }).then(async (response) => {
    if (response.status === 401) {
      location.replace("/snap/pair");
      return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    providers = data.providers;
    $("providers").replaceChildren(
      ...providers.map(providerButton),
      addCustomButton()
    );
    $("verified").textContent = "\u76EE\u5F55\u66F4\u65B0\u4E8E " + data.verifiedAt;
    $("message").textContent = "";
  }).catch((error) => {
    const offline = error instanceof TypeError || error instanceof Error && error.name === "TimeoutError";
    $("message").textContent = offline ? "\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B\uFF0C\u8BF7\u68C0\u67E5\u7535\u8111\u8FDE\u63A5\u540E\u5237\u65B0" : error instanceof Error ? error.message : "\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B";
  });
})();
