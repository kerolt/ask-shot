# 运行架构

AskShot 是 **Wails v3（单进程 Go + WebView）** 桌面应用：电脑负责截屏与模型调用，手机通过同一局域网的网页配对使用。

```mermaid
flowchart LR
  phone[手机网页 web/dist] -->|配对 cookie / HTTP / SSE| gw[internal/gateway]
  desktop[桌面窗口 desktop/] -->|Wails bindings| shell[internal/shell]
  gw --> chat[internal/chat]
  shell --> chat
  shell --> cap[internal/capture]
  chat --> cap
  chat --> db[(userData SQLite / JSON)]
  chat --> model[所选模型服务]
```

## 进程与包边界

- 入口只有 `main.go`：`internal/config` → `internal/obs` → `internal/chat` → `internal/gateway` → `internal/shell`。`main.go` 不 import Wails。
- `internal/shell` 是唯一 import `github.com/wailsapp/wails/v3` 的包；它负责应用/窗口/托盘/菜单、全局快捷键注册、剪贴板、桌面桥接与应用内更新（Wails `pkg/updater`）。
- `main.go` 在读取配置前调用 `shell.HandleUpdateHelper()`：更新 helper 子进程必须在打开 SQLite、绑定网关端口之前完成换包，否则会因端口占用提前退出。
- 其余 core 包零框架依赖，`go test -race ./...` 可以脱离桌面运行：
  - `internal/gateway`：局域网 HTTP/SSE 服务、配对与设备 cookie、暂停策略、手机静态页面与生产路由表。
  - `internal/chat`：SQLite 会话与消息、provider/prompt 存储、OpenAI 兼容流式转发（Chat Completions 与 Responses）、进行中流的取消。
  - `internal/capture`：macOS ScreenCaptureKit（purego，无 cgo）与 Windows GDI 截屏、缩放编码与自检。
  - `internal/config`：userData 与端口解析。
  - `internal/device`、`internal/hotkeys`、`internal/contracts`、`internal/msg`、`internal/obs`：配对存储、快捷键校验与持久化、桥接类型、状态文案、JSONL 日志与 doctor。
- 手机页面由 `web/`（React + Vite）构建到 `web/dist` 并 `go:embed`，网关挂在 `/snap/assets`；桌面页面由 `desktop/` 构建到 `desktop/dist` 并 `go:embed`。发布包不含 Node 运行时。

## 请求边界

- 上游模型连接只由 `internal/chat` 发起；网关监听局域网，校验 Host、Origin 与设备 cookie。
- 二维码携带高熵短期凭证，放在 URL fragment；配对后移除 fragment，只保存 HttpOnly / SameSite=Strict cookie（`snap_device`）。配对尝试限速，最多 8 台设备。
- 服务器只持久化设备 token 的哈希；撤销设备会销毁对应连接。
- 暂停访问断开手机通道，聊天 API 返回 423 与等待页，但**不中断已开始的生成**；停止生成由手机上的停止按钮触发。
- 聊天流式接口为 `POST /api/chat`（SSE 响应）；只有响应未正常结束就关闭连接才视为手机中断，并停止上游生成。
- 网关优先复用持久化端口，冲突时重新分配；局域网地址变化后重新扫码。

HTTP 局域网链路没有传输加密，不提供公网反向代理部署方案。配对手机拥有同一个本地用户的聊天与管理权限，不是多租户系统。

## 手机页面

四个页面（聊天 `/`、配对 `/snap/pair`、模型设置 `/snap/models`、等待页）都是 React + Tailwind 应用，构建到 `web/dist`，网关在 `/snap/assets` 下提供静态资源。

聊天页通过 `/api/*` 与网关交互：模型列表（未配置密钥的禁用）、提示词列表、会话增删改查、流式对话（SSE，含 start / delta / done / error 帧）与停止。截图通过 `/snap/api/capture` 由电脑截屏后返回 data URL；框选在手机端用本地 Cropper.js 裁剪。附件按顺序编号，可预览、删除与清空，10 秒内可撤销；一次最多 `config/product-scope.json` 的 `maxImages`（12 张）。

页面每 5 秒轮询状态与会话列表：暂停、断连、权限不足显示横幅并禁用截屏；电脑快捷键产生的新对话在空闲时自动打开、阅读中提示跳转；追加到当前对话的消息也在同一轮询里刷新。当前打开的对话通过 `/api/current-conversation` 上报，快捷键截图追加到该对话；手机最近使用的模型同步到 `/api/settings`，作为快捷键截图的默认模型。

