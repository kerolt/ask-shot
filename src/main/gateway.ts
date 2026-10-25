import http from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { toDataURL } from "qrcode";
import type {
  ChatStreamEvent,
  ConversationSummary,
  DeviceInfo,
  GatewayState,
  ModelSummary,
  PromptInfo,
} from "../shared/contracts.ts";
import type { GatewayChat, GatewayNative } from "./contracts.ts";
import { addresses } from "./network.ts";
import { scope } from "./product-scope.ts";
import { COOKIE, Pairing, readJson, writeJson } from "./pairing.ts";

declare global {
  namespace Express {
    interface Request {
      device?: DeviceInfo;
    }
  }
}

const ASSETS = path.resolve(import.meta.dirname, "../../out/phone");

function unavailable(
  request: Request,
  response: Response,
  status: number,
  error: string,
): Response {
  const isPage =
    request.method === "GET" &&
    String(request.headers.accept || "").includes("text/html") &&
    !/^\/(api|snap\/api)(\/|$)/.test(request.url);
  if (isPage) {
    response.status(status).sendFile(path.join(ASSETS, "unavailable.html"));
    return response;
  }
  return response.status(status).json({ error });
}

export class Gateway {
  networkFile: string;
  pairing: Pairing;
  native: GatewayNative;
  chat: GatewayChat;
  paused = false;
  selectedAddress = "";
  sockets = new Map<Duplex, string>();
  app: express.Express;
  server: http.Server;
  port = 0;
  qr = "";
  qrUrl = "";

