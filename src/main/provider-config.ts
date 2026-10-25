const CUSTOM_ID = /^custom-[0-9a-f]{8}$/;
const CUSTOM_LIMIT = 32;
const CUSTOM_MODEL_MAX = 240;
const CUSTOM_NAME_MAX = 60;

export interface OpenAIProviderConfig {
  enable: boolean;
  model_ids: string[];
  prefix_id: string;
  tags: Array<{ name: string }>;
  api_type: string;
}

export interface OpenAIConfig {
  ENABLE_OPENAI_API?: boolean;
  OPENAI_API_BASE_URLS: string[];
  OPENAI_API_KEYS: string[];
  OPENAI_API_CONFIGS: Record<string, OpenAIProviderConfig>;
}

export interface CustomConnection {
  index: number;
  prefixId: string;
  config: OpenAIProviderConfig;
}

export function isCustomProviderId(id: string): boolean {
  return CUSTOM_ID.test(id);
}

export function customConnections(config: OpenAIConfig): CustomConnection[] {
  return Object.entries(config.OPENAI_API_CONFIGS)
    .map(([key, value]) => ({
      index: Number(key),
      prefixId: String(value?.prefix_id || ""),
      config: value,
    }))
    .filter(
      (item) =>
        Number.isInteger(item.index) &&
        item.index >= 0 &&
        isCustomProviderId(item.prefixId),
    )
    .sort((left, right) => left.index - right.index);
}

export function normalizedConfig(config: OpenAIConfig): OpenAIConfig {
  const urls = [...(config.OPENAI_API_BASE_URLS || [])];
  const keys = [...(config.OPENAI_API_KEYS || [])];
  while (keys.length < urls.length) keys.push("");
  return {
    ...config,
    OPENAI_API_BASE_URLS: urls,
    OPENAI_API_KEYS: keys.slice(0, urls.length),
    OPENAI_API_CONFIGS: { ...(config.OPENAI_API_CONFIGS || {}) },
  };
}

export function removeConnection(
  config: OpenAIConfig,
  index: number,
): OpenAIConfig {
  const removedUrl = config.OPENAI_API_BASE_URLS[index];
  const connections: Record<string, OpenAIProviderConfig> = {};
  for (const [key, value] of Object.entries(config.OPENAI_API_CONFIGS)) {
    if (/^\d+$/.test(key)) {
      const current = Number(key);
      if (current === index) continue;
      connections[String(current > index ? current - 1 : current)] = value;
    } else if (key !== removedUrl) {
      connections[key] = value;
    }
  }
  return {
    ...config,
    OPENAI_API_BASE_URLS: config.OPENAI_API_BASE_URLS.filter(
      (_, current) => current !== index,
    ),
    OPENAI_API_KEYS: config.OPENAI_API_KEYS.filter(
      (_, current) => current !== index,
    ),
    OPENAI_API_CONFIGS: connections,
  };
}

export function parseBaseUrl(value: unknown, fallback?: string): string {
  const raw = String(value || fallback || "").trim();
  if (!raw) throw new Error("请填写 API 基础地址");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("服务地址格式不正确");
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("请填写不含账号密码的 HTTP(S) 服务地址");
  }
  return url.href.replace(/\/$/, "");
}

export function parseApiKey(value: unknown, optional = false): string {
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || value.length > 4096)
    throw new Error("API Key 格式不正确");
  return value.trim();
}

export function parseCustomModels(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("请填写至少一个模型名");
  const models: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new Error("模型名格式不正确");
    const model = item.trim();
    if (!model) continue;
    if (/\s/.test(model)) throw new Error("模型名不能包含空格：" + model);
    if (model.length > CUSTOM_MODEL_MAX)
      throw new Error("模型名不能超过 " + CUSTOM_MODEL_MAX + " 个字符");
    if (!models.includes(model)) models.push(model);
  }
  if (!models.length) throw new Error("请填写至少一个模型名");
  if (models.length > CUSTOM_LIMIT)
    throw new Error("每个自定义服务最多 " + CUSTOM_LIMIT + " 个模型");
  return models;
}

export function parseCustomName(value: unknown, fallback: string): string {
  if (value !== undefined && typeof value !== "string")
    throw new Error("服务名称格式不正确");
  const name =
    (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "") ||
    fallback;
  if (!name) throw new Error("请填写服务名称");
  if (name.length > CUSTOM_NAME_MAX)
    throw new Error("服务名称不能超过 " + CUSTOM_NAME_MAX + " 个字符");
  return name;
}

export function parseApiType(value: unknown, fallback = "chat"): string {
  if (value === undefined)
    return fallback === "responses" ? "responses" : "chat";
  if (value !== "chat" && value !== "responses")
    throw new Error("接口协议不正确");
  return value;
}
