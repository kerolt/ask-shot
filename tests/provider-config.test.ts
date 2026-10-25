import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  parseApiKey,
  parseApiType,
  parseBaseUrl,
  parseCustomModels,
  parseCustomName,
} from "../src/main/provider-config.ts";
import { ProviderStore } from "../src/main/chat/provider-store.ts";

test("自定义服务的地址、密钥、名称、模型名与协议校验", () => {
  assert.equal(parseBaseUrl("https://example.com/v1/"), "https://example.com/v1");
  assert.equal(
    parseBaseUrl("http://127.0.0.1:8000/v1"),
    "http://127.0.0.1:8000/v1",
  );
  assert.throws(() => parseBaseUrl("file:///tmp/api"), /HTTP/);
  assert.throws(() => parseBaseUrl("https://user:secret@example.com/v1"), /账号密码/);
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

test("目录服务保存密钥与地址，移除后回到未配置状态", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ProviderStore(directory);
  assert.equal(
    store.info().providers.find((p) => p.id === "alibaba")?.configured,
    false,
  );
  store.save("alibaba", {
    apiKey: " sk-test ",
    baseUrl: "https://dashproxy.example/compatible-mode/v1",
  });
  const alibaba = store.info().providers.find((p) => p.id === "alibaba")!;
  assert.equal(alibaba.configured, true);
  assert.equal(alibaba.baseUrl, "https://dashproxy.example/compatible-mode/v1");
  assert.equal(store.entry("alibaba")?.apiKey, "sk-test");
  store.save("alibaba", {
    apiKey: "",
    baseUrl: "https://dashproxy.example/compatible-mode/v1",
    remove: true,
  });
  assert.equal(
    store.info().providers.find((p) => p.id === "alibaba")?.configured,
    false,
  );
  assert.equal(store.entry("alibaba")?.apiKey, "");
});

test("自定义服务创建、去重、编辑与移除，配置在重启后恢复", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ProviderStore(directory);
  store.save("custom", {
    name: "实验室",
    baseUrl: "http://127.0.0.1:9000/v1",
    apiKey: "local-key",
    apiType: "chat",
    models: ["first-model", "second-model"],
  });
  // 相同地址与模型名不会重复创建
  store.save("custom", {
    baseUrl: "http://127.0.0.1:9000/v1",
    models: ["first-model", "second-model"],
  });
  assert.equal(store.info().providers.filter((p) => p.custom).length, 1);
  const custom = store.info().providers.find((p) => p.custom)!;
  assert.equal(custom.name, "实验室");
  assert.deepEqual(custom.models, ["first-model", "second-model"]);

  const reopened = new ProviderStore(directory);
  const again = reopened.info().providers.find((p) => p.custom)!;
  assert.equal(again.id, custom.id);
  assert.equal(again.baseUrl, "http://127.0.0.1:9000/v1");

  reopened.save(custom.id, {
    name: "实验室 2",
    baseUrl: "http://127.0.0.1:9000/v1",
    apiKey: "",
    apiType: "responses",
    models: ["first-model", "third-model"],
  });
  const edited = reopened.info().providers.find((p) => p.custom)!;
  assert.equal(edited.name, "实验室 2");
  assert.equal(edited.apiType, "responses");
  assert.deepEqual(edited.models, ["first-model", "third-model"]);

  reopened.save(custom.id, { remove: true });
  assert.equal(reopened.info().providers.some((p) => p.custom), false);
});

test("旧版密钥与中转地址只读导入一次，本机保存优先", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-legacy-"));
  const legacy = path.join(directory, "legacy");
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(
    path.join(legacy, "api_keys.json"),
    JSON.stringify({ OpenaiApiKey: "legacy-openai-key" }),
  );
  fs.writeFileSync(
    path.join(legacy, "proxy_api.json"),
    JSON.stringify({
      enabled: true,
      apis: { openai: "https://proxy.example/v1" },
    }),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ProviderStore(path.join(directory, "data"), {
    legacyDirectory: legacy,
  });
  assert.equal(store.entry("openai")?.apiKey, "legacy-openai-key");
  assert.equal(store.entry("openai")?.baseUrl, "https://proxy.example/v1");
  // 再次构造（模拟重启）时不会再覆盖已保存配置
  store.save("openai", {
    apiKey: "new-key",
    baseUrl: "https://api.openai.com/v1",
  });
  const reopened = new ProviderStore(path.join(directory, "data"), {
    legacyDirectory: legacy,
  });
  assert.equal(reopened.entry("openai")?.apiKey, "new-key");
});
