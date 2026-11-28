import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type Cropper from "cropperjs";

// Cropper.js 由网关从本地 node_modules 提供（/snap/vendor），与旧版一致，
// 不走 CDN。这里按需注入 <script> 并复用 window.Cropper。
declare global {
  interface Window {
    Cropper?: typeof Cropper;
  }
}

let cropperLoader: Promise<typeof Cropper> | undefined;

function loadCropper(): Promise<typeof Cropper> {
  if (window.Cropper) return Promise.resolve(window.Cropper);
  cropperLoader ??= new Promise((resolve, reject) => {
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "/snap/vendor/cropper.css";
    document.head.append(style);
    const script = document.createElement("script");
    script.src = "/snap/vendor/cropper.js";
    script.onload = () =>
      window.Cropper
        ? resolve(window.Cropper)
        : reject(new Error("裁剪组件加载失败"));
    script.onerror = () => reject(new Error("裁剪组件加载失败"));
    document.head.append(script);
  });
  return cropperLoader;
}

interface CropSheetProps {
  image: string;
  onConfirm: (cropped: string) => void;
  onClose: () => void;
}

export function CropSheet({ image, onConfirm, onClose }: CropSheetProps) {
  const element = useRef<HTMLImageElement>(null);
  const instance = useRef<Cropper | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void loadCropper()
      .then((Cropper) => {
        if (cancelled || !element.current) return;
        instance.current = new Cropper(element.current, {
          viewMode: 1,
          autoCropArea: 0.8,
          background: false,
        });
        setReady(true);
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "裁剪组件加载失败"),
      );
    return () => {
      cancelled = true;
      instance.current?.destroy();
      instance.current = null;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-foreground/80">
      <div className="flex items-center justify-between px-4 py-3 text-background">
        <button
          type="button"
          className="flex items-center gap-1 rounded-full px-2 py-1 text-sm hover:bg-background/10"
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" /> 取消
        </button>
        <span className="text-sm">拖动选区后确认</span>
        <button
          type="button"
          id="snap-crop-confirm"
          disabled={!ready || Boolean(error)}
          className="flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-sm text-primary-foreground disabled:opacity-50"
          onClick={() => {
            const canvas = instance.current?.getCroppedCanvas({
              imageSmoothingQuality: "high",
              maxWidth: 2560,
              maxHeight: 2560,
            });
            if (!canvas) return;
            onConfirm(canvas.toDataURL("image/jpeg", 0.92));
          }}
        >
          <Check className="size-4" aria-hidden="true" /> 确认
        </button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        {error ? (
          <p className="flex h-full items-center justify-center px-8 text-center text-sm text-background">
            {error}
          </p>
        ) : (
          <img
            ref={element}
            src={image}
            alt="待裁剪截图"
            className="block max-h-full max-w-full"
          />
        )}
      </div>
    </div>
  );
}
