import { useCallback, useEffect, useRef, useState } from "react";
import { acceleratorFromKeyEvent, formatAccelerator } from "../../../shared/accelerator.ts";

interface KeyRecorderProps {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

// 录制实体按键：点击后按下组合键，自动转换为 Electron accelerator。
export function KeyRecorder({ value, disabled, onChange }: KeyRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState("");

  const handleKey = useCallback(
    (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setRecording(false);
        setHint("");
        return;
      }
      const accelerator = acceleratorFromKeyEvent(event);
      // 录制期间吃掉按键，避免触发输入框或系统快捷键。
      event.preventDefault();
      event.stopPropagation();
      if (!accelerator) {
        setHint("继续按：组合键需要包含 Ctrl / Alt / Cmd / Shift 之一");
        return;
      }
      onChange(accelerator);
      setRecording(false);
      setHint("");
    },
    [onChange],
  );

  useEffect(() => {
    if (!recording) return;
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [recording, handleKey]);

  return (
    <div>
      <button
        id="hotkey-recorder"
        type="button"
        disabled={disabled}
        onClick={() => {
          setRecording((current) => !current);
          setHint("");
        }}
        className={
          "mt-1 flex h-9 w-full items-center justify-between rounded-md border px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 " +
          (recording
            ? "border-primary bg-primary/5 text-foreground"
            : "border-input bg-card")
        }
      >
        {recording ? (
          <span className="text-xs text-muted-foreground">
            请按下组合键…（Esc 取消）
          </span>
        ) : value ? (
          <kbd className="font-mono text-xs">{formatAccelerator(value)}</kbd>
        ) : (
          <span className="text-xs text-muted-foreground">点击后按下组合键</span>
        )}
        <span className="text-xs text-muted-foreground">
          {recording ? "录制中" : "录制"}
        </span>
      </button>
      {hint && (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
