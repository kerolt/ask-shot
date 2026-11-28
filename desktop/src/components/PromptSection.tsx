import { ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PromptDetail } from "../contracts.ts";
import { Button } from "../ui/components/button.tsx";

interface PromptSectionProps {
  version: number;
  onChanged: () => void;
  onNotice: (text: string, error?: boolean) => void;
}

interface EditorState {
  id?: string;
  name: string;
  description: string;
  content: string;
}

function friendlyError(error: unknown, fallback: string): string {
  return error instanceof Error
    ? error.message
        .replace(/^Error invoking remote method .*?: /, "")
        .replace(/^Error: /, "")
    : fallback;
}

// 提示词管理：内置种子只读，自定义提示词可增删改，手机端选择器同步可见。
export function PromptSection({ version, onChanged, onNotice }: PromptSectionProps) {
  const [prompts, setPrompts] = useState<PromptDetail[]>([]);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    void window.snap
      .prompts()
      .then(setPrompts)
      .catch(() => undefined);
  }, [version]);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    if (editor && !element.open) element.showModal();
    if (!editor && element.open) element.close();
  }, [editor]);

  async function save(): Promise<void> {
    if (!editor || saving) return;
    setSaving(true);
    setFormError("");
    try {
      const next = await window.snap.savePrompt(editor.id, {
        name: editor.name,
        description: editor.description,
        content: editor.content,
      });
      setPrompts(next);
      setEditor(null);
      onChanged();
      onNotice("提示词已保存。");
    } catch (error) {
      setFormError(friendlyError(error, "保存失败"));
    } finally {
      setSaving(false);
    }
  }

  async function remove(prompt: PromptDetail): Promise<void> {
    if (!confirm("删除提示词「" + prompt.name + "」？"))
      return;
    try {
      setPrompts(await window.snap.deletePrompt(prompt.id));
      onChanged();
      onNotice("提示词已删除。");
    } catch (error) {
      onNotice(friendlyError(error, "删除失败"), true);
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card">
      <details className="group">
        <summary className="cursor-pointer select-none list-none px-5 py-3.5 text-sm font-medium marker:hidden after:float-right after:text-muted-foreground after:content-['▸'] group-open:after:content-['▾']">
          <span className="inline-flex items-center gap-2">
            <ListChecks
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            提示词
            <span className="text-xs font-normal text-muted-foreground">
              {prompts.length} 个
            </span>
          </span>
        </summary>
        <div className="border-t border-border px-5 py-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            内置提示词只读；自定义提示词会出现在手机端提示词选择器和快捷键绑定里。
            内容作为系统提示词随每次提问发送。
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {prompts.map((prompt) => (
              <div
                key={prompt.id}
                className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2"
                data-prompt-id={prompt.id}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm">{prompt.name}</span>
                    {prompt.custom ? (
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
                        自定义
                      </span>
                    ) : (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        内置
                      </span>
                    )}
                  </div>
                  {prompt.description && (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {prompt.description}
                    </p>
                  )}
                </div>
                {prompt.custom && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={"编辑提示词 " + prompt.name}
                      className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                      onClick={() =>
                        setEditor({
                          id: prompt.id,
                          name: prompt.name,
                          description: prompt.description,
                          content: prompt.content,
                        })
                      }
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={"删除提示词 " + prompt.name}
                      className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                      onClick={() => void remove(prompt)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              id="add-prompt"
              size="sm"
              onClick={() =>
                setEditor({ name: "", description: "", content: "" })
              }
            >
              <Plus className="size-3.5" aria-hidden="true" />
              新增提示词
            </Button>
          </div>
        </div>
      </details>

      <dialog
        ref={dialogRef}
        id="prompt-dialog"
        aria-label="编辑提示词"
        onCancel={(event) => {
          if (saving) event.preventDefault();
          else setEditor(null);
        }}
        className="m-auto w-[min(92vw,30rem)] rounded-xl border border-border bg-card p-0 text-foreground shadow-lg backdrop:bg-foreground/25"
      >
        <form
          className="flex flex-col gap-3 px-5 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2 className="text-base font-semibold">
            {editor?.id ? "编辑提示词" : "新增提示词"}
          </h2>
          <div>
            <label htmlFor="prompt-name" className="text-sm font-medium">
              名称
            </label>
            <input
              id="prompt-name"
              maxLength={60}
              required
              placeholder="例如：面试算法题"
              value={editor?.name ?? ""}
              onChange={(event) =>
                setEditor((current) =>
                  current ? { ...current, name: event.target.value } : current,
                )
              }
              className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <div>
            <label htmlFor="prompt-description" className="text-sm font-medium">
              说明（可选）
            </label>
            <input
              id="prompt-description"
              maxLength={200}
              placeholder="给手机端看的一行说明"
              value={editor?.description ?? ""}
              onChange={(event) =>
                setEditor((current) =>
                  current
                    ? { ...current, description: event.target.value }
                    : current,
                )
              }
              className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <div>
            <label htmlFor="prompt-content" className="text-sm font-medium">
              提示词内容
            </label>
            <textarea
              id="prompt-content"
              rows={7}
              required
              spellCheck={false}
              placeholder="作为系统提示词随每次提问发送给模型"
              value={editor?.content ?? ""}
              onChange={(event) =>
                setEditor((current) =>
                  current ? { ...current, content: event.target.value } : current,
                )
              }
              className="mt-1.5 w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <p
            id="prompt-error"
            role="status"
            aria-live="polite"
            className="min-h-4 text-xs text-destructive"
          >
            {formError}
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => setEditor(null)}
            >
              取消
            </Button>
            <Button id="prompt-save" type="submit" size="sm" disabled={saving}>
              {saving ? "正在保存…" : "保存"}
            </Button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
