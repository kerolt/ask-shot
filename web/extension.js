// shared/dom.ts
function query(root, selector) {
  const element = root.querySelector(selector);
  if (!element) throw new Error("\u7F3A\u5C11\u754C\u9762\u5143\u7D20\uFF1A" + selector);
  return element;
}

// web/attachments.ts
var Attachments = class {
  composer;
  say;
  undo = null;
  undoTimer;
  header;
  dialog = null;
  previewContext;
  previewKey = "";
  constructor(composer, say) {
    this.composer = composer;
    this.say = say;
    this.header = document.createElement("div");
    this.header.id = "snap-attachment-heading";
    this.header.innerHTML = '<span role="status" aria-live="polite"></span><button type="button" aria-label="\u6E05\u7A7A\u5F85\u53D1\u9001\u56FE\u7247">\u6E05\u7A7A</button>';
    query(this.header, "button").onclick = () => this.remove(composer.entries());
    document.addEventListener(
      "click",
      (event) => {
        if (composer.nativeClick) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const entry = composer.entries().find(
          (item) => item.preview.contains(target) || item.remove.contains(target)
        );
        if (!entry) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (composer.busy) return;
        if (entry.remove.contains(target)) this.remove([entry]);
        else this.preview(entry.key);
      },
      true
    );
  }
  sync() {
    const { composer } = this;
    const entries = composer.entries();
    entries.forEach((entry, index) => {
      entry.row.classList.add("snap-attachment");
      if (entry.row.dataset.snapIndex !== String(index + 1))
        entry.row.dataset.snapIndex = String(index + 1);
      entry.preview.title = "\u9884\u89C8\u7B2C " + (index + 1) + " \u5F20\u56FE\u7247";
      entry.remove.title = "\u79FB\u9664\u7B2C " + (index + 1) + " \u5F20\u56FE\u7247";
    });
    const list = entries[0]?.row.parentElement;
    if (list) {
      list.classList.add("snap-attachment-list");
      if (this.header.nextElementSibling !== list) list.before(this.header);
      const count = entries.length + " \u5F20\u5F85\u53D1\u9001";
      const status = query(this.header, "span");
      if (status.textContent !== count) status.textContent = count;
      query(this.header, "button").disabled = composer.busy;
    } else this.header.remove();
    if (this.undo && !composer.isCurrent(this.undo.context)) this.clearUndo();
    if (this.dialog && (!composer.isCurrent(this.previewContext) || !entries.some((entry) => entry.key === this.previewKey)))
      this.closePreview();
    composer.container()?.classList.toggle("snap-busy", composer.busy);
  }
  clearUndo() {
    clearTimeout(this.undoTimer);
    this.undo = null;
    document.querySelector("#snap-undo")?.remove();
  }
  async remove(entries) {
    if (!entries.length) return;
    const context = this.composer.context();
    await this.composer.run(async () => {
      const blobs = await Promise.all(
        entries.map((entry) => this.composer.blob(entry))
      );
      this.composer.assertCurrent(context);
      for (const entry of [...entries].reverse())
        this.composer.remove(entry.key, context);
      this.closePreview();
      this.clearUndo();
      this.undo = { blobs, context };
      this.say("\u5DF2\u79FB\u9664 " + entries.length + " \u5F20\u56FE\u7247", false, {
        label: "\u64A4\u9500",
        id: "snap-undo",
        action: () => this.restore()
      });
      this.undoTimer = setTimeout(() => this.clearUndo(), 1e4);
    });
  }
  async restore() {
    const undo = this.undo;
    if (!undo) return;
    await this.composer.run(async () => {
      this.composer.assertCurrent(undo.context);
      if (this.composer.entries().length + undo.blobs.length > this.composer.maxImages)
        throw new Error("\u56FE\u7247\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650\uFF0C\u8BF7\u5148\u79FB\u9664\u4E00\u4E9B\u518D\u64A4\u9500");
      let count = 0;
      while (undo.blobs.length) {
        await this.composer.append(undo.blobs[0], undo.context);
        undo.blobs.shift();
        count++;
      }
      this.clearUndo();
      this.say("\u5DF2\u5C06 " + count + " \u5F20\u56FE\u7247\u6062\u590D\u5230\u672B\u5C3E");
    });
  }
  closePreview() {
    this.dialog?.close();
    this.dialog?.remove();
    this.dialog = null;
  }
  preview(key) {
    const entries = this.composer.entries();
    let index = entries.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    this.closePreview();
    this.previewContext = this.composer.context();
    this.previewKey = key;
    const dialog = document.createElement("dialog");
    this.dialog = dialog;
    dialog.id = "snap-preview";
    dialog.setAttribute("aria-label", "\u5F85\u53D1\u9001\u56FE\u7247\u9884\u89C8");
    dialog.innerHTML = '<header><button type="button" data-action="close" aria-label="\u5173\u95ED\u56FE\u7247\u9884\u89C8">\u8FD4\u56DE</button><span aria-live="polite"></span><button type="button" data-action="remove" aria-label="\u79FB\u9664\u5F53\u524D\u56FE\u7247">\u79FB\u9664</button></header><div class="snap-preview-stage"><img alt="\u5F85\u53D1\u9001\u56FE\u7247" /></div><footer><button type="button" data-action="previous" aria-label="\u4E0A\u4E00\u5F20\u56FE\u7247">\u2190 \u4E0A\u4E00\u5F20</button><button type="button" data-action="zoom" aria-label="\u653E\u5927\u56FE\u7247">\u653E\u5927</button><button type="button" data-action="next" aria-label="\u4E0B\u4E00\u5F20\u56FE\u7247">\u4E0B\u4E00\u5F20 \u2192</button></footer>';
    const picture = query(dialog, "img");
    const stage = query(dialog, ".snap-preview-stage");
    const zoomButton = query(
      dialog,
      '[data-action="zoom"]'
    );
    const render = () => {
      const current = this.composer.entries();
      index = Math.max(0, Math.min(index, current.length - 1));
      const item = current[index];
      this.previewKey = item.key;
      picture.src = item.key;
      picture.alt = "\u7B2C " + (index + 1) + " \u5F20\u5F85\u53D1\u9001\u56FE\u7247";
      stage.classList.remove("zoomed");
      zoomButton.textContent = "\u653E\u5927";
      zoomButton.setAttribute("aria-label", "\u653E\u5927\u56FE\u7247");
      query(dialog, "header span").textContent = index + 1 + " / " + current.length;
      query(
        dialog,
        '[data-action="previous"]'
      ).disabled = index === 0;
      query(
        dialog,
        '[data-action="next"]'
      ).disabled = index === current.length - 1;
    };
    const zoom = () => {
      const enlarged = stage.classList.toggle("zoomed");
      zoomButton.textContent = enlarged ? "\u9002\u5408\u5C4F\u5E55" : "\u653E\u5927";
      zoomButton.setAttribute(
        "aria-label",
        enlarged ? "\u9002\u5408\u5C4F\u5E55" : "\u653E\u5927\u56FE\u7247"
      );
    };
    query(dialog, '[data-action="close"]').onclick = () => this.closePreview();
    zoomButton.onclick = zoom;
    picture.ondblclick = zoom;
    const move = (direction) => {
      index += direction;
      render();
    };
    query(
      dialog,
      '[data-action="previous"]'
    ).onclick = () => move(-1);
    query(
      dialog,
      '[data-action="next"]'
    ).onclick = () => move(1);
    query(dialog, '[data-action="remove"]').onclick = () => this.remove(
      this.composer.entries().filter((entry) => entry.key === this.previewKey)
    );
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }
    });
    let start = null;
    stage.addEventListener(
      "touchstart",
      (event) => {
        start = event.touches.length === 1 ? event.touches[0] : null;
      },
      { passive: true }
    );
    stage.addEventListener(
      "touchend",
      (event) => {
        const end = event.changedTouches[0];
        if (start && end && !stage.classList.contains("zoomed") && Math.abs(end.clientX - start.clientX) > 60 && Math.abs(end.clientY - start.clientY) < 60)
          move(end.clientX < start.clientX ? 1 : -1);
        start = null;
      },
      { passive: true }
    );
    dialog.oncancel = () => this.closePreview();
    document.body.append(dialog);
    render();
    dialog.showModal();
  }
};

