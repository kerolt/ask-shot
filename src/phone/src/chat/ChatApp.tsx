import {
  ChevronDown,
  History,
  Plus,
  Settings,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  ChatStreamEvent,
  ConversationSummary,
  ModelSummary,
  PromptInfo,
  StatusInfo,
} from "../../../shared/contracts.ts";
import { Composer } from "./Composer.tsx";
import { CropSheet } from "./CropSheet.tsx";
import { MessageList } from "./MessageList.tsx";

const DRAFT_KEY = "snap-draft";
const MODEL_KEY = "snap-model";
const CONVERSATION_KEY = "snap-conversation";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Snap-Client": "mobile",
      ...(init?.headers || {}),
    },
  });
  if (response.status === 401) {
    location.replace("/snap/pair");
    throw new Error("请重新扫码连接");
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "请求失败");
  }
  return (await response.json()) as T;
}

interface Toast {
  text: string;
  action?: string;
  undo?: () => void;
}

export function ChatApp() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [currentId, setCurrentId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState({ active: false, text: "" });
  const [text, setText] = useState(() => localStorage.getItem(DRAFT_KEY) || "");
  const [images, setImages] = useState<string[]>([]);
  const [prompts, setPrompts] = useState<PromptInfo[]>([]);
  const [promptId, setPromptId] = useState("");
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [modelId, setModelId] = useState(
    () => localStorage.getItem(MODEL_KEY) || "",
  );
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [offline, setOffline] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [cropImage, setCropImage] = useState("");
  const [preview, setPreview] = useState<{ images: string[]; index: number } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [modelSheet, setModelSheet] = useState(false);
  const streamingId = useRef("");
  // 视图代次：新建/切换对话会递增；进行中的流事件如果属于旧视图，
  // 迟到到达时不再改动新视图的状态（否则会把已清空的消息列表填回去）。
  const viewEpoch = useRef(0);
  // 流令牌：只有最新一次发送能更新 streaming 状态；切换视图会作废在途流。
  const streamToken = useRef(0);
  const seenConversations = useRef<Set<string>>(new Set());
  // 轮询闭包里读到的是最新会话 ID，避免过期闭包导致阅读中被打断。
  const currentIdRef = useRef("");

  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, text);
  }, [text]);
  useEffect(() => {
    currentIdRef.current = currentId;
  }, [currentId]);
  useEffect(() => {
    if (modelId) localStorage.setItem(MODEL_KEY, modelId);
  }, [modelId]);
  // 手机最近使用的模型同时记到电脑，作为快捷键截图的默认模型。
  useEffect(() => {
    if (!modelId) return;
    void fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
      body: JSON.stringify({ model: modelId }),
    }).catch(() => undefined);
  }, [modelId]);

  // 当前打开的对话上报给电脑：快捷键截图会追加到这个对话。
  useEffect(() => {
    void fetch("/api/current-conversation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
      body: JSON.stringify({ id: currentId }),
    }).catch(() => undefined);
  }, [currentId]);

  const showToast = useCallback((next: Toast, ms = 3000) => {
    setToast(next);
    const timer = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(timer);
  }, []);

  const loadConversations = useCallback(async () => {
    const data = await api<{ conversations: ConversationSummary[] }>(
      "/api/conversations",
    );
    setConversations(data.conversations);
    return data.conversations;
  }, []);

  // 初始加载 + 状态轮询。
  useEffect(() => {
    void (async () => {
      try {
        const state = (await fetch("/snap/api/status").then(
          (response) => response.json(),
        )) as StatusInfo;
        setStatus(state);
        setOffline(false);
        const [modelData, promptData, conversationData] = await Promise.all([
          api<{ models: ModelSummary[] }>("/api/models"),
          api<{ prompts: PromptInfo[] }>("/api/prompts"),
          loadConversations(),
        ]);
        setModels(modelData.models);
        setPrompts(promptData.prompts);
        for (const item of conversationData)
          seenConversations.current.add(item.id);
        setModelId((current) => {
          if (current && modelData.models.some((item) => item.id === current))
            return current;
          return (
            modelData.models.find((item) => item.configured)?.id ||
            modelData.models[0]?.id ||
            ""
          );
        });
        try {
          const settings = await api<{ model: string }>("/api/settings");
          setModelId((current) => current || settings.model || "");
        } catch {
          /* 服务器尚未记录模型时忽略 */
        }
        const last = localStorage.getItem(CONVERSATION_KEY);
        if (last && conversationData.some((item) => item.id === last))
          void open(last);
      } catch (error) {
        if (error instanceof TypeError) setOffline(true);
      }
    })();
    const timer = setInterval(() => {
      void fetch("/snap/api/status")
        .then(async (response) => {
          setStatus((await response.json()) as StatusInfo);
          setOffline(false);
        })
        .catch(() => setOffline(true));
      void fetch("/api/conversations")
        .then(async (response) => (await response.json()) as { conversations: ConversationSummary[] })
        .then((data) => {
          setConversations(data.conversations);
          const fresh = data.conversations.find(
            (item) => !seenConversations.current.has(item.id),
          );
          for (const item of data.conversations)
            seenConversations.current.add(item.id);
          // 电脑快捷键可能向当前对话追加消息：空闲时刷新消息列表。
          const current = currentIdRef.current;
          if (current && !streamingId.current) {
            void fetch("/api/conversations/" + current + "/messages", {
              headers: { "X-Snap-Client": "mobile" },
            })
              .then(async (response) => {
                if (!response.ok) throw new Error("刷新失败");
                return (await response.json()) as { messages: ChatMessage[] };
              })
              .then((payload) => {
                if (
                  currentIdRef.current === current &&
                  !streamingId.current &&
                  payload.messages.length
                )
                  setMessages(payload.messages);
              })
              .catch(() => undefined);
          }
          if (!fresh || fresh.id === currentIdRef.current) return;
          // 电脑快捷键发送的新对话：空闲时直接打开，阅读中提示跳转。
          if (!currentIdRef.current && !streamingId.current) void open(fresh.id);
          else
            showToast(
              {
                text: "电脑发来新对话：" + fresh.title,
                action: "查看",
                undo: () => void open(fresh.id),
              },
              10000,
            );
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function open(id: string): Promise<void> {
    viewEpoch.current++;
    streamToken.current++;
    setStreaming({ active: false, text: "" });
    setCurrentId(id);
    localStorage.setItem(CONVERSATION_KEY, id);
    setDrawer(false);
    const data = await api<{ messages: ChatMessage[] }>(
      "/api/conversations/" + id + "/messages",
    );
    setMessages(data.messages);
  }

  function newConversation(): void {
    viewEpoch.current++;
    streamToken.current++;
    setStreaming({ active: false, text: "" });
    setCurrentId("");
    localStorage.removeItem(CONVERSATION_KEY);
    setMessages([]);
    setDrawer(false);
  }

  async function removeConversation(id: string): Promise<void> {
    if (!confirm("删除这段对话？")) return;
    await api("/api/conversations/" + id, { method: "DELETE" });
    if (id === currentId) newConversation();
    await loadConversations();
  }

  function addImages(next: string[], at?: number): void {
    setImages((current) => {
      const merged = [...current];
      const target = at ?? merged.length;
      merged.splice(target, 0, ...next);
      return merged;
    });
  }

  function removeImage(index: number): void {
    const removed = images[index];
    setImages((current) => current.filter((_, i) => i !== index));
    showToast(
      {
        text: "已删除附件 " + (index + 1),
        action: "撤销",
        undo: () => addImages([removed], index),
      },
      10000,
    );
  }

  function clearImages(): void {
    const removed = [...images];
    setImages([]);
    showToast(
      {
        text: "已清空附件",
        action: "撤销",
        undo: () => addImages(removed),
      },
      10000,
    );
  }

  async function capture(displayId?: string): Promise<void> {
    if (capturing || streaming.active) return;
    setCapturing(true);
    try {
      const result = await api<{ image: string }>("/snap/api/capture", {
        method: "POST",
        body: JSON.stringify({ displayId }),
      });
      setImages((current) => [...current, result.image]);
    } catch (error) {
      showToast({ text: error instanceof Error ? error.message : "截屏失败" });
    } finally {
      setCapturing(false);
    }
  }

  async function crop(): Promise<void> {
    if (capturing || streaming.active) return;
    setCapturing(true);
    try {
      const result = await api<{ image: string }>("/snap/api/capture", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setCropImage(result.image);
    } catch (error) {
      showToast({ text: error instanceof Error ? error.message : "截屏失败" });
    } finally {
      setCapturing(false);
    }
  }

  async function send(): Promise<void> {
    if (streaming.active) return;
    const content = text.trim();
    if (!content && !images.length) return;
    if (!modelId) {
      showToast({ text: "请先选择模型" });
      setModelSheet(true);
      return;
    }
    const body = {
      conversationId: currentId || undefined,
      model: modelId,
      content,
      images,
      promptId: promptId || undefined,
    };
    const draft = { text: content, images: [...images] };
    const epoch = viewEpoch.current;
    const token = ++streamToken.current;
    setText("");
    setImages([]);
    setPromptId("");
    setStreaming({ active: true, text: "" });
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Snap-Client": "mobile" },
        body: JSON.stringify(body),
      });
      if (response.status === 401) {
        location.replace("/snap/pair");
        return;
      }
      if (!response.ok || !response.body) {
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error || "发送失败");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantText = "";
      let userMessage: ChatMessage | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const line = frame.split("\n").find((item) => item.startsWith("data: "));
          if (!line) continue;
          const event = JSON.parse(line.slice(6)) as ChatStreamEvent;
          if (event.t === "start" && viewEpoch.current === epoch) {
            streamingId.current = event.conversationId;
            seenConversations.current.add(event.conversationId);
            setCurrentId(event.conversationId);
            localStorage.setItem(CONVERSATION_KEY, event.conversationId);
            userMessage = {
              id: event.userMessageId,
              role: "user",
              content,
              images: [...images],
              model: modelId,
              createdAt: Date.now(),
            };
            setMessages((current) => [...current, userMessage!]);
            void loadConversations();
          } else if (event.t === "delta") {
            if (viewEpoch.current !== epoch) return;
            assistantText += event.text;
            setStreaming({ active: true, text: assistantText });
          } else if (event.t === "done") {
            if (viewEpoch.current !== epoch) return;
            setMessages((current) => [
              ...current,
              {
                id: event.assistantMessageId,
                role: "assistant",
                content: assistantText,
                images: [],
                model: modelId,
                createdAt: Date.now(),
              },
            ]);
          } else if (event.t === "error") {
            throw new Error(event.error);
          }
        }
      }
      void loadConversations();
    } catch (error) {
      if (viewEpoch.current === epoch) {
        showToast({
          text: error instanceof Error ? error.message : "发送失败",
        });
        setText(draft.text);
        setImages(draft.images);
      }
    } finally {
      if (streamToken.current === token)
        setStreaming({ active: false, text: "" });
      streamingId.current = "";
    }
  }

  async function stop(): Promise<void> {
    if (!streamingId.current) return;
    await api("/api/chat/stop", {
      method: "POST",
      body: JSON.stringify({ conversationId: streamingId.current }),
    }).catch(() => undefined);
  }

  const model = models.find((item) => item.id === modelId);
  const paused = status?.paused === true;
  const permissionBlocked =
    status?.permission === "denied" || status?.permission === "asked";
  const grouped = models.reduce<Array<[string, ModelSummary[]]>>(
    (groups, item) => {
      const last = groups.at(-1);
      if (last && last[0] === item.providerName) last[1].push(item);
      else groups.push([item.providerName, [item]]);
      return groups;
    },
    [],
  );

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex items-center gap-1 border-b border-border bg-card px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button
          type="button"
          id="snap-history"
          aria-label="历史对话"
          className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
          onClick={() => setDrawer(true)}
        >
          <History className="size-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          id="snap-model"
          className="mx-auto flex min-w-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium hover:bg-accent"
          onClick={() => setModelSheet(true)}
        >
          <span className="truncate">{model?.name || "选择模型"}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
        <a
          id="snap-models"
          href="/snap/models"
          aria-label="模型设置"
          className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
        >
          <Settings className="size-5" aria-hidden="true" />
        </a>
      </header>

      {(paused || offline || permissionBlocked) && (
        <div
          id="snap-connection"
          role="status"
          className={
            "px-4 py-2 text-center text-xs " +
            (paused || offline ? "bg-amber-500/15 text-amber-700" : "bg-secondary text-muted-foreground")
          }
        >
          {paused
            ? "手机访问已暂停，请在电脑 App 恢复后继续"
            : offline
              ? "电脑连接已断开，请确认电脑 App 正在运行"
              : "截屏未授权，请在电脑上允许屏幕录制并重启电脑 App"}
        </div>
      )}

      <MessageList
        messages={messages}
        streaming={streaming}
        onPreview={(list, index) => setPreview({ images: list, index })}
      />

      <Composer
        text={text}
        onTextChange={setText}
        images={images}
        maxImages={status?.maxImages ?? 12}
        status={status}
        capturing={capturing}
        streaming={streaming.active}
        prompts={prompts}
        promptId={promptId}
        onPromptId={setPromptId}
        onSend={() => void send()}
        onStop={() => void stop()}
        onCapture={(displayId) => void capture(displayId)}
        onCrop={() => void crop()}
        onRemoveImage={removeImage}
        onClearImages={clearImages}
        onPreview={(list, index) => setPreview({ images: list, index })}
      />

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-6">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-foreground px-4 py-2 text-sm text-background shadow-lg">
            <span className="min-w-0 truncate">{toast.text}</span>
            {toast.undo && (
              <button
                type="button"
                className="flex shrink-0 items-center gap-1 rounded-full bg-background/15 px-2 py-0.5 text-xs"
                onClick={() => {
                  toast.undo?.();
                  setToast(null);
                }}
              >
                <Undo2 className="size-3" aria-hidden="true" />{" "}
                {toast.action || "撤销"}
              </button>
            )}
          </div>
        </div>
      )}

      {cropImage && (
        <CropSheet
          image={cropImage}
          onClose={() => setCropImage("")}
          onConfirm={(cropped) => {
            setCropImage("");
            setImages((current) => [...current, cropped]);
          }}
        />
      )}

      {preview && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-foreground/90"
          onClick={() => setPreview(null)}
        >
          <div className="flex items-center justify-between px-4 py-3 text-background">
            <span className="text-sm">
              {preview.index + 1} / {preview.images.length}
            </span>
            <button
              type="button"
              aria-label="关闭预览"
              className="rounded-full p-1 hover:bg-background/10"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
          <img
            src={preview.images[preview.index]}
            alt="截图预览"
            className="min-h-0 w-full flex-1 object-contain"
          />
        </div>
      )}

      {drawer && (
        <div
          className="fixed inset-0 z-40 flex bg-foreground/30"
          onClick={() => setDrawer(false)}
        >
          <div
            id="snap-drawer"
            className="flex w-80 max-w-[82vw] flex-col bg-card shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="text-sm font-semibold">历史对话</span>
              <button
                type="button"
                id="snap-new-chat"
                className="flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
                onClick={newConversation}
              >
                <Plus className="size-3.5" aria-hidden="true" /> 新对话
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {conversations.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  还没有对话
                </p>
              )}
              {conversations.map((conversation) => (
                <div
                  key={conversation.id}
                  className={
                    "group flex items-center gap-1 rounded-lg " +
                    (conversation.id === currentId ? "bg-accent" : "hover:bg-muted")
                  }
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 px-3 py-2.5 text-left"
                    onClick={() => void open(conversation.id)}
                  >
                    <span className="block truncate text-sm">
                      {conversation.title}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {new Date(conversation.updatedAt).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={"删除对话 " + conversation.title}
                    className="mr-1 rounded-md p-1.5 text-muted-foreground hover:bg-accent"
                    onClick={() => void removeConversation(conversation.id)}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {modelSheet && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-foreground/30"
          onClick={() => setModelSheet(false)}
        >
          <div
            id="snap-model-sheet"
            className="max-h-[70vh] w-full overflow-y-auto rounded-t-2xl bg-card p-4 pb-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold">选择模型</p>
              <button
                type="button"
                aria-label="关闭模型选择"
                className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                onClick={() => setModelSheet(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            {grouped.map(([providerName, items]) => (
              <div key={providerName} className="mb-3">
                <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
                  {providerName}
                </p>
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!item.configured}
                    className={
                      "flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm " +
                      (item.id === modelId
                        ? "bg-accent font-medium"
                        : "hover:bg-muted") +
                      (item.configured ? "" : " opacity-50")
                    }
                    onClick={() => {
                      setModelId(item.id);
                      setModelSheet(false);
                    }}
                  >
                    <span>{item.name}</span>
                    {!item.configured && (
                      <span className="text-xs text-muted-foreground">
                        未配置密钥
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