  constructor(
    directory: string,
    native: GatewayNative,
    chat: GatewayChat,
  ) {
    this.networkFile = path.join(directory, "network.json");
    this.pairing = new Pairing(directory);
    this.native = native;
    this.chat = chat;
    this.app = express();
    this.app.disable("x-powered-by");
    const validHost = (request: http.IncomingMessage): boolean => {
      try {
        const host = new URL("http://" + request.headers.host).hostname;
        return [
          "127.0.0.1",
          "localhost",
          ...addresses().map((item) => item.address),
        ].includes(host);
      } catch {
        return false;
      }
    };
    this.app.use(
      (request: Request, response: Response, next: NextFunction) => {
        if (!validHost(request))
          return response
            .status(403)
            .json({ error: "请使用电脑 App 显示的局域网地址" });
        const origin = request.headers.origin;
        if (origin && origin !== "http://" + request.headers.host) {
          return response
            .status(403)
            .json({ error: "不接受来自其他网站的请求" });
        }
        response.set({
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        });
        next();
      },
    );
    this.app.use("/snap/assets", express.static(ASSETS, { index: false }));
    this.app.get("/snap/vendor/cropper.js", (_request, response) =>
      response.sendFile(
        path.resolve(
          import.meta.dirname,
          "../../node_modules/cropperjs/dist/cropper.min.js",
        ),
      ),
    );
    this.app.get("/snap/vendor/cropper.css", (_request, response) =>
      response.sendFile(
        path.resolve(
          import.meta.dirname,
          "../../node_modules/cropperjs/dist/cropper.min.css",
        ),
      ),
    );
    this.app.get("/snap/pair", (_request, response) =>
      response.sendFile(path.join(ASSETS, "pair.html")),
    );
    this.app.post(
      "/snap/api/pair",
      express.json({ limit: "2kb" }),
      (request: Request, response: Response) => {
        if (this.paused)
          return response.status(423).json({ error: "电脑已暂停手机访问" });
        if (request.headers["x-snap-client"] !== "mobile")
          return response.sendStatus(403);
        try {
          const old = this.pairing.authenticate(request.headers.cookie);
          if (old) return response.json({ success: true });
          const token = this.pairing.pair(
            request.body.credential,
            request.body.name,
            request.socket.remoteAddress,
          );
          response.cookie(COOKIE, token, {
            httpOnly: true,
            sameSite: "strict",
            path: "/",
            maxAge: 30 * 86400000,
          });
          response.json({ success: true });
        } catch (error) {
          response
            .status(400)
            .json({ error: error instanceof Error ? error.message : "配对失败" });
        }
      },
    );
    this.app.use(
      (request: Request, response: Response, next: NextFunction) => {
        const device = this.pairing.authenticate(request.headers.cookie);
        if (!device) {
          if (
            request.method === "GET" &&
            request.accepts("html") &&
            !request.path.startsWith("/api")
          ) {
            return response.redirect("/snap/pair");
          }
          return response
            .status(401)
            .json({ error: "请重新扫描电脑 App 上的二维码" });
        }
        this.sockets.set(request.socket, device.id);
        request.device = device;
        if (this.paused && request.path !== "/snap/api/status") {
          return unavailable(request, response, 423, "电脑已暂停手机访问");
        }
        next();
      },
    );
    this.app.get("/snap/models", (_request, response) =>
      response.sendFile(path.join(ASSETS, "models.html")),
    );
    this.app.get("/", (_request, response) =>
      response.sendFile(path.join(ASSETS, "chat.html")),
    );
    this.app.get("/chat", (_request, response) =>
      response.sendFile(path.join(ASSETS, "chat.html")),
    );
    this.app.get("/snap/api/status", (_request, response) =>
      response.json({
        ready: this.chat.ready,
        paused: this.paused,
        permission: this.native.permission(),
        displays: this.native.displays(),
        error: this.chat.error || "",
        maxImages: scope.maxImages,
      }),
    );
    this.app.post(
      "/snap/api/capture",
      express.json({ limit: "2kb" }),
      async (request: Request, response: Response) => {
        if (request.headers["x-snap-client"] !== "mobile")
          return response.sendStatus(403);
        try {
          response.json(
            await this.native.capture(request.body?.displayId),
          );
        } catch (error) {
          response
            .status(400)
            .json({
              error: error instanceof Error ? error.message : "截屏失败",
            });
        }
      },
    );
    this.app.get(
      "/snap/api/providers",
      async (_request: Request, response: Response) => {
        try {
          response.json(this.chat.providersInfo());
        } catch (error) {
          response
            .status(503)
            .json({
              error: error instanceof Error ? error.message : "读取模型服务失败",
            });
        }
      },
    );
    this.app.post(
      "/snap/api/providers/:id",
      express.json({ limit: "64kb" }),
      (request: Request, response: Response) => {
        if (request.headers["x-snap-client"] !== "mobile")
          return response.sendStatus(403);
        try {
          response.json(
            this.chat.saveProvider(String(request.params.id), request.body),
          );
        } catch (error) {
          response
            .status(400)
            .json({
              error: error instanceof Error ? error.message : "保存失败",
            });
        }
      },
    );

    const requireChat = (
      _request: Request,
      response: Response,
      next: NextFunction,
    ) => {
      if (this.chat.ready) return next();
      return response
        .status(503)
        .json({ error: this.chat.error || "聊天服务尚未就绪" });
    };

    this.app.get("/api/models", requireChat, (_request, response) => {
      const models: ModelSummary[] = this.chat.models();
      response.json({ models });
    });
    this.app.get("/api/settings", requireChat, (_request, response) => {
      response.json({ model: this.chat.defaultModel() });
    });
    this.app.post(
      "/api/settings",
      requireChat,
      express.json({ limit: "2kb" }),
      (request: Request, response: Response) => {
        try {
          this.chat.setDefaultModel(String(request.body?.model || ""));
          response.json({ success: true });
        } catch (error) {
          response
            .status(400)
            .json({
              error: error instanceof Error ? error.message : "保存失败",
            });
        }
      },
    );
    this.app.get("/api/prompts", requireChat, (_request, response) => {
      const prompts: PromptInfo[] = this.chat.promptList();
      response.json({ prompts });
    });
    // 手机端上报当前打开的对话：快捷键截图会追加到这个对话。
    this.app.post(
      "/api/current-conversation",
      requireChat,
      express.json({ limit: "1kb" }),
      (request: Request, response: Response) => {
        try {
          const id = request.body?.id;
          if (id !== undefined && typeof id !== "string")
            throw new Error("对话 ID 格式不正确");
          this.chat.setCurrentConversation(
            typeof id === "string" ? id.slice(0, 64) || null : null,
          );
          response.json({ success: true });
        } catch (error) {
          response.status(400).json({
            error: error instanceof Error ? error.message : "保存失败",
          });
        }
      },
    );
    this.app.get("/api/conversations", requireChat, (_request, response) => {
      const conversations: ConversationSummary[] = this.chat.list();
      response.json({ conversations });
    });
    this.app.post(
      "/api/conversations",
      requireChat,
      express.json({ limit: "2kb" }),
      (request: Request, response: Response) => {
        const conversation = this.chat.create(
          String(request.body?.title || "新对话").slice(0, 60),
        );
        response.json(conversation);
      },
    );
    this.app.patch(
      "/api/conversations/:id",
      requireChat,
      express.json({ limit: "2kb" }),
      (request: Request, response: Response) => {
        try {
          this.chat.rename(String(request.params.id), String(request.body?.title || ""));
          response.json({ success: true });
        } catch (error) {
          response
            .status(400)
            .json({
              error: error instanceof Error ? error.message : "重命名失败",
            });
        }
      },
    );
    this.app.delete(
      "/api/conversations/:id",
      requireChat,
      (request: Request, response: Response) => {
        this.chat.remove(String(request.params.id));
        response.json({ success: true });
      },
    );
    this.app.get(
      "/api/conversations/:id/messages",
      requireChat,
      (request: Request, response: Response) => {
        response.json({ messages: this.chat.history(String(request.params.id)) });
      },
    );
    this.app.post(
      "/api/chat/stop",
      requireChat,
      express.json({ limit: "2kb" }),
      (request: Request, response: Response) => {
        if (request.headers["x-snap-client"] !== "mobile")
          return response.sendStatus(403);
        this.chat.stopStream(String(request.body?.conversationId || ""));
        response.json({ success: true });
      },
    );
    this.app.post(
      "/api/chat",
      requireChat,
      express.json({ limit: "48mb" }),
      async (request: Request, response: Response) => {
        if (request.headers["x-snap-client"] !== "mobile")
          return response.sendStatus(403);
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
        });
        let conversationId =
          typeof request.body?.conversationId === "string"
            ? request.body.conversationId
            : "";
        let closed = false;
        // Express 5 里 request 的 close 在请求体读完后就会触发，不能当断连
        // 信号；只有响应未正常结束就关闭才是手机中断了生成。
        response.on("close", () => {
          if (response.writableEnded) return;
          closed = true;
          if (conversationId) this.chat.stopStream(conversationId);
        });
        const emit = (event: ChatStreamEvent): void => {
          if (closed) return;
          if (event.t === "start") conversationId = event.conversationId;
          response.write("data: " + JSON.stringify(event) + "\n\n");
        };
        try {
          await this.chat.stream(request.body, emit);
        } catch (error) {
          emit({
            t: "error",
            error:
              error instanceof Error ? error.message : "聊天请求处理失败",
          });
        }
        response.end();
      },
    );

    this.app.use(
      (
        error: Error & { status?: number },
        _request: Request,
        response: Response,
        _next: NextFunction,
      ) => {
        response.status(error.status || 500).json({
          error: error.status === 413 ? "请求内容过大" : "请求格式不正确",
        });
      },
    );
    this.app.use((request: Request, response: Response) => {
      if (request.method === "GET" && request.accepts("html"))
        return response.redirect("/");
      response.status(404).json({ error: "没有这个地址" });
    });
    this.server = http.createServer(this.app);
    this.server.on("connection", (socket) =>
      socket.once("close", () => this.sockets.delete(socket)),
    );
    this.server.on(
      "upgrade",
      (request: http.IncomingMessage, socket: Duplex) => {
        // 内置聊天层不再需要 WebSocket；未知升级一律关闭。
        void request;
        socket.destroy();
      },
    );
  }

  async start(port = 0): Promise<number> {
    const saved = readJson<{ port?: number }>(this.networkFile, {}).port;
    const preferred =
      port ||
      (typeof saved === "number" &&
      Number.isInteger(saved) &&
      saved > 1023 &&
      saved <= 65535
        ? saved
        : 0);
    const listen = (value: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const failed = (error: Error) => {
          this.server.removeListener("listening", ready);
          reject(error);
        };
        const ready = () => {
          this.server.removeListener("error", failed);
          resolve();
        };
        this.server
          .once("error", failed)
          .once("listening", ready)
          .listen(value, "0.0.0.0");
      });
    try {
      await listen(preferred);
    } catch (error) {
      if (
        port ||
        (error as NodeJS.ErrnoException).code !== "EADDRINUSE"
      )
        throw error;
      await listen(0);
    }
    const address = this.server.address();
    if (!address || typeof address === "string")
      throw new Error("局域网网关端口未就绪");
    this.port = address.port;
    writeJson(this.networkFile, { port: this.port });
    return this.port;
  }

  async state(): Promise<GatewayState> {
    const networks = addresses();
    if (!networks.some((item) => item.address === this.selectedAddress)) {
      this.selectedAddress = networks[0]?.address || "127.0.0.1";
    }
    const baseUrl = "http://" + this.selectedAddress + ":" + this.port;
    const pairing = this.pairing.info();
    const url = baseUrl + "/snap/pair#token=" + pairing.token;
    if (this.qrUrl !== url) {
      this.qr = await toDataURL(url, {
        width: 280,
        margin: 2,
        color: { dark: "#192c27", light: "#ffffff" },
      });
      this.qrUrl = url;
    }
    return {
      ready: this.chat.ready,
      error: this.chat.error,
      paused: this.paused,
      networks,
      selectedAddress: this.selectedAddress,
      baseUrl,
      pairingUrl: url,
      code: pairing.code,
      expiresAt: pairing.expiresAt,
      qr: this.qr,
      devices: this.pairing.list(),
      permission: this.native.permission(),
      platform: process.platform,
      harness: "内置聊天服务",
    };
  }

  revoke(id: string): void {
    this.pairing.revoke(id);
    for (const [socket, owner] of this.sockets) if (owner === id) socket.destroy();
  }

  pause(value: unknown): void {
    this.paused = Boolean(value);
    if (this.paused) for (const socket of this.sockets.keys()) socket.destroy();
  }

  async close(): Promise<void> {
    for (const socket of this.sockets.keys()) socket.destroy();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
