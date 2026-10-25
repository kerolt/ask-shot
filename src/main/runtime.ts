import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import catalogConfig from "../../config/providers.json" with { type: "json" };
import type {
  Catalog,
  CatalogProvider,
  BootstrapState,
  GatewayRuntime,
  ProviderChanges,
  RequestOptions,
} from "./contracts.ts";
import type { ProviderInfo, ProvidersInfo } from "../shared/contracts.ts";
import { readJson, writeJson } from "./pairing.ts";
import {
  customConnections,
  isCustomProviderId,
  normalizedConfig,
  parseApiKey,
  parseApiType,
  parseBaseUrl,
  parseCustomModels,
  parseCustomName,
  removeConnection,
  type OpenAIConfig,
  type OpenAIProviderConfig,
} from "./provider-config.ts";
import { scope } from "./product-scope.ts";

export const VERSION = "0.12.2";
// 与 src/main/index.ts 相同的两层回溯约定，见该文件注释。
const ROOT = path.resolve(import.meta.dirname, "../..");
const catalog = catalogConfig as unknown as Catalog;

interface AuthResponse {
  token: string;
}

interface ModelProfile {
  id: string;
  name?: string;
  meta?: { tags?: Array<{ name?: string }> };
}

interface PromptEntry {
  command: string;
}

interface PromptSeed {
  name?: unknown;
  content?: unknown;
}

interface RuntimeOptions {
  legacyDirectory?: string;
}

export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("无法获取本地端口");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

export function seedConnections(
  env: NodeJS.ProcessEnv,
  legacyDirectory: string,
): Record<string, string> {
  const keys = readJson<Record<string, string>>(
    path.join(legacyDirectory, "api_keys.json"),
    {},
  );
  const proxy = readJson<{
    enabled?: boolean;
    apis?: Record<string, string>;
  }>(path.join(legacyDirectory, "proxy_api.json"), {});
  const urls: string[] = [],
    apiKeys: string[] = [],
    configs: Record<number, OpenAIProviderConfig> = {};
  catalog.providers.forEach((provider: CatalogProvider, index: number) => {
    const key = env[provider.envKey] || keys[provider.legacyKey] || "";
    const baseUrl =
      (proxy.enabled && proxy.apis?.[provider.id]) || provider.baseUrl;
    urls.push(baseUrl);
    apiKeys.push(key);
    configs[index] = {
      enable: Boolean(key),
      model_ids: provider.models,
      prefix_id: provider.id,
      tags: [{ name: provider.name }],
      api_type: provider.apiType,
    };
  });
  return {
    OPENAI_API_BASE_URLS: urls.join(";"),
    OPENAI_API_KEYS: apiKeys.join(";"),
    OPENAI_API_CONFIGS: JSON.stringify(configs),
  };
}

export class Runtime implements GatewayRuntime {
  directory: string;
  options: RuntimeOptions;
  ready = false;
  error = "";
  url = "";
  port = 0;
  child: ReturnType<typeof spawn> | null = null;
  stopping = false;
  updates: Promise<unknown> = Promise.resolve();
  authToken = "";
  logFile = "";

  constructor(directory: string, options: RuntimeOptions = {}) {
    this.directory = directory;
    this.options = options;
  }

