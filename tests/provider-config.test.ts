import assert from "node:assert/strict";
import test from "node:test";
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
} from "../src/main/provider-config.ts";

function provider(prefixId: string, models: string[]): OpenAIProviderConfig {
  return {
    enable: true,
    model_ids: models,
    prefix_id: prefixId,
    tags: [{ name: prefixId }],
    api_type: "chat",
  };
}

function config(): OpenAIConfig {
  return {
    ENABLE_OPENAI_API: true,
    OPENAI_API_BASE_URLS: [
      "https://openai.example/v1",
      "https://first.example/v1",
      "https://second.example/v1",
      "https://anthropic.example/v1",
    ],
    OPENAI_API_KEYS: ["openai-key", "first-key", "second-key", "anthropic-key"],
    OPENAI_API_CONFIGS: {
      "0": provider("openai", ["gpt"]),
      "1": provider("custom-11111111", ["first-model"]),
      "2": provider("custom-22222222", ["second-model"]),
      "3": provider("anthropic", ["claude"]),
    },
  };
}

test("移除中间的自定义连接后重排地址、密钥与索引", () => {
  const next = removeConnection(config(), 1);
  assert.deepEqual(next.OPENAI_API_BASE_URLS, [
    "https://openai.example/v1",
    "https://second.example/v1",
    "https://anthropic.example/v1",
  ]);
  assert.deepEqual(next.OPENAI_API_KEYS, [
    "openai-key",
    "second-key",
    "anthropic-key",
  ]);
  assert.deepEqual(Object.keys(next.OPENAI_API_CONFIGS), ["0", "1", "2"]);
  assert.equal(next.OPENAI_API_CONFIGS["0"].prefix_id, "openai");
  assert.equal(next.OPENAI_API_CONFIGS["1"].prefix_id, "custom-22222222");
  assert.equal(next.OPENAI_API_CONFIGS["2"].prefix_id, "anthropic");
  assert.deepEqual(
    customConnections(next).map((connection) => [
      connection.index,
      connection.prefixId,
      connection.config.model_ids,
    ]),
    [[1, "custom-22222222", ["second-model"]]],
  );
});

test("自定义连接只识别数字索引与固定格式前缀", () => {
  assert.equal(isCustomProviderId("custom-12345678"), true);
  assert.equal(isCustomProviderId("custom-1234"), false);
  assert.equal(isCustomProviderId("openai"), false);
  const legacy: OpenAIConfig = {
    OPENAI_API_BASE_URLS: ["https://legacy.example/v1"],
    OPENAI_API_KEYS: ["legacy-key"],
    OPENAI_API_CONFIGS: {
      "https://legacy.example/v1": provider("custom-33333333", ["legacy"]),
    },
  };
  assert.deepEqual(customConnections(legacy), []);
  const mixed = config();
  mixed.OPENAI_API_CONFIGS["https://legacy.example/v1"] = provider(
    "custom-33333333",
    ["legacy"],
  );
  mixed.OPENAI_API_CONFIGS["custom-44444444"] = provider(
    "custom-44444444",
    ["named"],
  );
  assert.deepEqual(
    customConnections(mixed).map((connection) => connection.prefixId),
    ["custom-11111111", "custom-22222222"],
  );
});

test("配置缺键时补齐空密钥并丢弃多余密钥", () => {
  const next = normalizedConfig({
    OPENAI_API_BASE_URLS: ["https://one.example/v1", "https://two.example/v1"],
    OPENAI_API_KEYS: ["one"],
    OPENAI_API_CONFIGS: {},
  });
  assert.deepEqual(next.OPENAI_API_KEYS, ["one", ""]);
  const trimmed = normalizedConfig({
    OPENAI_API_BASE_URLS: ["https://one.example/v1"],
    OPENAI_API_KEYS: ["one", "two"],
    OPENAI_API_CONFIGS: {},
  });
  assert.deepEqual(trimmed.OPENAI_API_KEYS, ["one"]);
});

test("自定义服务的地址、密钥、名称、模型名与协议校验", () => {
  assert.equal(parseBaseUrl("https://example.com/v1/"), "https://example.com/v1");
  assert.equal(
    parseBaseUrl("http://127.0.0.1:8000/v1"),
    "http://127.0.0.1:8000/v1",
  );
  assert.throws(() => parseBaseUrl("file:///tmp/api"), /HTTP/);
  assert.throws(() => parseBaseUrl("https://user:pass@example.com/v1"), /账号密码/);
  assert.throws(() => parseBaseUrl("https://example.com/v1?x=1"), /账号密码/);
  assert.throws(() => parseBaseUrl(""), /基础地址/);

  assert.equal(parseApiKey(undefined, true), "");
  assert.equal(parseApiKey("  secret  "), "secret");
  assert.throws(() => parseApiKey(1), /API Key/);
  assert.throws(() => parseApiKey("x".repeat(4097)), /API Key/);

  assert.deepEqual(
    parseCustomModels([" first-model ", "first-model", "second-model"]),
    ["first-model", "second-model"],
  );
  assert.throws(() => parseCustomModels("first-model"), /至少一个/);
  assert.throws(() => parseCustomModels([]), /至少一个/);
  assert.throws(() => parseCustomModels(["bad name"]), /空格/);
  assert.throws(() => parseCustomModels(["m".repeat(241)]), /不能超过/);
  assert.throws(
    () => parseCustomModels(Array.from({ length: 33 }, (_, index) => "m" + index)),
    /最多/,
  );

  assert.equal(parseCustomName("  实验  室  ", "fallback"), "实验 室");
  assert.equal(parseCustomName("", "first-model"), "first-model");
  assert.throws(() => parseCustomName(1, "fallback"), /服务名称/);

  assert.equal(parseApiType(undefined, "responses"), "responses");
  assert.equal(parseApiType("chat"), "chat");
  assert.throws(() => parseApiType("ollama"), /协议/);
});
