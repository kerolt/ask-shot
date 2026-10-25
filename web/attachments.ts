import { query } from "../shared/dom.ts";
import type {
  Composer,
  ComposerContext,
  ComposerEntry,
  Say,
} from "./composer.ts";

interface UndoState {
  blobs: Blob[];
  context: ComposerContext;
}

export class Attachments {
  composer: Composer;
  say: Say;
  undo: UndoState | null = null;
  undoTimer: ReturnType<typeof setTimeout> | undefined;
  header: HTMLElement;
  dialog: HTMLDialogElement | null = null;
  previewContext: ComposerContext | undefined;
  previewKey = "";

  constructor(composer: Composer, say: Say) {
    this.composer = composer;
    this.say = say;
    this.header = document.createElement("div");
    this.header.id = "snap-attachment-heading";
    this.header.innerHTML =
      '<span role="status" aria-live="polite"></span><button type="button" aria-label="清空待发送图片">清空</button>';
    query<HTMLButtonElement>(this.header, "button").onclick = () =>
      this.remove(composer.entries());
    document.addEventListener(
      "click",
      (event) => {
        if (composer.nativeClick) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const entry = composer
          .entries()
          .find(
            (item) =>
              item.preview.contains(target) || item.remove.contains(target),
          );
        if (!entry) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (composer.busy) return;
        if (entry.remove.contains(target)) this.remove([entry]);
        else this.preview(entry.key);
      },
      true,
    );
  }

  sync(): void {
    const { composer } = this;
    const entries = composer.entries();
    entries.forEach((entry, index) => {
      entry.row.classList.add("snap-attachment");
      if (entry.row.dataset.snapIndex !== String(index + 1))
        entry.row.dataset.snapIndex = String(index + 1);
      entry.preview.title = "预览第 " + (index + 1) + " 张图片";
      entry.remove.title = "移除第 " + (index + 1) + " 张图片";
    });
    const list = entries[0]?.row.parentElement;
    if (list) {
      list.classList.add("snap-attachment-list");
      if (this.header.nextElementSibling !== list) list.before(this.header);
      const count = entries.length + " 张待发送";
      const status = query<HTMLElement>(this.header, "span");
      if (status.textContent !== count) status.textContent = count;
      query<HTMLButtonElement>(this.header, "button").disabled = composer.busy;
    } else this.header.remove();
    if (this.undo && !composer.isCurrent(this.undo.context)) this.clearUndo();
    if (
      this.dialog &&
      (!composer.isCurrent(this.previewContext) ||
        !entries.some((entry) => entry.key === this.previewKey))
    )
      this.closePreview();
    composer.container()?.classList.toggle("snap-busy", composer.busy);
  }

  clearUndo(): void {
    clearTimeout(this.undoTimer);
    this.undo = null;
    document.querySelector("#snap-undo")?.remove();
  }

  async remove(entries: ComposerEntry[]): Promise<void> {
    if (!entries.length) return;
    const context = this.composer.context();
    await this.composer.run(async () => {
      // Keep the original files until all recovery copies have been read.
      const blobs = await Promise.all(
        entries.map((entry) => this.composer.blob(entry)),
      );
      this.composer.assertCurrent(context);
      // Svelte updates the unkeyed list on its next tick. Remove descending
      // indices so one synchronous removal cannot shift the next handler.
      for (const entry of [...entries].reverse())
        this.composer.remove(entry.key, context);
      this.closePreview();
      this.clearUndo();
      this.undo = { blobs, context };
      this.say("已移除 " + entries.length + " 张图片", false, {
        label: "撤销",
        id: "snap-undo",
        action: () => this.restore(),
      });
      this.undoTimer = setTimeout(() => this.clearUndo(), 10000);
    });
  }

  async restore(): Promise<void> {
    const undo = this.undo;
    if (!undo) return;
    await this.composer.run(async () => {
      this.composer.assertCurrent(undo.context);
      if (
        this.composer.entries().length + undo.blobs.length >
        this.composer.maxImages
      )
        throw new Error("图片数量已达上限，请先移除一些再撤销");
      // Consume one at a time so a failed upload cannot duplicate restored files.
      let count = 0;
      while (undo.blobs.length) {
        await this.composer.append(undo.blobs[0], undo.context);
        undo.blobs.shift();
        count++;
      }
      this.clearUndo();
      this.say("已将 " + count + " 张图片恢复到末尾");
    });
  }

