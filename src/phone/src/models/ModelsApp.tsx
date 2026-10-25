import { useEffect, useRef, useState } from "react";
import type { ProviderInfo, ProvidersInfo } from "../../../shared/contracts.ts";
import { Button } from "../../../ui/components/button.tsx";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

const initials: Record<string, string> = {
  openai: "O",
  anthropic: "A",
  google: "G",
  alibaba: "千",
  doubao: "豆",
  moonshot: "K",
};

function emptyCustom(): ProviderInfo {
  return {
    id: "custom",
    name: "",
    models: [],
    source: "",
    baseUrl: "",
    configured: false,
    custom: true,
    apiType: "chat",
  };
}

function providerNote(provider: ProviderInfo): string {
  return provider.custom
    ? provider.configured
      ? provider.models.length + " 个模型 · 已启用"
      : "待完善"
    : provider.configured
      ? "密钥已存"
      : "添加密钥";
}

interface DialogState {
  mode: "catalog" | "custom";
  provider: ProviderInfo;
}

function offlineMessage(error: unknown, fallback: string): string {
  const offline =
    error instanceof TypeError ||
    (error instanceof Error && error.name === "TimeoutError");
  if (offline) return "未确认保存结果，请检查电脑连接后重新打开设置";
  return error instanceof Error ? error.message : fallback;
}

