/* Versioned DOM adapter for the unmodified Open WebUI 0.12.2 composer.
 * Read and mutate its real attachment list; never keep a second chat draft. */
export interface ComposerEntry {
  key: string;
  image: HTMLImageElement;
  row: HTMLElement;
  remove: HTMLElement;
  preview: HTMLElement;
}

export interface ComposerContext {
  editor: HTMLElement | null;
  container: HTMLElement | null;
  path: string;
  epoch: number;
}

export interface ToastAction {
  label: string;
  id: string;
  action: () => void;
}

export type Say = (text: string, error?: boolean, action?: ToastAction) => void;

export class Composer {
  say: Say;
  changed: () => void;
  busy = false;
  epoch = 0;
  maxImages = 12;
  nativeClick = false;

  constructor(say: Say, changed: () => void) {
    this.say = say;
    this.changed = changed;
    document.addEventListener(
      "click",
      (event) => {
        const target =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>("button,a")
            : null;
        if (
          target?.matches(
            "#new-chat-button,#sidebar-new-chat-button,a[href='/']",
          )
        ) {
          this.epoch++;
          this.changed();
        }
        if (this.busy && target?.matches("#send-message-button")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.say("图片正在加入，稍等一下");
        }
      },
      true,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (
          this.busy &&
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.isComposing &&
          event.target instanceof Element &&
          event.target.closest("#chat-input")
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
    window.addEventListener("popstate", () => {
      this.epoch++;
      this.changed();
    });
  }

  container(): HTMLElement | null {
    return document.querySelector<HTMLElement>("#message-input-container");
  }

  entries(): ComposerEntry[] {
    const container = this.container();
    if (!container) return [];
    return [
      ...container.querySelectorAll<HTMLElement>(
        'button[aria-label="移除文件"],button[aria-label="Remove file"]',
      ),
    ].flatMap((remove) => {
      const row = remove.closest<HTMLElement>(".group");
      const image = row?.querySelector<HTMLImageElement>("img");
      const preview = image?.closest<HTMLElement>("button");
      const key = image?.getAttribute("src");
      return row && image && preview && key
        ? [{ key, image, row, remove, preview }]
        : [];
    });
  }

  context(): ComposerContext {
    return {
      editor: document.querySelector<HTMLElement>("#chat-input"),
      container: this.container(),
      path: location.pathname,
      epoch: this.epoch,
    };
  }

  isCurrent(context: ComposerContext | undefined): boolean {
    return Boolean(
      context?.editor &&
        context.editor === document.querySelector("#chat-input") &&
        context.container === this.container() &&
        context.path === location.pathname &&
        context.epoch === this.epoch,
    );
  }

  assertCurrent(context: ComposerContext | undefined): void {
    if (!this.isCurrent(context))
      throw new Error("对话已切换，请在当前对话重新添加图片");
  }

  async run<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (this.busy) return;
    this.busy = true;
    this.changed();
    try {
      return await action();
    } catch (error) {
      this.say(
        error instanceof Error ? error.message : "图片操作失败，请重试",
        true,
      );
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  async append(
    blob: Blob,
    context: ComposerContext,
    name = "Snap-Solver-" + Date.now() + ".jpg",
  ): Promise<ComposerEntry> {
    this.assertCurrent(context);
    const editor = context.editor;
    if (!editor) throw new Error("对话已切换，请在当前对话重新添加图片");
    const before = new Set(this.entries().map((entry) => entry.key));
    if (before.size >= this.maxImages)
      throw new Error(
        "每次最多添加 " + this.maxImages + " 张图片，请先发送或移除一些",
      );
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([blob], name, { type: blob.type || "image/jpeg" }),
    );
    editor.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      }),
    );
    const deadline = Date.now() + 15000;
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
    throw new Error("图片尚未加入，请查看附件并确认模型支持图片，再重试");
  }

  remove(key: string, context: ComposerContext): void {
    this.assertCurrent(context);
    const entry = this.entries().find((item) => item.key === key);
    if (!entry) throw new Error("这张图片已不在当前草稿中");
    this.nativeClick = true;
    try {
      entry.remove.click();
    } finally {
      this.nativeClick = false;
    }
  }

  async blob(entry: ComposerEntry): Promise<Blob> {
    const url = new URL(entry.key, location.href);
    if (
      !["data:", "blob:"].includes(url.protocol) &&
      url.origin !== location.origin
    )
      throw new Error("无法恢复这张外部图片");
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      ...(url.origin === location.origin
        ? {
            headers: {
              Authorization: "Bearer " + localStorage.getItem("token"),
            },
          }
        : {}),
    });
    if (!response.ok) throw new Error("图片读取失败，原图已保留");
    return response.blob();
  }
}