// web/composer.ts
var Composer = class {
  say;
  changed;
  busy = false;
  epoch = 0;
  maxImages = 12;
  nativeClick = false;
  constructor(say, changed) {
    this.say = say;
    this.changed = changed;
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target.closest("button,a") : null;
        if (target?.matches(
          "#new-chat-button,#sidebar-new-chat-button,a[href='/']"
        )) {
          this.epoch++;
          this.changed();
        }
        if (this.busy && target?.matches("#send-message-button")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.say("\u56FE\u7247\u6B63\u5728\u52A0\u5165\uFF0C\u7A0D\u7B49\u4E00\u4E0B");
        }
      },
      true
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (this.busy && event.key === "Enter" && !event.shiftKey && !event.isComposing && event.target instanceof Element && event.target.closest("#chat-input")) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true
    );
    window.addEventListener("popstate", () => {
      this.epoch++;
      this.changed();
    });
  }
  container() {
    return document.querySelector("#message-input-container");
  }
  entries() {
    const container = this.container();
    if (!container) return [];
    return [
      ...container.querySelectorAll(
        'button[aria-label="\u79FB\u9664\u6587\u4EF6"],button[aria-label="Remove file"]'
      )
    ].flatMap((remove) => {
      const row = remove.closest(".group");
      const image = row?.querySelector("img");
      const preview = image?.closest("button");
      const key = image?.getAttribute("src");
      return row && image && preview && key ? [{ key, image, row, remove, preview }] : [];
    });
  }
  context() {
    return {
      editor: document.querySelector("#chat-input"),
      container: this.container(),
      path: location.pathname,
      epoch: this.epoch
    };
  }
  isCurrent(context) {
    return Boolean(
      context?.editor && context.editor === document.querySelector("#chat-input") && context.container === this.container() && context.path === location.pathname && context.epoch === this.epoch
    );
  }
  assertCurrent(context) {
    if (!this.isCurrent(context))
      throw new Error("\u5BF9\u8BDD\u5DF2\u5207\u6362\uFF0C\u8BF7\u5728\u5F53\u524D\u5BF9\u8BDD\u91CD\u65B0\u6DFB\u52A0\u56FE\u7247");
  }
  async run(action) {
    if (this.busy) return;
    this.busy = true;
    this.changed();
    try {
      return await action();
    } catch (error) {
      this.say(
        error instanceof Error ? error.message : "\u56FE\u7247\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5",
        true
      );
    } finally {
      this.busy = false;
      this.changed();
    }
  }
  async append(blob, context, name = "Snap-Solver-" + Date.now() + ".jpg") {
    this.assertCurrent(context);
    const editor = context.editor;
    if (!editor) throw new Error("\u5BF9\u8BDD\u5DF2\u5207\u6362\uFF0C\u8BF7\u5728\u5F53\u524D\u5BF9\u8BDD\u91CD\u65B0\u6DFB\u52A0\u56FE\u7247");
    const before = new Set(this.entries().map((entry) => entry.key));
    if (before.size >= this.maxImages)
      throw new Error(
        "\u6BCF\u6B21\u6700\u591A\u6DFB\u52A0 " + this.maxImages + " \u5F20\u56FE\u7247\uFF0C\u8BF7\u5148\u53D1\u9001\u6216\u79FB\u9664\u4E00\u4E9B"
      );
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([blob], name, { type: blob.type || "image/jpeg" })
    );
    editor.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer
      })
    );
    const deadline = Date.now() + 15e3;
    while (Date.now() < deadline) {
      this.assertCurrent(context);
      const entry = this.entries().find((item) => !before.has(item.key));
      if (entry) {
        entry.row.classList.add("snap-just-added");
        entry.row.scrollIntoView({ block: "nearest", inline: "nearest" });
        setTimeout(() => entry.row.classList.remove("snap-just-added"), 800);
        return entry;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("\u56FE\u7247\u5C1A\u672A\u52A0\u5165\uFF0C\u8BF7\u67E5\u770B\u9644\u4EF6\u5E76\u786E\u8BA4\u6A21\u578B\u652F\u6301\u56FE\u7247\uFF0C\u518D\u91CD\u8BD5");
  }
  remove(key, context) {
    this.assertCurrent(context);
    const entry = this.entries().find((item) => item.key === key);
    if (!entry) throw new Error("\u8FD9\u5F20\u56FE\u7247\u5DF2\u4E0D\u5728\u5F53\u524D\u8349\u7A3F\u4E2D");
    this.nativeClick = true;
    try {
      entry.remove.click();
    } finally {
      this.nativeClick = false;
    }
  }
  async blob(entry) {
    const url = new URL(entry.key, location.href);
    if (!["data:", "blob:"].includes(url.protocol) && url.origin !== location.origin)
      throw new Error("\u65E0\u6CD5\u6062\u590D\u8FD9\u5F20\u5916\u90E8\u56FE\u7247");
    const response = await fetch(url, {
      signal: AbortSignal.timeout(1e4),
      ...url.origin === location.origin ? {
        headers: {
          Authorization: "Bearer " + localStorage.getItem("token")
        }
      } : {}
    });
    if (!response.ok) throw new Error("\u56FE\u7247\u8BFB\u53D6\u5931\u8D25\uFF0C\u539F\u56FE\u5DF2\u4FDD\u7559");
    return response.blob();
  }
};

