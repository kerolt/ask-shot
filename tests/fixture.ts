import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import catalogConfig from "../config/providers.json" with { type: "json" };
import type { Catalog, GatewayNative } from "../src/main/contracts.ts";
import { ChatService } from "../src/main/chat/service.ts";
import { Gateway } from "../src/main/gateway.ts";

const catalog = catalogConfig as unknown as Catalog;

export interface MessagePart {
  type: string;
  text?: string;
  image_url?: { url: string };
}

export interface MockMessage {
  role: string;
  content: string | MessagePart[];
}

export interface InputPart {
  type: string;
  image_url?: string;
  text?: string;
}

export interface MockRequest {
  model?: string;
  messages?: MockMessage[];
  input?: Array<{ content: InputPart[] }>;
}

export interface FixtureCapture {
  displayId: string;
}

export interface FixtureClosed {
  slow: boolean;
  completed: boolean;
}

// 测试基座：本地模拟模型服务（OpenAI 兼容 SSE / Responses）+ 真实
// ChatService 与网关。不使用真实 API Key，不访问外部模型。
export async function createFixture(directory: string) {
  const requests: MockRequest[] = [],
    closed: FixtureClosed[] = [];
  const provider = http.createServer(async (request, response) => {
    if (
      !request.url?.endsWith("/chat/completions") &&
      !request.url?.endsWith("/responses")
    ) {
      response.writeHead(404);
      response.end();
      return;
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const payload = JSON.parse(raw) as MockRequest;
    requests.push(payload);
    if (request.url.endsWith("/responses")) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          id: "resp_mock",
          object: "response",
          created_at: Math.floor(Date.now() / 1000),
          status: "completed",
          model: payload.model,
          output: [
            {
              id: "msg_mock",
              type: "message",
              role: "assistant",
              status: "completed",
              content: [
                {
                  type: "output_text",
                  text: "Responses 多模态转换已验证",
                  annotations: [],
                },
              ],
            },
          ],
          usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 },
        }),
      );
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
    });
    const slow = JSON.stringify(payload.messages).includes("慢速测试");
    let done = false;
    response.on("close", () => {
      closed.push({ slow, completed: done });
    });
    const content = slow
      ? "正在逐步分析。".repeat(300)
      : "## 第一步：理解问题\n\n截图已收到。这是本地模拟模型的验证回答。\n\n由 $a^2+b^2=c^2$，代入可得 **c = 5**。\n\n~~~python\nprint(3 ** 2 + 4 ** 2)\n~~~\n";
    for (
      let index = 0;
      index < content.length && !response.destroyed;
      index += 8
    ) {
      response.write(
        "data: " +
          JSON.stringify({
            id: "test-completion",
            object: "chat.completion.chunk",
            model: payload.model,
            choices: [
              {
                index: 0,
                delta: { content: content.slice(index, index + 8) },
                finish_reason: null,
              },
            ],
          }) +
          "\n\n",
      );
      await delay(slow ? 100 : 15);
    }
    if (!response.destroyed) {
      done = true;
      response.write(
        "data: " +
          JSON.stringify({
            id: "test-completion",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    }
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = provider.address();
  if (!address || typeof address === "string")
    throw new Error("模拟模型服务未获得端口");
  const oldEnv: Record<string, string | undefined> = {};
  for (const item of catalog.providers) {
    oldEnv[item.envKey] = process.env[item.envKey];
    delete process.env[item.envKey];
  }
  const chat = new ChatService(directory, {
    legacyDirectory: path.join(directory, "no-legacy"),
  });
  chat.start();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#f3f5f2"/><rect x="200" y="180" width="1040" height="540" rx="24" fill="white"/><text x="260" y="275" font-family="sans-serif" font-size="36" fill="#24392d">Mathematics · Practice 01</text><text x="260" y="370" font-family="sans-serif" font-size="28" fill="#52654c">A right triangle has sides a = 3, b = 4.</text><text x="260" y="425" font-family="sans-serif" font-size="28" fill="#52654c">Find the hypotenuse c, and explain each step.</text><path d="M300 610h280L300 480z" fill="none" stroke="#81936e" stroke-width="5"/><text x="420" y="645" font-size="24">4</text><text x="265" y="550" font-size="24">3</text><text x="430" y="525" font-size="24">c = ?</text></svg>';
  const captures: FixtureCapture[] = [];
  let permission = "granted";
  const native: GatewayNative = {
    permission: () => permission,
    displays: () => [
      { id: "1", name: "测试屏幕", width: 1440, height: 900, primary: true },
      { id: "2", name: "第二块屏幕", width: 1440, height: 900, primary: false },
    ],
    capture: async (displayId) => {
      captures.push({ displayId: displayId === "2" ? "2" : "1" });
      const numbered = svg.replace(
        "</svg>",
        '<text x="260" y="690" font-family="sans-serif" font-size="20" fill="#87957e">Screen ' +
          captures.at(-1)?.displayId +
          " / Capture " +
          captures.length +
          "</text></svg>",
      );
      return {
        image:
          "data:image/svg+xml;base64," +
          Buffer.from(numbered).toString("base64"),
        width: 1440,
        height: 900,
        displayId: captures.at(-1)?.displayId ?? "1",
      };
    },
  };
  const gateway = new Gateway(directory, native, chat);
  await gateway.start();
  const url =
    "http://" + (process.env.SNAP_TEST_HOST || "127.0.0.1") + ":" + gateway.port;
  // 基座用「自定义服务」接本地模拟模型：既覆盖自定义 provider 的完整链路，
  // 也让 DeepSeek 目录项保持未配置状态，供禁用态 UI 断言使用。
  chat.providers.save("custom", {
    name: "本地测试服务",
    baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    models: ["mock-chat", "mock-pro"],
  });
  return {
    url,
    chat,
    gateway,
    requests,
    closed,
    captures,
    providerUrl: "http://127.0.0.1:" + address.port + "/v1",
    pairingUrl: url + "/snap/pair#token=" + gateway.pairing.info().token,
    setPermission(value: string): void {
      permission = value;
    },
    async stop(): Promise<void> {
      await gateway.close();
      chat.stop();
      provider.closeAllConnections();
      await new Promise<void>((resolve) => provider.close(() => resolve()));
      for (const [key, value] of Object.entries(oldEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

export type Fixture = Awaited<ReturnType<typeof createFixture>>;
