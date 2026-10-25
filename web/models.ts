import { byId } from "../shared/dom.ts";
import type { ProviderInfo, ProvidersInfo } from "../shared/contracts.ts";

const $ = byId;
let providers: ProviderInfo[] = [];
let selected: ProviderInfo | undefined;
let saving = false;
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

function openDialog(): void {
  const dialog = $<HTMLDialogElement>("provider-dialog");
  dialog.showModal();
  dialog.scrollTop = 0;
}

function busy(value: boolean, text: string, custom: boolean): void {
  saving = value;
  for (const id of ["save", "remove", "custom-save", "custom-remove"])
    $<HTMLButtonElement>(id).disabled = value;
  $<HTMLButtonElement>("close-provider").disabled = value;
  if (value) {
    if (custom) $<HTMLButtonElement>("custom-save").textContent = text;
    else $<HTMLButtonElement>("save").textContent = text;
  } else {
    $<HTMLButtonElement>("save").textContent = "保存并返回";
    $<HTMLButtonElement>("custom-save").textContent = "保存并返回";
  }
}

function failure(error: unknown): string {
  const offline =
    error instanceof TypeError ||
    (error instanceof Error && error.name === "TimeoutError");
  if (offline) return "未确认保存结果，请检查电脑连接后重新打开设置";
  return error instanceof Error ? error.message : "保存失败";
}

async function postProvider(id: string, body: unknown): Promise<void> {
  const response = await fetch("/snap/api/providers/" + id, {
    signal: AbortSignal.timeout(30000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Snap-Client": "mobile",
    },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(result.error);
  location.assign("/");
}

function choose(provider: ProviderInfo): void {
  selected = provider;
  $<HTMLElement>("custom-form").hidden = true;
  $<HTMLElement>("provider-form").hidden = false;
  $<HTMLElement>("provider-name").textContent = provider.name;
  $<HTMLElement>("model-list").replaceChildren(
    ...provider.models.map((model) => {
      const line = document.createElement("div");
      line.textContent = model;
      return line;
    }),
  );
  $<HTMLInputElement>("api-key").value = "";
  $<HTMLInputElement>("base-url").value = provider.baseUrl;
  $<HTMLInputElement>("api-key").placeholder = provider.configured
    ? "已保存 · 留空保留"
    : "粘贴你的 API Key";
  $<HTMLInputElement>("api-key").required = !provider.configured;
  $<HTMLElement>("key-note").textContent = provider.configured
    ? "填写新密钥可替换已有密钥"
    : "密钥仅保存在电脑";
  $<HTMLElement>("remove").hidden = !provider.configured;
  $<HTMLElement>("save-error").textContent = "";
  $<HTMLElement>("provider-form").querySelector("details")!.open = false;
  openDialog();
}

function chooseCustom(provider?: ProviderInfo): void {
  selected = provider ?? emptyCustom();
  $<HTMLElement>("provider-form").hidden = true;
  $<HTMLElement>("custom-form").hidden = false;
  $<HTMLInputElement>("custom-name").value = provider?.name ?? "";
  $<HTMLInputElement>("custom-base-url").value = provider?.baseUrl ?? "";
  $<HTMLInputElement>("custom-api-key").value = "";
  $<HTMLInputElement>("custom-api-key").placeholder = provider
    ? "留空保留当前设置"
    : "可选，本机服务可留空";
  $<HTMLElement>("custom-key-note").textContent = provider
    ? "留空保留当前设置，填写新密钥可替换"
    : "密钥可选，仅保存在电脑";
  $<HTMLSelectElement>("custom-api-type").value =
    provider?.apiType === "responses" ? "responses" : "chat";
  $<HTMLTextAreaElement>("custom-models").value =
    provider?.models.join("\n") ?? "";
  $<HTMLElement>("custom-remove").hidden = !provider;
  $<HTMLElement>("custom-error").textContent = "";
  openDialog();
}

async function saveCatalog(remove = false): Promise<void> {
  if (saving || !selected || selected.custom) return;
  const provider = selected;
  busy(true, remove ? "正在移除…" : "正在保存…", false);
  $<HTMLElement>("save-error").textContent = "";
  try {
    await postProvider(provider.id, {
      apiKey: remove ? "" : $<HTMLInputElement>("api-key").value.trim(),
      baseUrl: $<HTMLInputElement>("base-url").value.trim(),
      remove,
    });
  } catch (error) {
    $<HTMLElement>("save-error").textContent = failure(error);
  } finally {
    busy(false, "", false);
  }
}

async function saveCustom(remove = false): Promise<void> {
  if (saving || !selected?.custom) return;
  const models = $<HTMLTextAreaElement>("custom-models").value
    .split(/\r?\n/)
    .map((model) => model.trim())
    .filter(Boolean);
  const unique = [...new Set(models)];
  if (!remove) {
    if (!unique.length) {
      $<HTMLElement>("custom-error").textContent = "请填写至少一个模型名";
      return;
    }
    if (unique.length > 32) {
      $<HTMLElement>("custom-error").textContent =
        "每个自定义服务最多 32 个模型";
      return;
    }
  }
  const provider = selected;
  busy(true, remove ? "正在移除…" : "正在保存…", true);
  $<HTMLElement>("custom-error").textContent = "";
  try {
    await postProvider(provider.id, {
      name: $<HTMLInputElement>("custom-name").value.trim(),
      baseUrl: $<HTMLInputElement>("custom-base-url").value.trim(),
      apiKey: remove
        ? ""
        : $<HTMLInputElement>("custom-api-key").value.trim(),
      apiType: $<HTMLSelectElement>("custom-api-type").value,
      models: unique,
      remove,
    });
  } catch (error) {
    $<HTMLElement>("custom-error").textContent = failure(error);
  } finally {
    busy(false, "", true);
  }
}

function providerButton(provider: ProviderInfo): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "provider-button";
  button.dataset.id = provider.id;
  button.classList.toggle("custom-provider", provider.custom);
  button.classList.toggle("configured", provider.configured);
  const mark = document.createElement("span");
  mark.className = "provider-mark";
  mark.textContent =
    initials[provider.id] || Array.from(provider.name)[0] || "自";
  const title = document.createElement("span");
  title.textContent = provider.name;
  const note = document.createElement("small");
  note.textContent = provider.custom
    ? provider.configured
      ? provider.models.length + " 个模型 · 已启用"
      : "待完善"
    : provider.configured
      ? "密钥已存"
      : "添加密钥";
  button.setAttribute("aria-label", provider.name + " · " + note.textContent);
  button.append(mark, title, note);
  button.onclick = () =>
    provider.custom ? chooseCustom(provider) : choose(provider);
  return button;
}

function addCustomButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.id = "add-custom";
  button.className = "provider-add";
  button.setAttribute("aria-label", "添加自定义服务");
  const mark = document.createElement("span");
  mark.className = "provider-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "＋";
  const title = document.createElement("span");
  title.textContent = "自定义服务";
  const note = document.createElement("small");
  note.textContent = "填写端点地址与模型名";
  button.append(mark, title, note);
  button.onclick = () => chooseCustom();
  return button;
}