// web/layout.ts
var Layout = class {
  welcome;
  context;
  constructor() {
    const viewport = window.visualViewport;
    const resize = () => {
      if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
      const height = viewport?.height || window.innerHeight;
      document.documentElement.style.setProperty(
        "--snap-viewport-height",
        height + "px"
      );
      document.documentElement.classList.toggle(
        "snap-short-viewport",
        height <= 620
      );
    };
    viewport?.addEventListener("resize", resize, { passive: true });
    window.addEventListener("resize", resize, { passive: true });
    resize();
    this.welcome = document.createElement("section");
    this.welcome.id = "snap-welcome";
    this.welcome.innerHTML = `
      <div class="snap-paper-stack" aria-hidden="true">
        <div class="snap-paper-back"></div>
        <div class="snap-paper-front">
          <div class="snap-paper-top"><i></i><i></i><i></i></div>
          <svg viewBox="0 0 140 82" fill="none"><path d="M29 60h80L29 15v45Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M29 49h11v11" stroke="currentColor" stroke-width="1.5"/><path d="M116 22h10m-5-5v10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          <div class="snap-paper-lines"><i></i><i></i></div>
        </div>
        <span class="snap-paper-plus">+</span>
      </div>
      <h1>\u4ECE\u4E00\u5F20\u622A\u56FE\u5F00\u59CB</h1>
      <p>\u8FDE\u7EED\u622A\u5C4F\uFF0C\u653E\u5728\u4E00\u8D77\u95EE\u3002</p>`;
    this.context = document.createElement("div");
    this.context.id = "snap-context";
  }
  sync(container, navbar, connection, models, hasModels) {
    document.documentElement.classList.toggle(
      "snap-no-models",
      hasModels === false
    );
    const title = hasModels === false ? "\u8FDE\u63A5\u6A21\u578B\uFF0C\u5373\u53EF\u5F00\u59CB" : "\u4ECE\u4E00\u5F20\u622A\u56FE\u5F00\u59CB";
    const caption = hasModels === false ? "\u5728\u53F3\u4E0A\u89D2\u6DFB\u52A0\u6A21\u578B\u5BC6\u94A5\u3002" : "\u8FDE\u7EED\u622A\u5C4F\uFF0C\u653E\u5728\u4E00\u8D77\u95EE\u3002";
    const heading = this.welcome.querySelector("h1");
    const paragraph = this.welcome.querySelector("p");
    if (heading && heading.textContent !== title) heading.textContent = title;
    if (paragraph && paragraph.textContent !== caption)
      paragraph.textContent = caption;
    if (navbar) {
      navbar.classList.add("snap-navbar");
      navbar.querySelector(".pointer-events-none.invisible:has(.truncate)")?.classList.add("snap-chat-title");
      if (this.context.parentElement !== navbar) navbar.append(this.context);
      if (connection.parentElement !== this.context)
        this.context.append(connection);
      if (models.parentElement !== this.context) this.context.append(models);
    }
    if (!container) return;
    const start = container.closest(".translate-y-6");
    if (start) {
      start.classList.add("snap-start");
      start.parentElement?.classList.add("snap-start-host");
      const column = start.querySelector(
        ":scope > .text-3xl > .flex-col"
      );
      if (column) {
        column.parentElement?.classList.add("snap-start-body");
        column.classList.add("snap-start-column");
        column.firstElementChild?.classList.add("snap-model-identity");
        let wrapper = container.parentElement;
        while (wrapper && wrapper !== column) {
          wrapper.classList.add("snap-compose-chain");
          wrapper = wrapper.parentElement;
        }
      }
      if (this.welcome.parentElement !== container)
        container.prepend(this.welcome);
    } else this.welcome.remove();
    container.classList.toggle(
      "snap-has-images",
      Boolean(container.querySelector(".snap-attachment"))
    );
    const input = container.querySelector(
      "#chat-input-container"
    );
    input?.parentElement?.classList.add("snap-text-entry");
    for (const node of container.children) {
      if (node.matches(".flex.justify-between"))
        node.classList.add("snap-send-row");
    }
  }
};