回答渲染使用 react-markdown + remark-math + KaTeX + highlight.js，全部本地打包，无 CDN。

## 桌面窗口与桥接

`desktop/` 是 React 应用，通过 `internal/shell` 生成的 Wails bindings 调用 `window.snap.*`（`desktop/src/bridge.ts`）。图片字节不经过桌面桥：截屏结果只传文本与错误布尔值。

桌面窗口承载：连接地址与六位连接码、局域网地址选择、配对二维码、已配对设备、截屏权限与「检查截屏」、提示词增删改、快捷键录制与绑定、暂停/预览/退出。窗口关闭后驻留菜单栏 / 托盘。

## 聊天与模型

- 会话与消息存在 userData `chat/chat.db`（SQLite，`modernc.org/sqlite`，无 cgo）。
- 模型连接存在 userData `providers/providers.json`：内置 provider 的密钥与基础地址 + 用户自定义 OpenAI 兼容服务。自定义服务以 `custom-` 前缀 + 8 位随机十六进制值标识，按地址与模型名去重；移除服务同时清理其模型，聊天记录保留。
- 保存连接时同步校验并落盘，避免多手机同时保存导致配置丢失；接口不返回密钥。
- 内置目录只保留 DeepSeek（`deepseek-chat` / `deepseek-reasoner`，2026-10-25 核验，来源 [DeepSeek API Docs](https://api-docs.deepseek.com/)）。其余服务在手机「模型设置」页以自定义服务接入，可选 Chat Completions 或 Responses 协议。
- 这是截图对话集成，没有承诺每家原生 API 的全部思考、工具、实时音视频能力；型号与账户权限以服务端为准。
- 提示词分两层：`config/prompts.json` 是只读内置种子（9 条），自定义提示词存在 userData `prompts.json`（`custom-xxxxxxxx` 前缀，名称 60 / 说明 200 / 内容 8000 字符上限），启动时合并；删除被快捷键引用的提示词会被拒绝。

## 截屏与快捷键

- macOS 通过 purego 绑定 CoreGraphics 与 ScreenCaptureKit，物理像素来自 `CGDisplayModeGetPixelWidth/Height`；Windows 使用 GDI。编码后最长边 2560、JPEG 质量 92，单张 data URL 上限 12 MB。
- 全局快捷键由 `internal/shell` 注册到 Wails 的 `GlobalShortcut`，绑定保存在 userData `hotkeys.json`；默认 `Ctrl+Alt+X → ACM 困难题`、`Ctrl+Alt+V → 图形推理`。
- 按下快捷键即截屏，按绑定提示词发送到默认模型，问答追加到手机当前打开的对话（手机未打开任何对话时新建）。注册冲突不阻塞其他快捷键，错误展示在桌面窗口。

## 数据目录与环境变量

userData 布局在 macOS 为 `~/Library/Application Support/AskShot/`，Windows 为 `%APPDATA%/AskShot/`：

```
chat/chat.db  providers/providers.json  prompts/prompts.json
devices.json  network.json  settings.json  hotkeys.json  logs/
```

- `SNAP_DATA_DIR`：指定隔离数据目录（测试与多实例）。
- `SNAP_PORT`：指定网关端口；显式端口被占用时显示启动错误。
- 不读取其他环境变量，也不从旧版目录或旧配置文件导入任何数据。

## 校验与发布

- `make check`：bindings + 两个前端的 `tsc` + 根 `tsc`（`scripts/`）+ `scripts/check.ts` + `go vet` + `go test -race`。
- `make test`：`go test -race -count=1 ./...`，不复用测试缓存。
- `make doctor`：无 GUI 的 11 项自检，源码态与打包态都可运行。
- 打包由 `Makefile` + `scripts/release` + `build/` 负责；版本唯一来源是 `build/config.yml`，构建时通过 `-X main.version` 注入。macOS 产出 `.app` + dmg + zip，Windows 产出 NSIS + zip + 裸 exe，两者都带 `LICENSE` 与 `NOTICE`；macOS zip 与 Windows 裸 exe 同时是应用内更新资产，`SHA256SUMS` 覆盖这两个文件。详见 [releasing.md](releasing.md)。

## 来源

本项目衍生自 [Snap-Solver](https://github.com/Zippland/Snap-Solver)（Apache-2.0）。上游版权、归属与修改说明见 `NOTICE`。