export function ModelsApp() {
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [verifiedAt, setVerifiedAt] = useState("");
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingAction, setSavingAction] = useState<"save" | "remove" | null>(null);
  const [formError, setFormError] = useState("");
  // 目录服务表单
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  // 自定义服务表单
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customApiType, setCustomApiType] = useState("chat");
  const [customModels, setCustomModels] = useState("");
  const [editingExisting, setEditingExisting] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    fetch("/snap/api/providers", { signal: AbortSignal.timeout(15000) })
      .then(async (response) => {
        if (response.status === 401) {
          location.replace("/snap/pair");
          return;
        }
        const data = (await response.json()) as ProvidersInfo & {
          error?: string;
        };
        if (!response.ok) throw new Error(data.error);
        setProviders(data.providers);
        setVerifiedAt(data.verifiedAt);
        setLoadError("");
      })
      .catch((error: unknown) => {
        const offline =
          error instanceof TypeError ||
          (error instanceof Error && error.name === "TimeoutError");
        setLoadError(
          offline
            ? "无法读取模型，请检查电脑连接后刷新"
            : error instanceof Error
              ? error.message
              : "无法读取模型",
        );
      });
  }, []);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    if (dialog && !element.open) {
      element.showModal();
      element.scrollTop = 0;
    }
    if (!dialog && element.open) element.close();
  }, [dialog]);

  function openCatalog(provider: ProviderInfo): void {
    setDialog({ mode: "catalog", provider });
    setApiKey("");
    setBaseUrl(provider.baseUrl);
    setFormError("");
  }

  function openCustom(provider?: ProviderInfo): void {
    const target = provider ?? emptyCustom();
    setEditingExisting(Boolean(provider));
    setDialog({ mode: "custom", provider: target });
    setCustomName(provider?.name ?? "");
    setCustomBaseUrl(provider?.baseUrl ?? "");
    setCustomApiKey("");
    setCustomApiType(provider?.apiType === "responses" ? "responses" : "chat");
    setCustomModels(provider?.models.join("\n") ?? "");
    setFormError("");
  }

  async function post(id: string, body: unknown): Promise<void> {
    const response = await fetch("/snap/api/providers/" + id, {
      signal: AbortSignal.timeout(30000),
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error);
    location.assign("/");
  }

  async function saveCatalog(remove = false): Promise<void> {
    if (saving || dialog?.mode !== "catalog") return;
    const provider = dialog.provider;
    setFormError("");
    setSaving(true);
    setSavingAction(remove ? "remove" : "save");
    try {
      await post(provider.id, {
        apiKey: remove ? "" : apiKey.trim(),
        baseUrl: baseUrl.trim(),
        remove,
      });
    } catch (error) {
      setFormError(offlineMessage(error, "保存失败"));
    } finally {
      setSaving(false);
      setSavingAction(null);
    }
  }

  async function saveCustom(remove = false): Promise<void> {
    if (saving || dialog?.mode !== "custom") return;
    const models = customModels
      .split(/\r?\n/)
      .map((model) => model.trim())
      .filter(Boolean);
    const unique = [...new Set(models)];
    if (!remove) {
      if (!unique.length) {
        setFormError("请填写至少一个模型名");
        return;
      }
      if (unique.length > 32) {
        setFormError("每个自定义服务最多 32 个模型");
        return;
      }
    }
    const provider = dialog.provider;
    setFormError("");
    setSaving(true);
    setSavingAction(remove ? "remove" : "save");
    try {
      await post(provider.id, {
        name: customName.trim(),
        baseUrl: customBaseUrl.trim(),
        apiKey: remove ? "" : customApiKey.trim(),
        apiType: customApiType,
        models: unique,
        remove,
      });
    } catch (error) {
      setFormError(offlineMessage(error, "保存失败"));
    } finally {
      setSaving(false);
      setSavingAction(null);
    }
  }

  const catalog = dialog?.mode === "catalog" ? dialog.provider : undefined;
  const custom = dialog?.mode === "custom" ? dialog.provider : undefined;

  return (
    <main className="mx-auto w-full max-w-md px-5 py-6">
      <a href="/" className="text-sm text-primary">
        ← 返回对话
      </a>
      <h1 className="mt-4 text-xl font-semibold tracking-tight">模型设置</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">
        添加自己的密钥，或填写自定义服务地址与模型名。
      </p>

      <div
        id="providers"
        className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3"
      >
        {(providers ?? []).map((provider) => (
          <button
            key={provider.id}
            type="button"
            data-id={provider.id}
            aria-label={provider.name + " · " + providerNote(provider)}
            className={
              "provider-button flex flex-col items-start gap-2 rounded-lg border bg-card p-3 text-left shadow-xs transition-colors hover:bg-accent " +
              (provider.configured ? "border-primary/40 " : "border-border ") +
              (provider.custom ? "custom-provider " : "") +
              (provider.configured ? "configured" : "")
            }
            onClick={() =>
              provider.custom ? openCustom(provider) : openCatalog(provider)
            }
          >
            <span className="flex size-8 items-center justify-center rounded-md bg-secondary text-sm font-semibold text-secondary-foreground">
              {initials[provider.id] ||
                Array.from(provider.name)[0] ||
                "自"}
            </span>
            <span className="w-full truncate text-sm font-medium">
              {provider.name}
            </span>
            <small className="text-xs text-muted-foreground">
              {providerNote(provider)}
            </small>
          </button>
        ))}
        {providers !== null && (
          <button
            id="add-custom"
            type="button"
            aria-label="添加自定义服务"
            className="provider-add flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-transparent p-3 text-left transition-colors hover:bg-accent"
            onClick={() => openCustom()}
          >
            <span
              className="flex size-8 items-center justify-center rounded-md bg-muted text-base text-muted-foreground"
              aria-hidden="true"
            >
              ＋
            </span>
            <span className="text-sm font-medium">自定义服务</span>
            <small className="text-xs text-muted-foreground">
              填写端点地址与模型名
            </small>
          </button>
        )}
      </div>

      <p
        id="message"
        role="status"
        aria-live="polite"
        className="mt-4 min-h-5 text-sm text-muted-foreground"
      >
        {loadError}
      </p>

      <details className="mt-4 rounded-lg border border-border bg-card px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">数据与模型说明</summary>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          密钥和聊天记录保存在电脑。发送问题时，所选图片与文字会传给模型服务。
        </p>
        <p id="verified" className="mt-2 text-xs text-muted-foreground">
          {verifiedAt ? "目录更新于 " + verifiedAt : ""}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          自定义服务使用 OpenAI 兼容接口，模型名由你填写。具体可用型号取决于账户权限。
          保存密钥不会自动调用模型。
        </p>
      </details>

      <footer className="mt-8 pb-4 text-center text-xs text-muted-foreground">
        Snap-Solver <span aria-hidden="true">＋</span> Open WebUI
      </footer>

      <dialog
        ref={dialogRef}
        id="provider-dialog"
        aria-label="模型服务设置"
        onCancel={(event) => {
          if (saving) event.preventDefault();
          else setDialog(null);
        }}
        className="m-auto w-[min(94vw,26rem)] rounded-xl border border-border bg-card p-0 text-foreground shadow-lg backdrop:bg-foreground/25"
      >
        <div className="flex items-center justify-end px-4 pt-3">
          <button
            id="close-provider"
            type="button"
            aria-label="关闭模型设置"
            disabled={saving}
            className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent disabled:opacity-50"
            onClick={() => setDialog(null)}
          >
            取消
          </button>
        </div>

        <form
          id="provider-form"
          hidden={!catalog}
          className="flex flex-col gap-3.5 px-5 pb-5 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            void saveCatalog();
          }}
        >
          <h2 id="provider-name" className="text-base font-semibold">
            {catalog?.name}
          </h2>
          <div>
            <label htmlFor="api-key" className="text-sm font-medium">
              API Key
            </label>
            <input
              id="api-key"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder={
                catalog?.configured ? "已保存 · 留空保留" : "粘贴你的 API Key"
              }
              required={!catalog?.configured}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              className={inputClass + " mt-1.5"}
            />
            <p id="key-note" className="mt-1.5 text-xs text-muted-foreground">
              {catalog?.configured ? "填写新密钥可替换已有密钥" : "密钥仅保存在电脑"}
            </p>
          </div>
          <details key={"models-" + (catalog?.id ?? "none")} className="rounded-md border border-border px-3 py-2.5 text-sm">
            <summary className="cursor-pointer font-medium">
              模型与服务地址
            </summary>
            <div id="model-list" className="mt-2.5 flex flex-col gap-1">
              {(catalog?.models ?? []).map((model) => (
                <div key={model} className="text-xs text-muted-foreground">
                  {model}
                </div>
              ))}
            </div>
            <label htmlFor="base-url" className="mt-2.5 block text-sm font-medium">
              API 基础地址
            </label>
            <input
              id="base-url"
              type="url"
              spellCheck={false}
              required
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              className={inputClass + " mt-1.5"}
            />
          </details>
          <p
            id="save-error"
            role="status"
            aria-live="polite"
            className="min-h-4 text-xs text-destructive"
          >
            {dialog?.mode === "catalog" ? formError : ""}
          </p>
          <div className="flex flex-col gap-2">
            <Button id="save" type="submit" disabled={saving}>
              {saving ? (savingAction === "remove" ? "正在移除…" : "正在保存…") : "保存并返回"}
            </Button>
            <Button
              id="remove"
              type="button"
              variant="ghost"
              className="text-destructive"
              hidden={!catalog?.configured}
              disabled={saving}
              onClick={() => {
                if (confirm("移除这家服务的密钥？聊天记录会保留。"))
                  void saveCatalog(true);
              }}
            >
              移除密钥
            </Button>
          </div>
        </form>

        <form
          id="custom-form"
          hidden={!custom}
          className="flex flex-col gap-3.5 px-5 pb-5 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            void saveCustom();
          }}
        >
          <h2 className="text-base font-semibold">自定义模型服务</h2>
          <div>
            <label htmlFor="custom-name" className="text-sm font-medium">
              服务名称
            </label>
            <input
              id="custom-name"
              autoComplete="off"
              maxLength={60}
              placeholder="可选，例如：实验室服务器"
              value={customName}
              onChange={(event) => setCustomName(event.target.value)}
              className={inputClass + " mt-1.5"}
            />
          </div>
          <div>
            <label htmlFor="custom-base-url" className="text-sm font-medium">
              API 基础地址
            </label>
            <input
              id="custom-base-url"
              type="url"
              spellCheck={false}
              required
              placeholder="https://example.com/v1"
              value={customBaseUrl}
              onChange={(event) => setCustomBaseUrl(event.target.value)}
              className={inputClass + " mt-1.5"}
            />
          </div>
          <div>
            <label htmlFor="custom-api-key" className="text-sm font-medium">
              API Key
            </label>
            <input
              id="custom-api-key"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder={custom ? "留空保留当前设置" : "可选，本机服务可留空"}
              value={customApiKey}
              onChange={(event) => setCustomApiKey(event.target.value)}
              className={inputClass + " mt-1.5"}
            />
            <p id="custom-key-note" className="mt-1.5 text-xs text-muted-foreground">
              {custom ? "留空保留当前设置，填写新密钥可替换" : "密钥可选，仅保存在电脑"}
            </p>
          </div>
          <div>
            <label htmlFor="custom-api-type" className="text-sm font-medium">
              接口协议
            </label>
            <select
              id="custom-api-type"
              value={customApiType}
              onChange={(event) => setCustomApiType(event.target.value)}
              className={inputClass + " mt-1.5"}
            >
              <option value="chat">OpenAI 兼容 · Chat Completions</option>
              <option value="responses">OpenAI 兼容 · Responses</option>
            </select>
          </div>
          <div>
            <label htmlFor="custom-models" className="text-sm font-medium">
              模型名
            </label>
            <textarea
              id="custom-models"
              rows={4}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              required
              placeholder="每行一个模型名"
              aria-describedby="custom-models-note"
              value={customModels}
              onChange={(event) => setCustomModels(event.target.value)}
              className="mt-1.5 w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <p id="custom-models-note" className="mt-1.5 text-xs text-muted-foreground">
              模型需支持图片输入，每行一个。
            </p>
          </div>
          <p
            id="custom-error"
            role="status"
            aria-live="polite"
            className="min-h-4 text-xs text-destructive"
          >
            {dialog?.mode === "custom" ? formError : ""}
          </p>
          <div className="flex flex-col gap-2">
            <Button id="custom-save" type="submit" disabled={saving}>
              {saving ? (savingAction === "remove" ? "正在移除…" : "正在保存…") : "保存并返回"}
            </Button>
            <Button
              id="custom-remove"
              type="button"
              variant="ghost"
              className="text-destructive"
              hidden={!editingExisting}
              disabled={saving}
              onClick={() => {
                if (confirm("移除这个自定义服务？聊天记录会保留。"))
                  void saveCustom(true);
              }}
            >
              移除这个服务
            </Button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
