import { Camera, Crop, SendHorizonal, Sparkles, X } from "lucide-react";
import { useRef, useState } from "react";
import type { PromptInfo, StatusInfo } from "../../../shared/contracts.ts";
import { Button } from "../../../ui/components/button.tsx";

interface ComposerProps {
  text: string;
  onTextChange: (value: string) => void;
  images: string[];
  maxImages: number;
  status: StatusInfo | null;
  capturing: boolean;
  streaming: boolean;
  prompts: PromptInfo[];
  promptId: string;
  onPromptId: (id: string) => void;
  onSend: () => void;
  onStop: () => void;
  onCapture: (displayId?: string) => void;
  onCrop: () => void;
  onRemoveImage: (index: number) => void;
  onClearImages: () => void;
  onPreview: (images: string[], index: number) => void;
}

export function Composer({
  text,
  onTextChange,
  images,
  maxImages,
  status,
  capturing,
  streaming,
  prompts,
  promptId,
  onPromptId,
  onSend,
  onStop,
  onCapture,
  onCrop,
  onRemoveImage,
  onClearImages,
  onPreview,
}: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [promptSheet, setPromptSheet] = useState(false);
  const [displaySheet, setDisplaySheet] = useState(false);
  const granted = status?.permission !== "denied" && status?.permission !== "asked";
  const displays = status?.displays ?? [];
  const full = images.length >= maxImages;
  const paused = status?.paused === true;

  function captureTarget(displayId?: string): void {
    setDisplaySheet(false);
    onCapture(displayId);
  }

  return (
    <div className="border-t border-border bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
      {promptId && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
          <Sparkles className="size-3" aria-hidden="true" />
          {prompts.find((prompt) => prompt.id === promptId)?.name || promptId}
          <button
            type="button"
            aria-label="取消提示词"
            className="rounded-full p-0.5 hover:bg-primary/15"
            onClick={() => onPromptId("")}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {images.length > 0 && (
        <div className="mb-2 flex items-center gap-2 overflow-x-auto pb-1">
          {images.map((image, index) => (
            <div key={index} className="relative shrink-0">
              <button
                type="button"
                className="block overflow-hidden rounded-lg border border-border"
                onClick={() => onPreview(images, index)}
              >
                <img
                  src={image}
                  alt={"附件 " + (index + 1)}
                  className="size-16 object-cover"
                />
              </button>
              <span className="absolute -left-1 -top-1 flex size-4.5 items-center justify-center rounded-full bg-foreground text-[10px] font-semibold text-background">
                {index + 1}
              </span>
              <button
                type="button"
                aria-label={"删除附件 " + (index + 1)}
                className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background"
                onClick={() => onRemoveImage(index)}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </div>
          ))}
          {images.length > 1 && (
            <button
              type="button"
              className="shrink-0 self-center text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={onClearImages}
            >
              清空
            </button>
          )}
        </div>
      )}

      <div className="flex items-end gap-2">
        <div className="flex gap-1 pb-1">
          <button
            type="button"
            id="snap-capture"
            aria-label="截屏"
            title="截屏"
            disabled={capturing || streaming || !granted || full || paused}
            onClick={() =>
              displays.length > 1 ? setDisplaySheet(true) : captureTarget()
            }
            className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40"
          >
            <Camera className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            id="snap-crop"
            aria-label="框选"
            title="框选"
            disabled={capturing || streaming || !granted || full || paused}
            onClick={onCrop}
            className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40"
          >
            <Crop className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="选择提示词"
            title="提示词"
            disabled={streaming || !prompts.length}
            onClick={() => setPromptSheet(true)}
            className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40"
          >
            <Sparkles className="size-5" aria-hidden="true" />
          </button>
        </div>
        <textarea
          id="chat-input"
          ref={input}
          rows={1}
          value={text}
          placeholder={capturing ? "正在截屏…" : "输入问题…"}
          disabled={streaming}
          className="max-h-36 min-h-10 flex-1 resize-none rounded-2xl border border-input bg-background px-3.5 py-2.5 text-[15px] leading-snug shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
          onChange={(event) => {
            onTextChange(event.target.value);
            const node = input.current;
            if (node) {
              node.style.height = "auto";
              node.style.height = Math.min(node.scrollHeight, 144) + "px";
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!streaming) onSend();
            }
          }}
        />
        {streaming ? (
          <Button
            size="sm"
            variant="outline"
            className="mb-0.5 rounded-full"
            onClick={onStop}
          >
            停止
          </Button>
        ) : (
          <button
            type="button"
            id="snap-send"
            aria-label="发送"
            disabled={(!text.trim() && !images.length) || capturing}
            onClick={onSend}
            className="mb-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
          >
            <SendHorizonal className="size-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {displaySheet && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-foreground/30"
          onClick={() => setDisplaySheet(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-card p-4 pb-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="mb-3 text-sm font-medium">选择屏幕</p>
            <div className="flex flex-col gap-1">
              {displays.map((display) => (
                <button
                  key={display.id}
                  type="button"
                  className="flex items-center justify-between rounded-lg px-3 py-3 text-left text-sm hover:bg-accent"
                  onClick={() => captureTarget(display.id)}
                >
                  <span>{display.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {display.width} × {display.height}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {promptSheet && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-foreground/30"
          onClick={() => setPromptSheet(false)}
        >
          <div
            className="max-h-[70vh] w-full overflow-y-auto rounded-t-2xl bg-card p-4 pb-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-medium">选择提示词</p>
              <button
                type="button"
                aria-label="关闭提示词"
                className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                onClick={() => setPromptSheet(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {prompts.map((prompt) => (
                <button
                  key={prompt.id}
                  type="button"
                  className={
                    "rounded-lg px-3 py-2.5 text-left hover:bg-accent " +
                    (prompt.id === promptId ? "bg-accent" : "")
                  }
                  onClick={() => {
                    onPromptId(prompt.id === promptId ? "" : prompt.id);
                    setPromptSheet(false);
                  }}
                >
                  <span className="block text-sm font-medium">
                    {prompt.name}
                  </span>
                  {prompt.description && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {prompt.description}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
