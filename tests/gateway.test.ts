import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { GatewayChat, GatewayNative } from "../src/main/contracts.ts";
import { Gateway } from "../src/main/gateway.ts";
import { COOKIE } from "../src/main/pairing.ts";

function chatStub(): GatewayChat {
  return {
    ready: true,
    error: "",
    models: () => [],
    promptList: () => [],
    list: () => [],
    create: () => {
      throw new Error("测试不应创建对话");
    },
    remove: () => {
      throw new Error("测试不应删除对话");
    },
    rename: () => {},
    history: () => [],
    defaultModel: () => "",
    setDefaultModel: () => {},
    setCurrentConversation: () => {},
    stopStream: () => {},
    stream: async () => {
      throw new Error("测试不应发起对话");
    },
    providersInfo: () => {
      throw new Error("测试不应读取模型服务");
    },
    saveProvider: () => {
      throw new Error("测试不应保存模型服务");
    },
  };
}

test("局域网网关阻止未配对、跨站和撤销设备访问系统能力", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-gateway-"));
  let captures = 0;
  const native: GatewayNative = {
    permission: () => "granted",
    displays: () => [],
    capture: async () => {
      captures++;
      return {
        image: "test",
        width: 1,
        height: 1,
        displayId: "1",
      };
    },
  };
  const chat = chatStub();
  const gateway = new Gateway(directory, native, chat);
  await gateway.start();
  t.after(async () => {
    await gateway.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + gateway.port;
  assert.equal(
    (await fetch(url + "/snap/api/capture", { method: "POST" })).status,
    401,
  );
  assert.equal(
    (
      await fetch(url + "/api/models", {
        headers: { Accept: "application/json" },
      })
    ).status,
    401,
  );
  const code = gateway.pairing.info().token;
  let response = await fetch(url + "/snap/api/pair", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Snap-Client": "mobile",
      Origin: "https://elsewhere.test",
    },
    body: JSON.stringify({ credential: code }),
  });
  assert.equal(response.status, 403);
  response = await fetch(url + "/snap/api/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
    body: JSON.stringify({ credential: code, name: "测试手机" }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  assert.ok(cookie.startsWith(COOKIE + "="));
  const headers = {
    Cookie: cookie,
    "X-Snap-Client": "mobile",
    "Content-Type": "application/json",
    // pause/revoke deliberately destroy existing sockets. Probe the next
    // request on a fresh connection rather than an undici pooled socket.
    Connection: "close",
  };
  assert.equal(
    (
      await fetch(url + "/snap/api/capture", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).status,
    200,
  );
  assert.equal(captures, 1);
  for (const route of ["/admin/settings", "/workspace/models", "/playground"]) {
    const result = await fetch(url + route, { headers, redirect: "manual" });
    assert.equal(result.status, 302);
    assert.equal(result.headers.get("location"), "/");
  }
  for (const route of [
    "/api/v1/audio/speech",
    "/api/v1/images/generations",
    "/api/v1/configs/import",
  ]) {
    const result = await fetch(url + route, {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(result.status, 404);
  }
  gateway.pause(true);
  const pausedPage = await fetch(url + "/", {
    headers: { ...headers, Accept: "text/html" },
  });
  assert.equal(pausedPage.status, 423);
  assert.match(pausedPage.headers.get("content-type")!, /text\/html/);
  assert.match(await pausedPage.text(), /unavailable\.js/);
  assert.equal(
    (
      await fetch(url + "/snap/api/capture", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).status,
    423,
  );
  gateway.pause(false);
  chat.ready = false;
  const startingPage = await fetch(url + "/", {
    headers: { ...headers, Accept: "text/html" },
  });
  assert.equal(startingPage.status, 200);
  assert.match(await startingPage.text(), /chat\.js/);
  const startingApi = await fetch(url + "/api/models", {
    headers: { ...headers, Accept: "text/html" },
  });
  assert.equal(startingApi.status, 503);
  assert.match(startingApi.headers.get("content-type")!, /application\/json/);
  chat.ready = true;
  gateway.revoke(gateway.pairing.list()[0].id);
  assert.equal(
    (
      await fetch(url + "/snap/api/capture", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).status,
    401,
  );
  assert.equal(captures, 1);
});

test("手机上报当前打开的对话，非法 ID 被拒绝", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-current-"));
  const native: GatewayNative = {
    permission: () => "granted",
    displays: () => [],
    capture: async () => ({
      image: "test",
      width: 1,
      height: 1,
      displayId: "1",
    }),
  };
  const reported: Array<string | null> = [];
  const chat = {
    ...chatStub(),
    setCurrentConversation: (id: string | null) => {
      reported.push(id);
    },
  };
  const gateway = new Gateway(directory, native, chat);
  await gateway.start();
  t.after(async () => {
    await gateway.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + gateway.port;
  assert.equal(
    (await fetch(url + "/api/current-conversation", { method: "POST" })).status,
    401,
  );
  const code = gateway.pairing.info().token;
  const response = await fetch(url + "/snap/api/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
    body: JSON.stringify({ credential: code, name: "测试手机" }),
  });
  const headers = {
    Cookie: response.headers.get("set-cookie")!.split(";")[0],
    "X-Snap-Client": "mobile",
    "Content-Type": "application/json",
  };
  const send = async (body: string): Promise<number> =>
    (
      await fetch(url + "/api/current-conversation", {
        method: "POST",
        headers,
        body,
      })
    ).status;
  assert.equal(await send(JSON.stringify({ id: "conv-1" })), 200);
  assert.equal(await send(JSON.stringify({ id: "" })), 200);
  assert.equal(await send(JSON.stringify({})), 200);
  assert.equal(await send(JSON.stringify({ id: 42 })), 400);
  assert.deepEqual(reported, ["conv-1", null, null]);
});

test("重启复用局域网端口，被占用时重新选择", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-port-"));
  const native: GatewayNative = {
    permission: () => "granted",
    displays: () => [],
    capture: async () => ({
      image: "test",
      width: 1,
      height: 1,
      displayId: "1",
    }),
  };
  const first = new Gateway(directory, native, { ...chatStub() });
  await first.start();
  const port = first.port;
  await first.close();
  const second = new Gateway(directory, native, { ...chatStub() });
  await second.start();
  assert.equal(second.port, port);
  const third = new Gateway(directory, native, { ...chatStub() });
  await third.start();
  assert.notEqual(third.port, port);
  t.after(async () => {
    await second.close();
    await third.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
});