$<HTMLFormElement>("provider-form").onsubmit = (event) => {
  event.preventDefault();
  void saveCatalog();
};
$<HTMLFormElement>("custom-form").onsubmit = (event) => {
  event.preventDefault();
  void saveCustom();
};
$<HTMLButtonElement>("close-provider").onclick = () =>
  $<HTMLDialogElement>("provider-dialog").close();
$<HTMLDialogElement>("provider-dialog").addEventListener(
  "cancel",
  (event) => {
    if (saving) event.preventDefault();
  },
);
$<HTMLButtonElement>("remove").onclick = () => {
  if (confirm("移除这家服务的密钥？聊天记录会保留。")) void saveCatalog(true);
};
$<HTMLButtonElement>("custom-remove").onclick = () => {
  if (confirm("移除这个自定义服务？聊天记录会保留。"))
    void saveCustom(true);
};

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
    providers = data.providers;
    $<HTMLElement>("providers").replaceChildren(
      ...providers.map(providerButton),
      addCustomButton(),
    );
    $<HTMLElement>("verified").textContent = "目录更新于 " + data.verifiedAt;
    $<HTMLElement>("message").textContent = "";
  })
  .catch((error: unknown) => {
    const offline =
      error instanceof TypeError ||
      (error instanceof Error && error.name === "TimeoutError");
    $<HTMLElement>("message").textContent = offline
      ? "无法读取模型，请检查电脑连接后刷新"
      : error instanceof Error
        ? error.message
        : "无法读取模型";
  });