// web/scope.ts
function applyScope() {
  for (const link of document.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href");
    if (href && /^\/(admin|workspace|playground|notes|channels|calendar|automations|apps)(\/|$)/.test(
      href
    ))
      link.classList.add("snap-unused");
  }
  const unnecessary = /* @__PURE__ */ new Set([
    "\u5BF9\u8BDD\u9AD8\u7EA7\u8BBE\u7F6E",
    "Chat Controls",
    "\u8BED\u97F3\u6A21\u5F0F",
    "Voice mode",
    "\u7528\u6237\u83DC\u5355",
    "User menu",
    "\u6717\u8BFB",
    "Read Aloud",
    "\u6BD4\u8F83\u6A21\u578B",
    "Compare Models",
    "\u6DFB\u52A0\u6A21\u578B",
    "Add Model",
    "\u590D\u5236\u5BF9\u8BDD",
    "Copy Chat",
    "\u7EE7\u7EED\u56DE\u7B54",
    "Continue Response"
  ]);
  for (const element of document.querySelectorAll(
    "button[aria-label]"
  )) {
    if (unnecessary.has(element.getAttribute("aria-label") ?? ""))
      element.classList.add("snap-unused");
  }
  const menuItems = /* @__PURE__ */ new Set([
    "\u5206\u4EAB",
    "\u5206\u4EAB\u5BF9\u8BDD",
    "Share",
    "Share Chat",
    "\u6DFB\u52A0\u5230\u7B14\u8BB0",
    "Add to Notes",
    "\u514B\u9686",
    "Clone",
    "\u79FB\u52A8\u5230\u6587\u4EF6\u5939",
    "Move to Folder"
  ]);
  for (const item of document.querySelectorAll(
    '[role="menuitem"]'
  )) {
    const text = item.textContent?.trim();
    if (text && menuItems.has(text)) item.classList.add("snap-unused");
  }
  const sidebar = document.querySelector("#sidebar > div");
  if (sidebar && !sidebar.querySelector("#snap-sidebar-settings")) {
    const link = document.createElement("a");
    link.id = "snap-sidebar-settings";
    link.href = "/snap/models";
    link.textContent = "\u6A21\u578B\u8BBE\u7F6E";
    sidebar.append(link);
  }
  const labels = /* @__PURE__ */ new Map([
    ["\u5C55\u5F00\u4FA7\u8FB9\u680F", "\u5BF9\u8BDD"],
    ["Open Sidebar", "\u5BF9\u8BDD"],
    ["\u65B0\u5BF9\u8BDD", "\u65B0\u5BF9\u8BDD"],
    ["New Chat", "\u65B0\u5BF9\u8BDD"],
    ["\u5BF9\u8BDD\u64CD\u4F5C", "\u66F4\u591A"],
    ["Chat actions", "\u66F4\u591A"],
    ["\u53D1\u9001\u6D88\u606F", "\u53D1\u9001"],
    ["Send message", "\u53D1\u9001"],
    ["\u505C\u6B62", "\u505C\u6B62\u56DE\u7B54"],
    ["Stop", "\u505C\u6B62\u56DE\u7B54"],
    ["\u590D\u5236", "\u590D\u5236"],
    ["Copy", "\u590D\u5236"],
    ["\u7F16\u8F91", "\u7F16\u8F91"],
    ["Edit", "\u7F16\u8F91"],
    ["\u91CD\u65B0\u751F\u6210", "\u91CD\u7B54"],
    ["Regenerate", "\u91CD\u7B54"],
    ["\u6EDA\u52A8\u5230\u5E95\u90E8", "\u6700\u65B0\u56DE\u590D"],
    ["Scroll to bottom", "\u6700\u65B0\u56DE\u590D"],
    ["\u5C55\u5F00\u8F93\u5165\u6846", "\u5C55\u5F00"],
    ["Expand input", "\u5C55\u5F00"]
  ]);
  for (const button of document.querySelectorAll(
    "button[aria-label], #send-message-button"
  )) {
    if (button.id === "new-chat-button" || button.closest('#sidebar, [role="menu"], dialog')) {
      delete button.dataset.snapLabel;
      continue;
    }
    const label = button.id === "send-message-button" ? "\u53D1\u9001" : labels.get(button.getAttribute("aria-label") ?? "");
    if (button.id === "send-message-button")
      button.setAttribute("aria-label", "\u53D1\u9001\u6D88\u606F");
    if (label && !button.textContent?.trim()) button.dataset.snapLabel = label;
    else delete button.dataset.snapLabel;
  }
}

