# 运行架构

## 组件分工

```mermaid
flowchart LR
  phone[手机网页 React] -->|配对 cookie / HTTP / SSE| gateway[Electron 局域网网关]
  gateway -->|按需截屏| screen[系统屏幕 API]
  gateway -->|进程内调用| chat[内置聊天层 src/main/chat]
  chat -->|流式请求| model[所选模型服务]
  chat --> data[电脑 SQLite / JSON 配置]
  desktop[桌面窗口] -->|窄 IPC| gateway
```

选择 Electron，是因为跨 macOS / Windows 的屏幕获取、权限状态、全局快捷键、托盘与 Node 服务可以共用一个进程入口。聊天层内置在主进程：Vercel AI SDK 做 OpenAI 兼容流式转发（Chat Completions 与 Responses），`node:sqlite`（Node 内置）存对话与消息，模型连接以 JSON 保存在 userData。没有 Python、Docker 或外部聊天框架。

桌面 Chromium renderer 只加载本地连接页面，启用 contextIsolation，禁用 Node integration 与窗口导航；preload 以 CJS 产物运行并只暴露固定 IPC 方法（`out/preload/index.cjs`）。窄 IPC 只接受本地窗口，不能用手机页面调用任意系统命令。模型请求由主进程聊天层发出。

## 请求边界

- 公网模型连接只由聊天层持有；网关监听局域网，验证 Host、Origin、设备 cookie。
- 二维码携带高熵短期凭证，放在 URL fragment 中；配对后移除 fragment，只保存 HttpOnly / SameSite=Strict cookie。
- 服务器只持久化设备 token 的哈希；配对尝试限速，最多 8 台设备。
- 撤销设备会销毁对应连接；暂停访问断开手机通道并让聊天 API 返回 423，**不中断已在生成的回答**（可由手机主动停止）。
- 聊天流式接口为 POST `/api/chat`（SSE 响应）；只有响应未正常结束就关闭连接才视为手机中断并停止上游生成。
- 网关优先复用持久化端口；冲突时重新分配。局域网地址变化后重新扫码。

HTTP 局域网链路没有传输加密，不提供公网反向代理部署方案。配对手机拥有同一个本地用户的聊天与管理权限，不是多租户系统。

## 手机聊天页

四个页面都是 React + Tailwind 应用，由 Vite 生成到 `out/phone`，网关在 `/snap/assets` 下提供静态资源：`/`（聊天）、`/snap/pair`（配对）、`/snap/models`（模型设置）、等待页（暂停 / 未就绪时返回）。

聊天页通过 `/api/*` 与网关交互：模型列表（未配置密钥的禁用）、提示词列表、会话增删改查、流式对话（SSE，含 start / delta / done / error 帧）与停止。截图通过 `/snap/api/capture` 由电脑截屏后返回 data URL；框选在手机端用本地 Cropper.js 裁剪。附件按顺序编号，可预览、删除与清空，10 秒内可撤销；一次最多 `config/product-scope.json` 的 `maxImages`（12 张）。页面每 5 秒轮询状态与会话列表：暂停、断连、权限不足显示横幅并禁用截屏；电脑快捷键产生的新对话在空闲时自动打开、阅读中提示跳转。手机最近使用的模型同步到 `/api/settings`，作为快捷键截图的默认模型。

回答渲染使用 react-markdown + remark-math + KaTeX + highlight.js，全部本地打包，无 CDN。

## 全局快捷键

`src/main/hotkeys.ts` 通过 Electron `globalShortcut` 注册（macOS / Windows 通用），绑定保存在 userData 的 `hotkeys.json`，默认 `Ctrl+Alt+X → ACM_hard`、`Ctrl+Alt+V → pattern_reasoning`。按下即截屏并按绑定提示词自动发送到默认模型；结果通过 IPC 事件在桌面窗口提示。注册冲突不阻塞其他快捷键，错误展示在窗口的快捷键列表里。

## 模型目录与协议

内置模型以 `厂商.型号` 作为内部 ID，自定义服务为 `custom-xxxxxxxx.型号`。协议由聊天层统一处理：

| 服务      | 型号系列                                             | 接口                               |
| --------- | ---------------------------------------------------- | ---------------------------------- |
| OpenAI    | GPT-6.1 Sol / GPT-6 Astra / GPT-6 Luna               | Responses                          |
| Anthropic | Claude Sonnet 5.5 / Opus 5.5 / Fable 5.1 / Haiku 5.5 | OpenAI compatible Chat Completions |
| Google    | Gemini 3.8 Flash / 3.5 Flash Lite                    | OpenAI compatibility endpoint      |
| 阿里      | Qwen 3.8 Max / 3.8 Flash / 3.7 Plus                  | DashScope compatible endpoint      |
| 字节      | Doubao Seed 2.1 Pro / Lite / Turbo                   | Ark v3                             |
| Moonshot  | Kimi K3                                              | Chat Completions                   |

这是截图对话集成，没有承诺每家原生 API 的全部思考、工具、实时音视频能力。模型有图像输入能力也不代表特定账户有访问权限。

核验日期为 2026-10-16，来源：[OpenAI](https://developers.openai.com/api/docs/models)、[Anthropic](https://platform.claude.com/docs/en/models/overview)、[Google](https://ai.google.dev/gemini-api/docs/models)、[阿里云](https://help.aliyun.com/zh/model-studio/vision-model/)、[火山方舟](https://docs.volcengine.com/docs/ark/model-list)、[Kimi](https://www.kimi.com/help/kimi-api/api-overview)。精确 ID 以 `config/providers.json` 为准。

首次初始化从环境变量或旧 `.snapsolver/` 只读导入密钥与中转地址，写入迁移结果；已有保存不覆盖。模型连接修改为同步校验 + 落盘，避免多手机同时保存导致配置丢失。自定义服务以 `custom-` 前缀 + 8 位随机十六进制值标识，按地址与模型名去重；移除服务同时清理其模型，聊天记录保留。

## 依赖与开发配置

- TypeScript 源码使用 ES module，导入路径带 `.ts` / `.tsx` 后缀；Node 22.18+ 为 `npm test` 直接执行 `src/main/*.ts`，`npm run check` 运行 `tsc --noEmit`。
- electron-vite 构建主进程与 preload 到 `out/main`、`out/preload`，桌面窗口输出 `out/renderer`；手机页面由独立 Vite 配置生成到 `out/phone`。Tailwind v4 的类扫描通过 `src/ui/globals.css` 的 `@source` 显式声明。生成文件不进入版本库。
- Electron 44.8.0 / React 19 / Vercel AI SDK 7 / Cropper.js 1.6.2。
- `SNAP_DATA_DIR`：隔离数据目录，测试使用。
- `SNAP_LEGACY_DIR`：只读的旧配置目录，默认 `.snapsolver`。
- `SNAP_PORT`：指定网关端口；显式端口被占用时显示启动错误。
- API Key 可通过目录里的 `envKey` 对应环境变量提供，首次连接配置会读取它；之后以保存到本机的设置为准。

不使用前端 CDN、外部字体、远程裁剪库或在线二维码服务。
