import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import catalogConfig from "../../../config/providers.json" with { type: "json" };
import type { Catalog, CatalogProvider } from "../contracts.ts";
import type { ProviderInfo, ProvidersInfo } from "../../shared/contracts.ts";
import { readJson, writeJson } from "../pairing.ts";
import {
  isCustomProviderId,
  parseApiKey,
  parseApiType,
  parseBaseUrl,
  parseCustomModels,
  parseCustomName,
} from "../provider-config.ts";

export interface CustomService {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  apiType: string;
  models: string[];
}

export interface CatalogEntry {
  apiKey: string;
  baseUrl: string;
}

export interface ProviderStoreData {
  catalog: Record<string, CatalogEntry>;
  custom: CustomService[];
}

export interface ProviderChanges {
  apiKey?: unknown;
  baseUrl?: unknown;
  remove?: unknown;
  name?: unknown;
  apiType?: unknown;
  models?: unknown;
}

const catalog = catalogConfig as unknown as Catalog;

function emptyData(): ProviderStoreData {
  const entries: Record<string, CatalogEntry> = {};
  for (const provider of catalog.providers)
    entries[provider.id] = { apiKey: "", baseUrl: provider.baseUrl };
  return { catalog: entries, custom: [] };
}

// 密钥与自定义服务保存在 userData 的 providers.json；首次启动从环境变量
// 或旧 .snapsolver/api_keys.json 只读导入，之后以本机保存为准。
export class ProviderStore {
  file: string;
  data: ProviderStoreData;

  constructor(
    directory: string,
    options: { legacyDirectory?: string } = {},
  ) {
    this.file = path.join(directory, "providers.json");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stored = readJson<Partial<ProviderStoreData>>(this.file, {});
    this.data = {
      catalog: { ...emptyData().catalog, ...(stored.catalog || {}) },
      custom: Array.isArray(stored.custom) ? stored.custom : [],
    };
    this.importLegacy(options.legacyDirectory);
    this.persist();
  }

  private importLegacy(legacyDirectory?: string): void {
    const directory = legacyDirectory;
    if (!directory) return;
    const legacy = readJson<Record<string, string>>(
      path.join(directory, "api_keys.json"),
      {},
    );
    const proxy = readJson<{
      enabled?: boolean;
      apis?: Record<string, string>;
    }>(path.join(directory, "proxy_api.json"), {});
    for (const provider of catalog.providers) {
      const key =
        process.env[provider.envKey] || legacy[provider.legacyKey] || "";
      const baseUrl =
        (proxy.enabled && proxy.apis?.[provider.id]) || provider.baseUrl;
      const entry = this.data.catalog[provider.id];
      if (!entry) continue;
      if (!entry.apiKey && key) entry.apiKey = key;
      if (entry.baseUrl === provider.baseUrl && baseUrl !== provider.baseUrl)
        entry.baseUrl = baseUrl;
    }
  }

  private persist(): void {
    writeJson(this.file, this.data);
  }

  info(): ProvidersInfo {
    const providers: ProviderInfo[] = catalog.providers.map(
      (provider: CatalogProvider) => {
        const entry = this.data.catalog[provider.id] || {
          apiKey: "",
          baseUrl: provider.baseUrl,
        };
        return {
          id: provider.id,
          name: provider.name,
          models: provider.models,
          source: provider.source,
          baseUrl: entry.baseUrl || provider.baseUrl,
          configured: Boolean(entry.apiKey),
          custom: false,
          apiType: provider.apiType,
        };
      },
    );
    for (const service of this.data.custom) {
      providers.push({
        id: service.id,
        name: service.name,
        models: service.models,
        source: "",
        baseUrl: service.baseUrl,
        configured: service.models.length > 0,
        custom: true,
        apiType: service.apiType,
      });
    }
    return { verifiedAt: catalog.verifiedAt, providers };
  }

  entry(providerId: string): CatalogEntry | undefined {
    return this.data.catalog[providerId];
  }

  customService(id: string): CustomService | undefined {
    return this.data.custom.find((service) => service.id === id);
  }

  save(id: string, changes: ProviderChanges): { success: true } {
    // 同步校验并写入内存；单用户场景下串行落盘即可。
    this.write(id, changes);
    this.persist();
    return { success: true };
  }

  private write(id: string, changes: ProviderChanges): void {
    const provider = catalog.providers.find((item) => item.id === id);
    const custom = id === "custom" || isCustomProviderId(id);
    if (!provider && !custom) throw new Error("未知的模型服务");
    if (custom) return this.writeCustom(id, changes);
    if (!provider) throw new Error("未知的模型服务");
    const entry = this.data.catalog[id];
    if (!entry) throw new Error("未知的模型服务");
    if (typeof changes.apiKey !== "string" || changes.apiKey.length > 4096)
      throw new Error("API Key 格式不正确");
    entry.baseUrl = parseBaseUrl(changes.baseUrl, provider.baseUrl);
    if (changes.remove === true) entry.apiKey = "";
    else if (changes.apiKey.trim()) entry.apiKey = changes.apiKey.trim();
  }

  private writeCustom(id: string, changes: ProviderChanges): void {
    if (id === "custom") {
      // 新建：按地址与模型去重，避免重复保存同一条连接。
      const models = parseCustomModels(changes.models);
      const baseUrl = parseBaseUrl(changes.baseUrl);
      const existing = this.data.custom.find(
        (service) =>
          service.baseUrl === baseUrl &&
          service.models.length === models.length &&
          service.models.every(
            (model, index) => model === models[index],
          ),
      );
      if (existing) return;
      this.data.custom.push({
        id: this.createCustomId(),
        name: parseCustomName(changes.name, models[0]),
        baseUrl,
        apiKey: parseApiKey(changes.apiKey, true),
        apiType: parseApiType(changes.apiType),
        models,
      });
      return;
    }
    const index = this.data.custom.findIndex((service) => service.id === id);
    if (index === -1) throw new Error("自定义服务不存在，请刷新页面");
    if (changes.remove === true) {
      this.data.custom.splice(index, 1);
      return;
    }
    const service = this.data.custom[index];
    service.name = parseCustomName(
      changes.name,
      service.name || (Array.isArray(changes.models) ? "" : service.name),
    );
    service.baseUrl = parseBaseUrl(changes.baseUrl, service.baseUrl);
    service.apiKey =
      parseApiKey(changes.apiKey, true) || service.apiKey || "";
    service.apiType = parseApiType(changes.apiType, service.apiType);
    service.models = parseCustomModels(changes.models);
  }

  private createCustomId(): string {
    for (;;) {
      const id = "custom-" + crypto.randomBytes(4).toString("hex");
      if (!this.data.custom.some((service) => service.id === id)) return id;
    }
  }
}