  async start(): Promise<void> {
    this.port = await freePort();
    this.url = "http://127.0.0.1:" + this.port;
    const python =
      process.env.SNAP_PYTHON ||
      path.join(
        ROOT,
        ".runtime",
        process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
      );
    if (!fs.existsSync(python))
      throw new Error("尚未安装聊天运行环境。请先运行 npm run setup。");
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const secretFile = path.join(this.directory, "runtime-secret.json");
    const secret = readJson<{ key: string }>(secretFile, {
      key: crypto.randomBytes(32).toString("hex"),
    });
    writeJson(secretFile, secret);
    const dataDirectory = path.join(this.directory, "open-webui");
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...seedConnections(
        process.env,
        this.options.legacyDirectory || path.join(ROOT, ".snapsolver"),
      ),
      DATA_DIR: dataDirectory,
      WEBUI_SECRET_KEY: secret.key,
      WEBUI_AUTH: "False",
      USE_SLIM_DOCKER: "True",
      OFFLINE_MODE: "True",
      WEBUI_NAME: "Snap-Solver",
      DEFAULT_LOCALE: "zh-CN",
      DEFAULT_PROMPT_SUGGESTIONS: "[]",
      ENABLE_OLLAMA_API: "False",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434",
      ENABLE_DIRECT_CONNECTIONS: "False",
      ENABLE_VERSION_UPDATE_CHECK: "False",
      ENABLE_CODE_EXECUTION: "False",
      ENABLE_CODE_INTERPRETER: "False",
      ENABLE_PLUGINS: "False",
      ENABLE_TOOLS: "False",
      ENABLE_TOOL_SERVERS: "False",
      ENABLE_MEMORIES: "False",
      ENABLE_NOTES: "False",
      ENABLE_CALENDAR: "False",
      ENABLE_AUTOMATIONS: "False",
      ENABLE_CHANNELS: "False",
      ENABLE_COMMUNITY_SHARING: "False",
      ENABLE_TITLE_GENERATION: "False",
      ENABLE_TAGS_GENERATION: "False",
      ENABLE_FOLLOW_UP_GENERATION: "False",
      ENABLE_SEARCH_QUERY_GENERATION: "False",
      ENABLE_AUTOCOMPLETE_GENERATION: "False",
      ENABLE_EVALUATION_ARENA_MODELS: "False",
      RAG_EMBEDDING_ENGINE: "openai",
      AUDIO_STT_ENGINE: "openai",
      DO_NOT_TRACK: "true",
      SCARF_NO_ANALYTICS: "true",
      ANONYMIZED_TELEMETRY: "False",
      CORS_ALLOW_ORIGIN: this.url,
      PYTHONUNBUFFERED: "1",
    };
    // The process log is local-only. It contains framework diagnostics, never
    // an environment dump. Preserve it for startup failures.
    this.logFile = path.join(this.directory, "runtime.log");
    const log = fs.openSync(this.logFile, "a", 0o600);
    if (this.stopping) {
      fs.closeSync(log);
      throw new Error("启动已取消");
    }
    this.child = spawn(
      python,
      [
        path.join(ROOT, "runtime/launch.py"),
        "--port",
        String(this.port),
        "--parent",
        String(process.pid),
      ],
      {
        cwd: this.directory,
        env,
        stdio: ["pipe", log, log],
        windowsHide: true,
      },
    );
    fs.closeSync(log);
    this.child.on("error", (error) => {
      this.error = error.message;
    });
    this.child.on("exit", (code) => {
      this.ready = false;
      if (!this.stopping)
        this.error =
          "聊天服务已退出（" + code + "），请重启 App。日志：" + this.logFile;
    });
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      if (this.stopping || this.error)
        throw new Error(this.error || "启动已取消");
      try {
        const response = await fetch(this.url + "/health", {
          signal: AbortSignal.timeout(1200),
        });
        if (response.ok) {
          // Single-user mode creates the local account, and returns its token.
          const auth = await this.request<AuthResponse>(
            "/api/v1/auths/signin",
            {
              method: "POST",
              body: { email: "admin@localhost", password: "" },
            },
            false,
          );
          this.authToken = auth.token;
          // Environment defaults do not override persisted Open WebUI settings.
          // Apply only product-owned switches; preserve keys, models and chats.
          await this.applyProductScope();
          // Seed the upstream interface once, without replacing later choices.
          const preferences = await this.request<{ ui?: unknown }>(
            "/api/v1/users/user/settings",
          );
          if (!preferences?.ui) {
            await this.request("/api/v1/users/user/settings/update", {
              method: "POST",
              body: {
                ui: {
                  showChangelog: false,
                  showUpdateToast: false,
                  language: "zh-CN",
                },
              },
            });
          }
          await this.initializeWorkspace();
          this.ready = true;
          return;
        }
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith("Open WebUI:")
        ) {
          this.error = error.message;
        }
      }
      await delay(500);
    }
    throw new Error("聊天服务启动超时。查看本地日志：" + this.logFile);
  }

  async request<T>(
    route: string,
    options: RequestOptions = {},
    authenticated = true,
  ): Promise<T> {
    const response = await fetch(this.url + route, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(authenticated ? { Authorization: "Bearer " + this.authToken } : {}),
      },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(
        "Open WebUI: 本地服务返回 " + response.status + "（" + route + "）",
      );
    return (await response.json()) as T;
  }

  async applyProductScope(): Promise<void> {
    await this.request("/api/v1/configs/import", {
      method: "POST",
      body: {
        config: { ...scope.runtime, "rag.file.max_count": scope.maxImages },
      },
    });
  }

  async providers(): Promise<ProvidersInfo> {
    const config = normalizedConfig(
      await this.request<OpenAIConfig>("/openai/config"),
    );
    const providers: ProviderInfo[] = catalog.providers.map(
      (provider: CatalogProvider) => {
        const index = Object.entries(config.OPENAI_API_CONFIGS).find(
          ([, value]) => value.prefix_id === provider.id,
        )?.[0];
        return {
          id: provider.id,
          name: provider.name,
          models: provider.models,
          source: provider.source,
          baseUrl:
            index === undefined
              ? provider.baseUrl
              : config.OPENAI_API_BASE_URLS[Number(index)] || provider.baseUrl,
          configured:
            index !== undefined &&
            Boolean(config.OPENAI_API_KEYS[Number(index)]) &&
            config.OPENAI_API_CONFIGS[index]?.enable !== false,
          custom: false,
          apiType: provider.apiType,
        };
      },
    );
    for (const connection of customConnections(config)) {
      const models = Array.isArray(connection.config.model_ids)
        ? connection.config.model_ids
        : [];
      providers.push({
        id: connection.prefixId,
        name: connection.config.tags?.[0]?.name || connection.prefixId,
        models,
        source: "",
        baseUrl: config.OPENAI_API_BASE_URLS[connection.index] || "",
        configured: connection.config.enable !== false && models.length > 0,
        custom: true,
        apiType:
          connection.config.api_type === "responses" ? "responses" : "chat",
      });
    }
    return { verifiedAt: catalog.verifiedAt, providers };
  }

  async initializeWorkspace(): Promise<void> {
    const file = path.join(this.directory, "bootstrap.json");
    const seeded = readJson<BootstrapState>(file, {
      models: [],
      prompts: false,
    });
    const profiles = await this.request<ModelProfile[]>(
      "/api/v1/models/all",
    );
    const existing = new Set(profiles.map((model) => model.id));
    for (const provider of catalog.providers) {
      for (const model of provider.models) {
        const id = provider.id + "." + model;
        if (seeded.models.includes(id)) continue;
        if (!existing.has(id)) {
          await this.request("/api/v1/models/create", {
            method: "POST",
            body: {
              id,
              name: provider.labels[model],
              base_model_id: null,
              meta: {
                capabilities: { vision: true },
                tags: [{ name: provider.name }],
              },
              params: {},
            },
          });
        }
        seeded.models.push(id);
      }
    }
    const config = normalizedConfig(
      await this.request<OpenAIConfig>("/openai/config"),
    );
    for (const connection of customConnections(config)) {
      const models = Array.isArray(connection.config.model_ids)
        ? connection.config.model_ids.filter(
            (model): model is string => typeof model === "string",
          )
        : [];
      if (!models.length) continue;
      await this.syncCustomModels(
        connection.prefixId,
        connection.config.tags?.[0]?.name || connection.prefixId,
        models,
      );
    }
    if (!seeded.prompts) {
      const directory =
        this.options.legacyDirectory || path.join(ROOT, ".snapsolver");
      const prompts = readJson<Record<string, PromptSeed>>(
        path.join(directory, "prompts.json"),
        readJson<Record<string, PromptSeed>>(
          path.join(ROOT, "config/prompts.json"),
          {},
        ),
      );
      const existingPrompts = new Set(
        (
          await this.request<PromptEntry[]>("/api/v1/prompts/")
        ).map((prompt) => prompt.command),
      );
      for (const [id, prompt] of Object.entries(prompts)) {
        if (typeof prompt?.content !== "string") continue;
        const command = "/snap-" + id.replace(/[^a-zA-Z0-9_-]/g, "-");
        if (existingPrompts.has(command)) continue;
        await this.request("/api/v1/prompts/create", {
          method: "POST",
          body: {
            command,
            name: String(prompt.name || id),
            content: prompt.content,
            tags: ["Snap-Solver"],
          },
        });
        existingPrompts.add(command);
      }
      seeded.prompts = true;
    }
    writeJson(file, seeded);
  }

  saveProvider(
    id: string,
    data: ProviderChanges,
  ): Promise<{ success: true }> {
    const result = this.updates.then(() => this.writeProvider(id, data));
    this.updates = result.catch(() => {});
    return result;
  }

  async writeProvider(
    id: string,
    data: ProviderChanges,
  ): Promise<{ success: true }> {
    const provider = catalog.providers.find((item) => item.id === id);
    const custom = id === "custom" || isCustomProviderId(id);
    if (!provider && !custom) throw new Error("未知的模型服务");
    const stored = await this.request<OpenAIConfig>("/openai/config");
    if (custom) return this.writeCustomProvider(id, data, stored);
    if (!provider) throw new Error("未知的模型服务");
    if (typeof data.apiKey !== "string" || data.apiKey.length > 4096)
      throw new Error("API Key 格式不正确");
    const url = parseBaseUrl(data.baseUrl, provider.baseUrl);
    const config = normalizedConfig(stored);
    let index = Object.entries(config.OPENAI_API_CONFIGS).find(
      ([, value]) => value.prefix_id === id,
    )?.[0];
    if (index === undefined)
      index = String(config.OPENAI_API_BASE_URLS.length);
    config.OPENAI_API_BASE_URLS[Number(index)] = url;
    if (data.remove === true) config.OPENAI_API_KEYS[Number(index)] = "";
    else if (data.apiKey.trim())
      config.OPENAI_API_KEYS[Number(index)] = data.apiKey.trim();
    config.OPENAI_API_CONFIGS[index] = {
      ...config.OPENAI_API_CONFIGS[index],
      enable: Boolean(config.OPENAI_API_KEYS[Number(index)]),
      prefix_id: id,
      model_ids: provider.models,
      tags: [{ name: provider.name }],
      api_type: provider.apiType,
    };
    config.ENABLE_OPENAI_API = true;
    await this.request("/openai/config/update", {
      method: "POST",
      body: config,
    });
    return { success: true };
  }

  async writeCustomProvider(
    id: string,
    data: ProviderChanges,
    stored: OpenAIConfig,
  ): Promise<{ success: true }> {
    const config = normalizedConfig(stored);
    const connections = customConnections(config);
    let current =
      id === "custom"
        ? undefined
        : connections.find((connection) => connection.prefixId === id);
    if (data.remove === true) {
      if (!current) return { success: true };
      await this.syncCustomModels(current.prefixId, "", []);
      const next = removeConnection(config, current.index);
      next.ENABLE_OPENAI_API = true;
      await this.request("/openai/config/update", {
        method: "POST",
        body: next,
      });
      return { success: true };
    }
    if (id !== "custom" && !current)
      throw new Error("自定义服务不存在，请刷新页面");
    const models = parseCustomModels(data.models);
    const baseUrl = parseBaseUrl(
      data.baseUrl,
      current ? config.OPENAI_API_BASE_URLS[current.index] : undefined,
    );
    if (!current) {
      current = connections.find((connection) => {
        const existingModels = Array.isArray(connection.config.model_ids)
          ? connection.config.model_ids
          : [];
        return (
          (config.OPENAI_API_BASE_URLS[connection.index] || "") === baseUrl &&
          existingModels.length === models.length &&
          existingModels.every((model, index) => model === models[index])
        );
      });
    }
    const name = parseCustomName(
      data.name,
      current?.config.tags?.[0]?.name || models[0],
    );
    const apiType = parseApiType(data.apiType, current?.config.api_type);
    const apiKey = parseApiKey(data.apiKey, true);
    const index = current?.index ?? config.OPENAI_API_BASE_URLS.length;
    const prefixId = current?.prefixId ?? this.createCustomId(config);
    config.OPENAI_API_BASE_URLS[index] = baseUrl;
    config.OPENAI_API_KEYS[index] =
      apiKey || config.OPENAI_API_KEYS[index] || "";
    config.OPENAI_API_CONFIGS[index] = {
      ...(current?.config ?? {}),
      enable: true,
      prefix_id: prefixId,
      model_ids: models,
      tags: [{ name }],
      api_type: apiType,
    };
    config.ENABLE_OPENAI_API = true;
    await this.request("/openai/config/update", {
      method: "POST",
      body: config,
    });
    await this.syncCustomModels(prefixId, name, models);
    return { success: true };
  }

  createCustomId(config: OpenAIConfig): string {
    const used = new Set(
      customConnections(config).map((connection) => connection.prefixId),
    );
    for (;;) {
      const id = "custom-" + crypto.randomBytes(4).toString("hex");
      if (!used.has(id)) return id;
    }
  }

  async syncCustomModels(
    prefixId: string,
    providerName: string,
    models: string[],
  ): Promise<void> {
    const profiles = await this.request<ModelProfile[]>(
      "/api/v1/models/all",
    );
    const existing = new Map(profiles.map((profile) => [profile.id, profile]));
    const keep = new Set<string>();
    for (const model of models) {
      const id = prefixId + "." + model;
      keep.add(id);
      const profile = existing.get(id);
      if (!profile) {
        await this.request("/api/v1/models/create", {
          method: "POST",
          body: {
            id,
            name: model,
            base_model_id: null,
            meta: {
              capabilities: { vision: true },
              tags: [{ name: providerName }],
            },
            params: {},
          },
        });
        continue;
      }
      const tagged =
        Array.isArray(profile.meta?.tags) &&
        profile.meta.tags.some((tag) => tag?.name === providerName);
      if (profile.name === model && tagged) continue;
      await this.request("/api/v1/models/model/update", {
        method: "POST",
        body: {
          id,
          name: model,
          base_model_id: null,
          meta: {
            capabilities: { vision: true },
            tags: [{ name: providerName }],
          },
          params: {},
          is_active: true,
        },
      });
    }
    for (const profile of profiles) {
      if (profile.id.startsWith(prefixId + ".") && !keep.has(profile.id)) {
        await this.request("/api/v1/models/model/delete", {
          method: "POST",
          body: { id: profile.id },
        });
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.ready = false;
    if (!this.child || this.child.exitCode !== null) return;
    const child = this.child;
    const exited = new Promise<void>((resolve) =>
      child.once("exit", () => resolve()),
    );
    child.kill("SIGTERM");
    await Promise.race([exited, delay(4000)]);
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await Promise.race([exited, delay(1500)]);
    }
  }
}