  closePreview(): void {
    this.dialog?.close();
    this.dialog?.remove();
    this.dialog = null;
  }

  preview(key: string): void {
    const entries = this.composer.entries();
    let index = entries.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    this.closePreview();
    this.previewContext = this.composer.context();
    this.previewKey = key;
    const dialog = document.createElement("dialog");
    this.dialog = dialog;
    dialog.id = "snap-preview";
    dialog.setAttribute("aria-label", "待发送图片预览");
    dialog.innerHTML =
      '<header><button type="button" data-action="close" aria-label="关闭图片预览">返回</button><span aria-live="polite"></span><button type="button" data-action="remove" aria-label="移除当前图片">移除</button></header><div class="snap-preview-stage"><img alt="待发送图片" /></div><footer><button type="button" data-action="previous" aria-label="上一张图片">← 上一张</button><button type="button" data-action="zoom" aria-label="放大图片">放大</button><button type="button" data-action="next" aria-label="下一张图片">下一张 →</button></footer>';
    const picture = query<HTMLImageElement>(dialog, "img");
    const stage = query<HTMLElement>(dialog, ".snap-preview-stage");
    const zoomButton = query<HTMLButtonElement>(
      dialog,
      '[data-action="zoom"]',
    );
    const render = () => {
      const current = this.composer.entries();
      index = Math.max(0, Math.min(index, current.length - 1));
      const item = current[index];
      this.previewKey = item.key;
      picture.src = item.key;
      picture.alt = "第 " + (index + 1) + " 张待发送图片";
      stage.classList.remove("zoomed");
      zoomButton.textContent = "放大";
      zoomButton.setAttribute("aria-label", "放大图片");
      query<HTMLElement>(dialog, "header span").textContent =
        index + 1 + " / " + current.length;
      query<HTMLButtonElement>(
        dialog,
        '[data-action="previous"]',
      ).disabled = index === 0;
      query<HTMLButtonElement>(
        dialog,
        '[data-action="next"]',
      ).disabled = index === current.length - 1;
    };
    const zoom = () => {
      const enlarged = stage.classList.toggle("zoomed");
      zoomButton.textContent = enlarged ? "适合屏幕" : "放大";
      zoomButton.setAttribute(
        "aria-label",
        enlarged ? "适合屏幕" : "放大图片",
      );
    };
    query<HTMLButtonElement>(dialog, '[data-action="close"]').onclick = () =>
      this.closePreview();
    zoomButton.onclick = zoom;
    picture.ondblclick = zoom;
    const move = (direction: number) => {
      index += direction;
      render();
    };
    query<HTMLButtonElement>(
      dialog,
      '[data-action="previous"]',
    ).onclick = () => move(-1);
    query<HTMLButtonElement>(
      dialog,
      '[data-action="next"]',
    ).onclick = () => move(1);
    query<HTMLButtonElement>(dialog, '[data-action="remove"]').onclick = () =>
      this.remove(
        this.composer
          .entries()
          .filter((entry) => entry.key === this.previewKey),
      );
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }
    });
    let start: Touch | null = null;
    stage.addEventListener(
      "touchstart",
      (event) => {
        start = event.touches.length === 1 ? event.touches[0] : null;
      },
      { passive: true },
    );
    stage.addEventListener(
      "touchend",
      (event) => {
        const end = event.changedTouches[0];
        if (
          start &&
          end &&
          !stage.classList.contains("zoomed") &&
          Math.abs(end.clientX - start.clientX) > 60 &&
          Math.abs(end.clientY - start.clientY) < 60
        )
          move(end.clientX < start.clientX ? 1 : -1);
        start = null;
      },
      { passive: true },
    );
    dialog.oncancel = () => this.closePreview();
    document.body.append(dialog);
    render();
    dialog.showModal();
  }
}
