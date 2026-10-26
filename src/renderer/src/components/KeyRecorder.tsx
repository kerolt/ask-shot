import { useCallback, useEffect, useState } from "react";
import { acceleratorFromKeyEvent, formatAccelerator } from "../../../shared/accelerator.ts";

interface KeyRecorderProps {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

// 录制实体按键：点击后按下组合键，自动转换为 Electron accelerator。
export function KeyRecorder({ value, disabled, onChange }: KeyRecorderProps) {
  const [recording, setRecording] = useState(false);

  const handleKey = useCallback(
    (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setRecording(false);
        return;
      }
      const accelerator = acceleratorFromKeyEvent(event);
      // 录制期间吃掉按键，避免触发输入框或系统快捷键。
      event.preventDefault();
      event.stopPropagation();
      if (!accelerator) return;
      onChange(accelerator);
      setRecording(false);
    },
    [onChange],
  );

  useEffect(() => {
    if (!recording) return;
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [recording, handleKey]);

  return (
    <button
      id="hotkey-recorder"
      type="button"
      disabled={disabled}
      onClick={() => setRecording((current) => !current)}
      className={
        "flex h-9 w-full items-center justify-center rounded-md border px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 " +
        (recording
          ? "border-primary bg-primary/5 text-foreground"
          : "border-input bg-card hover:bg-accent/40")
      }
    >
      {recording ? (
        <span className="text-xs text-muted-foreground">请按下组合键…</span>
      ) : value ? (
        <kbd className="font-mono text-xs">{formatAccelerator(value)}</kbd>
      ) : (
        <span className="text-xs text-muted-foreground">按下组合键</span>
      )}
    </button>
  );
}
