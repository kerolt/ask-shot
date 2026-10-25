import { Square } from "lucide-react";
import { useEffect, useRef } from "react";
import type { ChatMessage } from "../../../shared/contracts.ts";
import { Markdown } from "./Markdown.tsx";

interface MessageListProps {
  messages: ChatMessage[];
  streaming: { active: boolean; text: string };
  onPreview: (images: string[], index: number) => void;
}

function ImageGrid({
  images,
  onPreview,
}: {
  images: string[];
  onPreview: (images: string[], index: number) => void;
}) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {images.map((image, index) => (
        <button
          key={index}
          type="button"
          className="overflow-hidden rounded-lg border border-border bg-muted"
          onClick={() => onPreview(images, index)}
        >
          <img
            src={image}
            alt={"截图 " + (index + 1)}
            className="h-24 w-full object-cover"
          />
        </button>
      ))}
    </div>
  );
}

export function MessageList({
  messages,
  streaming,
  onPreview,
}: MessageListProps) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, streaming.text]);

  if (!messages.length && !streaming.active)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
        <div
          className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8" />
          </svg>
        </div>
        <h2 className="text-base font-semibold">拍下问题，开始提问</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          点击输入框旁的「截屏」添加电脑屏幕截图，可连续多张、按需框选，
          再输入问题发送。回答会在这里流式显示。
        </p>
      </div>
    );

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
      {messages.map((message) =>
        message.role === "user" ? (
          <div key={message.id} className="flex flex-col items-end">
            {message.images.length > 0 && (
              <ImageGrid images={message.images} onPreview={onPreview} />
            )}
            {message.content && (
              <div className="mt-1.5 max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-[15px] leading-relaxed text-primary-foreground">
                {message.content}
              </div>
            )}
          </div>
        ) : (
          <div
            key={message.id}
            className="max-w-[92%] self-start rounded-2xl rounded-bl-md border border-border bg-card px-3.5 py-2.5 text-card-foreground shadow-xs"
          >
            {message.content ? (
              <Markdown text={message.content} />
            ) : (
              <span className="text-sm text-muted-foreground">（无回答）</span>
            )}
          </div>
        ),
      )}
      {streaming.active && (
        <div className="max-w-[92%] self-start rounded-2xl rounded-bl-md border border-primary/30 bg-card px-3.5 py-2.5 shadow-xs">
          {streaming.text ? (
            <Markdown text={streaming.text} />
          ) : (
            <span className="inline-flex gap-1 py-1" aria-label="正在回答">
              <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />
              <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:150ms]" />
              <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:300ms]" />
            </span>
          )}
          <span className="sr-only">正在生成回答</span>
        </div>
      )}
      <div ref={bottom} />
    </div>
  );
}

export function StopButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground shadow-xs"
    >
      <Square className="size-3" aria-hidden="true" />
      停止生成
    </button>
  );
}