// web/extension.ts
(() => {
  if (window.__snapSolver) return;
  window.__snapSolver = true;
  let cropper = null, state, cropContext, dialog = null, image, currentCapture, lastFocus = null, hasModels, modelsFailed = false;
  const svg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8"/></svg>';
  const bar = document.createElement("div");
  bar.id = "snap-toolbar";
  const capture = document.createElement("button");
  capture.id = "snap-capture";
  capture.type = "button";
  capture.innerHTML = svg + "<span>\u622A\u5C4F</span>";
  capture.title = "\u6DFB\u52A0\u4E00\u5F20\u7535\u8111\u622A\u56FE\uFF0C\u53EF\u8FDE\u7EED\u6DFB\u52A0";
  const captureLabel = query(capture, "span");
  const crop = document.createElement("button");
  crop.id = "snap-crop";
  crop.type = "button";
  crop.title = "\u6846\u9009\u622A\u5C4F";
  crop.setAttribute("aria-label", "\u6846\u9009\u622A\u5C4F");
  crop.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M7 3v14h14M3 7h14v14"/></svg><span>\u6846\u9009</span>';
  const modelLink = document.createElement("a");
  modelLink.href = "/snap/models";
  modelLink.id = "snap-models";
  modelLink.title = "\u6A21\u578B\u8FDE\u63A5\u4E0E\u8BBE\u7F6E";
  modelLink.setAttribute("aria-label", "\u6A21\u578B\u8FDE\u63A5\u4E0E\u8BBE\u7F6E");
  modelLink.innerHTML = '<span>\u6A21\u578B\u8BBE\u7F6E</span><span aria-hidden="true">\u203A</span>';
  const modelLinkLabel = query(modelLink, "span");
  const connection = document.createElement("button");
  connection.type = "button";
  connection.id = "snap-connection";
  connection.setAttribute("aria-live", "polite");
  connection.textContent = "\u6B63\u5728\u8FDE\u63A5\u7535\u8111";
  const displays = document.createElement("select");
  displays.id = "snap-display";
  displays.setAttribute("aria-label", "\u9009\u62E9\u622A\u5C4F\u5C4F\u5E55");
  displays.hidden = true;
  displays.onchange = () => localStorage.setItem("snap.display", displays.value);
  const upload = document.createElement("button");
  upload.type = "button";
  upload.id = "snap-upload";
  upload.title = "\u6DFB\u52A0\u624B\u673A\u56FE\u7247";
  upload.setAttribute("aria-label", "\u6DFB\u52A0\u624B\u673A\u56FE\u7247");
  upload.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/></svg><span>\u624B\u673A\u56FE\u7247</span>';
  const picker = document.createElement("input");
  picker.type = "file";
  picker.id = "snap-image-picker";
  picker.accept = "image/*";
  picker.multiple = true;
  picker.hidden = true;
  upload.onclick = () => picker.click();
  picker.onchange = async () => {
    if (!picker.files) return;
    const files = [...picker.files];
    picker.value = "";
    const context = composer.context();
    await composer.run(async () => {
      if (files.length + composer.entries().length > composer.maxImages)
        throw new Error("\u6BCF\u6B21\u6700\u591A\u6DFB\u52A0 " + composer.maxImages + " \u5F20\u56FE\u7247");
      for (const file of files) await composer.append(file, context, file.name);
    });
  };
  const sourceRow = document.createElement("div");
  sourceRow.className = "snap-source-row";
  const sourceLabel = document.createElement("span");
  sourceLabel.className = "snap-source-label";
  sourceLabel.textContent = "\u6DFB\u52A0\u56FE\u7247";
  const source = document.createElement("div");
  source.id = "snap-capture-source";
  source.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
  const singleDisplay = document.createElement("span");
  singleDisplay.textContent = "\u7535\u8111\u5C4F\u5E55";
  source.append(singleDisplay, displays);
  sourceRow.append(sourceLabel, source);
  const actions = document.createElement("div");
  actions.className = "snap-toolbar-actions";
  actions.append(capture, crop, upload);
  const hint = document.createElement("div");
  hint.id = "snap-composer-hint";
  hint.hidden = true;
  const hintText = document.createElement("span");
  hintText.setAttribute("role", "status");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "\u91CD\u8BD5";
  retry.onclick = async () => {
    retry.disabled = true;
    await heartbeat();
    if (state?.ready && !state.paused) await loadModels();
    retry.disabled = false;
  };
  hint.append(hintText, retry);
  bar.append(sourceRow, actions, hint, picker);
  const toast = document.createElement("div");
  toast.id = "snap-toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  document.body.append(bar, toast, connection);
  let toastTimer;
  function say(text, error = false, action) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    if (action) {
      const undo = document.createElement("button");
      undo.type = "button";
      undo.id = action.id;
      undo.textContent = action.label;
      undo.onclick = action.action;
      toast.append(undo);
    }
    toast.classList.toggle("error", error);
    toast.hidden = false;
    toastTimer = setTimeout(
      () => {
        toast.hidden = true;
      },
      action ? 1e4 : 4500
    );
  }
  const composer = new Composer(say, () => refresh());
  const attachments = new Attachments(composer, say);
  const layout = new Layout();
  let refreshQueued = false;
  function refresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(() => {
      refreshQueued = false;
      visibility();
      attachments.sync();
      layout.sync(
        composer.container(),
        document.querySelector("#chat-container nav"),
        connection,
        modelLink,
        hasModels
      );
      applyScope();
      const blocked = state?.paused || !state?.ready || state?.error || !composer.context().editor || composer.busy || hasModels !== true;
      const full = composer.entries().length >= composer.maxImages;
      const needsPermission = state?.permission !== "granted";
      capture.disabled = crop.disabled = Boolean(
        blocked || full || needsPermission
      );
      upload.disabled = Boolean(blocked || full);
      displays.disabled = Boolean(blocked);
      for (const link of document.querySelectorAll('a[href="/snap/models"]'))
        link.setAttribute(
          "aria-disabled",
          String(!state?.ready || Boolean(state?.paused || state?.error))
        );
      capture.setAttribute("aria-busy", String(composer.busy));
      const label = composer.busy ? "\u5904\u7406\u4E2D" : composer.entries().length ? "\u7EE7\u7EED\u622A\u5C4F" : "\u622A\u5C4F";
      if (captureLabel.textContent !== label) captureLabel.textContent = label;
      if (full)
        capture.title = "\u6700\u591A " + composer.maxImages + " \u5F20\uFF0C\u8BF7\u5148\u53D1\u9001\u6216\u79FB\u9664\u56FE\u7247";
      else capture.title = "\u6DFB\u52A0\u4E00\u5F20\u7535\u8111\u622A\u56FE\uFF0C\u53EF\u8FDE\u7EED\u6DFB\u52A0";
      const reason = state?.paused ? "\u8BF7\u5728\u7535\u8111\u4E0A\u6062\u590D\u624B\u673A\u8BBF\u95EE" : state?.error ? "\u542F\u52A8\u5931\u8D25\uFF0C\u8BF7\u67E5\u770B\u7535\u8111 App" : !state?.ready ? state?.disconnected ? "\u68C0\u67E5\u540C\u4E00 Wi-Fi\uFF0C\u4FDD\u6301\u7535\u8111 App \u5F00\u542F" : state ? "\u7B49\u5F85\u7535\u8111\u542F\u52A8" : "\u6B63\u5728\u8FDE\u63A5\u7535\u8111" : modelsFailed ? "\u6A21\u578B\u5217\u8868\u672A\u52A0\u8F7D" : hasModels === false ? "\u5148\u8FDE\u63A5\u4E00\u4E2A\u6A21\u578B\uFF0C\u518D\u6DFB\u52A0\u56FE\u7247" : hasModels === void 0 ? "\u6B63\u5728\u8BFB\u53D6\u6A21\u578B\u2026" : full ? "\u5DF2\u6EE1 " + composer.maxImages + " \u5F20\uFF0C\u53D1\u9001\u6216\u79FB\u9664\u540E\u518D\u52A0" : needsPermission ? "\u8BF7\u5728\u7535\u8111\u4E0A\u5F00\u542F\u622A\u5C4F\u6743\u9650" : "";
      hint.hidden = !reason;
      if (hintText.textContent !== reason) hintText.textContent = reason;
      retry.hidden = !(modelsFailed || state?.disconnected);
    });
  }
  async function api(url, body) {
    const response = await fetch(
      url,
      body === void 0 ? { signal: AbortSignal.timeout(15e3) } : {
        signal: AbortSignal.timeout(2e4),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Snap-Client": "mobile"
        },
        body: JSON.stringify(body)
      }
    );
    if (response.status === 401) {
      location.replace("/snap/pair");
      throw new Error("\u8FDE\u63A5\u5DF2\u5931\u6548");
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "\u8FDE\u63A5\u5931\u8D25");
    return data;
  }
  async function heartbeat() {
    try {
      const next = await api("/snap/api/status");
      state = next;
      connection.title = next.paused ? "\u624B\u673A\u8BBF\u95EE\u5DF2\u6682\u505C" : next.error ? "\u7535\u8111\u542F\u52A8\u5931\u8D25" : !next.ready ? "\u7535\u8111\u6B63\u5728\u542F\u52A8" : next.permission !== "granted" ? "\u622A\u5C4F\u672A\u6388\u6743" : "\u7535\u8111\u5DF2\u8FDE\u63A5";
      connection.setAttribute("aria-label", connection.title);
      connection.classList.toggle(
        "offline",
        connection.title !== "\u7535\u8111\u5DF2\u8FDE\u63A5"
      );
      if (connection.textContent !== connection.title)
        connection.textContent = connection.title;
      connection.onclick = () => say(
        next.paused ? "\u8BF7\u5728\u7535\u8111 App \u4E2D\u6062\u590D\u624B\u673A\u8BBF\u95EE" : !next.ready || next.error ? "\u8BF7\u67E5\u770B\u7535\u8111 App \u7684\u542F\u52A8\u72B6\u6001" : next.permission !== "granted" ? "\u8BF7\u5728\u7535\u8111 App \u4E2D\u5141\u8BB8\u5C4F\u5E55\u5F55\u5236\uFF0C\u518D\u91CD\u65B0\u622A\u5C4F" : "\u7535\u8111\u5DF2\u8FDE\u63A5 \xB7 \u622A\u56FE\u4F1A\u5148\u52A0\u5165\u9644\u4EF6\uFF0C\u53D1\u9001\u540E\u624D\u4EA4\u7ED9\u6A21\u578B"
      );
      composer.maxImages = next.maxImages || 12;
      const signature = JSON.stringify(next.displays);
      if (displays.dataset.signature !== signature) {
        displays.dataset.signature = signature;
        displays.replaceChildren(
          ...(next.displays || []).map((screen, index) => {
            const option = document.createElement("option");
            option.value = screen.id;
            option.textContent = "\u5C4F\u5E55 " + (index + 1) + (screen.primary ? " \xB7 \u4E3B\u5C4F" : "");
            return option;
          })
        );
        displays.hidden = (next.displays?.length || 0) < 2;
        singleDisplay.hidden = !displays.hidden;
        displays.value = localStorage.getItem("snap.display") || next.displays?.find((screen) => screen.primary)?.id || "";
        if (!displays.value && displays.options.length)
          displays.selectedIndex = 0;
        localStorage.setItem("snap.display", displays.value);
      }
      refresh();
    } catch {
      connection.title = "\u7535\u8111\u8FDE\u63A5\u5DF2\u65AD\u5F00";
      connection.setAttribute("aria-label", connection.title);
      connection.classList.add("offline");
      connection.textContent = "\u7535\u8111\u8FDE\u63A5\u5DF2\u65AD\u5F00";
      connection.onclick = () => {
        say("\u8BF7\u786E\u8BA4\u624B\u673A\u4E0E\u7535\u8111\u5728\u540C\u4E00 Wi-Fi\uFF0C\u4E14\u7535\u8111 App \u6B63\u5728\u8FD0\u884C");
        heartbeat();
      };
      state = {
        ...state,
        ready: false,
        paused: false,
        error: "",
        disconnected: true
      };
      refresh();
    }
  }
  function loadCropper() {
    if (window.Cropper) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/snap/vendor/cropper.css";
      document.head.append(link);
      const script = document.createElement("script");
      script.src = "/snap/vendor/cropper.js";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("\u88C1\u526A\u7EC4\u4EF6\u52A0\u8F7D\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u9875\u9762"));
      document.head.append(script);
    });
  }
  function closeCrop() {
    cropper?.destroy();
    cropper = null;
    dialog?.remove();
    dialog = null;
    document.documentElement.classList.remove("snap-cropping");
    lastFocus?.focus();
  }
  function button(text, action, className = "") {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.className = className;
    element.onclick = action;
    return element;
  }
  async function takeScreenshot(displayId, selectRegion = false) {
    const context = composer.context();
    await composer.run(async () => {
      if (composer.entries().length >= composer.maxImages)
        throw new Error("\u6BCF\u6B21\u6700\u591A\u6DFB\u52A0 " + composer.maxImages + " \u5F20\u56FE\u7247");
      const result = await api("/snap/api/capture", {
        displayId: displayId || localStorage.getItem("snap.display") || ""
      });
      composer.assertCurrent(context);
      localStorage.setItem("snap.display", result.displayId);
      displays.value = result.displayId;
      if (selectRegion) {
        await loadCropper();
        showCrop(result, context);
      } else {
        const picture = new Image();
        picture.src = result.image;
        await picture.decode();
        const canvas = document.createElement("canvas");
        canvas.width = result.width;
        canvas.height = result.height;
        const canvasContext = canvas.getContext("2d");
        if (!canvasContext) throw new Error("\u65E0\u6CD5\u5904\u7406\u622A\u56FE\uFF0C\u8BF7\u91CD\u8BD5");
        canvasContext.drawImage(picture, 0, 0, canvas.width, canvas.height);
        await attachCanvas(canvas, context);
      }
    });
  }
  function showCrop(result, context) {
    if (dialog) closeCrop();
    currentCapture = result;
    cropContext = context;
    localStorage.setItem("snap.display", result.displayId);
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overlay = document.createElement("div");
    dialog = overlay;
    overlay.id = "snap-crop-dialog";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "\u6846\u9009\u7535\u8111\u5C4F\u5E55");
    const header = document.createElement("div");
    header.className = "snap-crop-header";
    const title = document.createElement("div");
    title.innerHTML = "<strong>\u6846\u9009\u95EE\u9898</strong><small>\u62D6\u52A8\u8FB9\u89D2 \xB7 \u53CC\u6307\u7F29\u653E</small>";
    header.append(title, button("\u53D6\u6D88", closeCrop, "snap-ghost"));
    const controls = document.createElement("div");
    controls.className = "snap-crop-controls";
    const displaySelect = document.createElement("select");
    displaySelect.setAttribute("aria-label", "\u9009\u62E9\u7535\u8111\u5C4F\u5E55");
    for (const display of state?.displays || []) {
      const option = document.createElement("option");
      option.value = display.id;
      option.textContent = display.name + (display.primary ? " \xB7 \u4E3B\u5C4F" : "");
      displaySelect.append(option);
    }
    displaySelect.value = result.displayId;
    displaySelect.onchange = () => takeScreenshot(displaySelect.value, true);
    controls.append(
      displaySelect,
      button(
        "\u91CD\u65B0\u622A\u5C4F",
        () => {
          void takeScreenshot(displaySelect.value, true);
        },
        "snap-ghost"
      )
    );
    const area = document.createElement("div");
    area.className = "snap-crop-stage";
    image = document.createElement("img");
    image.alt = "\u7535\u8111\u622A\u56FE\uFF0C\u62D6\u52A8\u88C1\u526A\u6846\u9009\u62E9\u533A\u57DF";
    image.src = result.image;
    area.append(image);
    const footer = document.createElement("div");
    footer.className = "snap-crop-footer";
    const tools = document.createElement("div");
    tools.className = "snap-crop-tools";
    tools.append(
      button("\u7F29\u5C0F", () => cropper?.zoom(-0.15), "snap-ghost"),
      button("\u653E\u5927", () => cropper?.zoom(0.15), "snap-ghost"),
      button("\u91CD\u7F6E\u9009\u533A", () => cropper?.reset(), "snap-ghost")
    );
    const attach = button("\u6DFB\u52A0\u9009\u533A\u5230\u5BF9\u8BDD", attachCrop, "snap-primary");
    attach.id = "snap-attach";
    footer.append(tools, attach);
    overlay.append(header, controls, area, footer);
    document.body.append(overlay);
    document.documentElement.classList.add("snap-cropping");
    let remembered;
    try {
      remembered = JSON.parse(
        localStorage.getItem("snap.crop." + result.displayId) ?? ""
      );
    } catch {
    }
    const CropperClass = window.Cropper;
    if (!CropperClass) throw new Error("\u88C1\u526A\u7EC4\u4EF6\u52A0\u8F7D\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u9875\u9762");
    cropper = new CropperClass(image, {
      viewMode: 1,
      dragMode: "move",
      autoCropArea: 0.8,
      background: false,
      guides: true,
      responsive: true,
      zoomOnWheel: true,
      checkOrientation: false,
      ready() {
        if (remembered && remembered.width === result.width && remembered.height === result.height)
          cropper?.setData(remembered.data);
      }
    });
    attach.focus();
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeCrop();
      if (event.key === "Tab") {
        const items = [
          ...overlay.querySelectorAll(
            "button,select"
          )
        ].filter((item) => !item.disabled);
        const first = items[0], last = items[items.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
  }
  async function attachCrop() {
    if (!cropper || !cropContext || !currentCapture) return;
    const context = cropContext;
    const capture2 = currentCapture;
    if (!composer.isCurrent(context)) {
      say("\u8BF7\u5148\u8FD4\u56DE\u4E00\u4E2A\u5BF9\u8BDD\uFF0C\u518D\u6DFB\u52A0\u622A\u56FE\u3002", true);
      return;
    }
    const data = cropper.getData(true);
    if (data.width < 24 || data.height < 24) {
      say("\u9009\u533A\u592A\u5C0F\uFF0C\u8BF7\u6269\u5927\u4E00\u4E9B\u3002", true);
      return;
    }
    const canvas = cropper.getCroppedCanvas({
      maxWidth: 2560,
      maxHeight: 2560,
      fillColor: "#fff"
    });
    if (!canvas) {
      say("\u65E0\u6CD5\u751F\u6210\u622A\u56FE\uFF0C\u8BF7\u91CD\u8BD5\u3002", true);
      return;
    }
    const attach = document.querySelector("#snap-attach");
    if (composer.busy) return;
    if (!attach) return;
    attach.disabled = true;
    attach.textContent = "\u6B63\u5728\u6DFB\u52A0\u2026";
    await composer.run(async () => {
      await attachCanvas(canvas, context);
      localStorage.setItem(
        "snap.crop." + capture2.displayId,
        JSON.stringify({
          width: capture2.width,
          height: capture2.height,
          data
        })
      );
      closeCrop();
    });
    attach.disabled = false;
    attach.textContent = "\u6DFB\u52A0\u9009\u533A\u5230\u5BF9\u8BDD";
  }
  async function attachCanvas(canvas, context) {
    const blob = await new Promise(
      (resolve) => canvas.toBlob(resolve, "image/jpeg", 0.93)
    );
    if (!blob) throw new Error("\u56FE\u7247\u5904\u7406\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u622A\u5C4F");
    return composer.append(blob, context);
  }
  capture.onclick = () => {
    void takeScreenshot();
  };
  crop.onclick = () => {
    void takeScreenshot(void 0, true);
  };
  function visibility() {
    const container = document.querySelector(
      "#message-input-container"
    );
    bar.hidden = !container;
    connection.hidden = !container;
    if (container && bar.parentElement !== container) container.prepend(bar);
  }
  new MutationObserver(() => refresh()).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src"]
  });
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('a[href="/snap/models"][aria-disabled="true"]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        connection.click();
      }
      if (target?.closest("#send-message-button") && !composer.busy)
        attachments.clearUndo();
    },
    true
  );
  heartbeat();
  refresh();
  setInterval(heartbeat, 12e3);
  async function loadModels() {
    try {
      const data = await api("/snap/api/available-models");
      hasModels = data.available;
      modelsFailed = false;
      modelLinkLabel.textContent = hasModels ? "\u6A21\u578B\u8BBE\u7F6E" : "\u8FDE\u63A5\u6A21\u578B";
      modelLink.classList.toggle("needs-setup", !hasModels);
    } catch {
      modelsFailed = true;
    }
    refresh();
  }
  loadModels();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) heartbeat();
  });
})();
