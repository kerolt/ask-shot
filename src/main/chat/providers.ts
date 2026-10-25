import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import catalogConfig from "../../../config/providers.json" with { type: "json" };
import type { Catalog, CatalogProvider } from "../contracts.ts";
import type { ModelSummary } from "../../shared/contracts.ts";
import type { ProviderStore } from "./provider-store.ts";

const catalog = catalogConfig as unknown as Catalog;

export interface ResolvedModel {
  model: LanguageModel;
  label: string;
}

// 模型 ID 约定与旧版一致：providerId.model / custom-xxxxxxxx.model。
export function modelSummaries(store: ProviderStore): ModelSummary[] {
  const models: ModelSummary[] = [];
  for (const provider of catalog.providers) {
    const entry = store.entry(provider.id);
    const configured = Boolean(entry?.apiKey);
    for (const model of provider.models)
      models.push({
        id: provider.id + "." + model,
        name: provider.labels[model] || model,
        providerName: provider.name,
        configured,
      });
  }
  for (const service of store.info().providers) {
    if (!service.custom) continue;
    for (const model of service.models)
      models.push({
        id: service.id + "." + model,
        name: model,
        providerName: service.name,
        configured: true,
      });
  }
  return models;
}

export function resolveModel(
  store: ProviderStore,
  modelId: string,
): ResolvedModel | undefined {
  const providerId = modelId.slice(0, modelId.indexOf("."));
  const modelName = modelId.slice(modelId.indexOf(".") + 1);
  if (!providerId || !modelName) return undefined;

  const provider = catalog.providers.find(
    (item: CatalogProvider) => item.id === providerId,
  );
  if (provider) {
    if (!provider.models.includes(modelName)) return undefined;
    const entry = store.entry(providerId);
    const baseUrl = entry?.baseUrl || provider.baseUrl;
    const apiKey = entry?.apiKey || "";
    const apiType = provider.apiType;
    const openai = createOpenAI({ baseURL: baseUrl, apiKey });
    return {
      model:
        apiType === "responses"
          ? openai.responses(modelName)
          : openai.chat(modelName),
      label: provider.labels[modelName] || modelName,
    };
  }

  const service = store.customService(providerId);
  if (!service || !service.models.includes(modelName)) return undefined;
  if (service.apiType === "responses") {
    const openai = createOpenAI({
      baseURL: service.baseUrl,
      apiKey: service.apiKey,
    });
    return { model: openai.responses(modelName), label: modelName };
  }
  const compatible = createOpenAICompatible({
    name: service.id,
    baseURL: service.baseUrl,
    apiKey: service.apiKey,
  });
  return { model: compatible.chatModel(modelName), label: modelName };
}
