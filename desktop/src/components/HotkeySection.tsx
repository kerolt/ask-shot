import { Keyboard, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { formatAccelerator } from "../accelerator.ts";
import type { HotkeyBinding, PromptInfo } from "../contracts.ts";
import { Button } from "../ui/components/button.tsx";
import { KeyRecorder } from "./KeyRecorder.tsx";

interface HotkeySectionProps {
  onNotice: (text: string, error?: boolean) => void;
  /** 提示词增删改后递增，用于重新拉取可绑定的提示词。 */
  promptVersion?: number;
}

export function HotkeySection({ onNotice, promptVersion }: HotkeySectionProps) {
  const [bindings, setBindings] = useState<HotkeyBinding[]>([]);
  const [prompts, setPrompts] = useState<PromptInfo[]>([]);
  const [hotkey, setHotkey] = useState("");
  const [promptId, setPromptId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void window.snap
      .hotkeys()
      .then((data) => {
        setBindings(data.bindings);
        setPrompts(data.prompts);
        if (!promptId && data.prompts[0]) setPromptId(data.prompts[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptVersion]);

  async function apply(
    action: () => Promise<{ bindings: HotkeyBinding[] }>,
  ): Promise<void> {
    setSaving(true);
    try {
      const data = await action();
      setBindings(data.bindings);
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
              .replace(/^Error invoking remote method .*?: /, "")
              .replace(/^Error: /, "")
          : "保存失败",
        true,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card">
      <details className="group">
        <summary className="cursor-pointer select-none list-none px-5 py-3.5 text-sm font-medium marker:hidden after:float-right after:text-muted-foreground after:content-['▸'] group-open:after:content-['▾']">
          <span className="inline-flex items-center gap-2">
            <Keyboard className="size-4 text-muted-foreground" aria-hidden="true" />
            快捷键截图
          </span>
        </summary>
        <div className="border-t border-border px-5 py-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            在任何界面按下快捷键：电脑截屏，并按所选提示词自动发送到默认模型，
            手机上会出现新对话。默认模型取手机端最近使用的模型。
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {bindings.map((binding) => (
              <div
                key={binding.id}
                className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2"
              >
                <kbd className="rounded bg-muted px-2 py-0.5 font-mono text-xs">
                  {formatAccelerator(binding.hotkey)}
                </kbd>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {prompts.find((prompt) => prompt.id === binding.promptId)
                    ?.name || binding.promptId}
                </span>
                {binding.error && (
                  <span className="text-xs text-destructive">
                    {binding.error}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={"删除快捷键 " + binding.hotkey}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                  disabled={saving}
                  onClick={() =>
                    void apply(() => window.snap.removeHotkey(binding.id))
                  }
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            ))}
            {bindings.length === 0 && (
              <p className="py-1 text-sm text-muted-foreground">
                还没有快捷键
              </p>
            )}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="w-32 shrink-0">
              <KeyRecorder
                value={hotkey}
                disabled={saving}
                onChange={setHotkey}
              />
            </div>
            <select
              aria-label="提示词"
              value={promptId}
              onChange={(event) => setPromptId(event.target.value)}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {prompts.map((prompt) => (
                <option key={prompt.id} value={prompt.id}>
                  {prompt.custom ? prompt.name : prompt.name + "（内置）"}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              className="shrink-0"
              disabled={saving || !hotkey.trim()}
              onClick={() => {
                void apply(async () => {
                  const data = await window.snap.saveHotkey(
                    undefined,
                    hotkey.trim(),
                    promptId,
                  );
                  setHotkey("");
                  onNotice("快捷键已保存。");
                  return data;
                });
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              添加
            </Button>
          </div>
        </div>
      </details>
    </section>
  );
}
