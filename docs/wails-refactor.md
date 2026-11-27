# Wails 重构方案（Electron → Wails v3）

本文是 AskShot 从 Electron 迁移到 Wails v3 的唯一施工依据。文中的技术结论都已在真机上验证过（macOS 27.2.1 / Apple M4，Go 1.27.3，wails3 v3.1.0），验证过程与原始探针代码见 `.runtime/capture-spike/`（已 gitignore，不入库）。

## 0. 已验证的前提

| 结论 | 证据 |
| --- | --- |
| macOS 可完全不用 cgo 构建 Wails 应用 | `CGO_ENABLED=0 wails3 package` + `WAILS_PUREGO=1`（或 `-tags purego`）打包成功；窗口、托盘、全局快捷键、对话框、通知均可用；二进制只链 libSystem / CoreFoundation / Security |
| Windows 天然不需要 cgo | Wails v3 的 Windows 后端 0 个 cgo 文件；macOS 上可交叉编译出 win/amd64、win/arm64 可执行文件 |
| 截屏走 ScreenCaptureKit（纯 Go）可拿到原生像素 | 与 Apple `screencapture` 逐像素对比 MAD≈0.16/255；2940×1912 @ 160~240ms |
| 老 CoreGraphics 截屏路径不可依赖 | `CGDisplayCreateImage*` 在 macOS 15.0 被标 `obsoleted`（SDK 编译期即报错）；`CGDisplayPixelsWide/High` 头文件无 deprecation 标记却在 27 上返回**点数**，任何据此算尺寸的实现都会静默掉一半分辨率 |
| 托盘与全局快捷键在纯 Go 后端可用 | 托盘图标+文字出现在菜单栏；`CmdOrCtrl+Shift+9` 注册成功（Carbon） |
| TCC 是真正的坑 | 以 `.app` 首次运行时 `SCStreamErrorUserDeclined(-3801)`；授权后在**同一进程内**即可用（无需重启）；**adhoc 签名每次重新打包都会丢授权** |

以上事实决定了本文的三条铁律：

1. **尺寸只信权威来源**：macOS 用 `CGDisplayModeGetPixelWidth/Height`，Windows 用 per-monitor DPI aware 下的 `GetMonitorInfo.rcMonitor`。绝不从"点"或"虚拟化坐标"推像素。
2. **纯 Go 优先**：默认 `CGO_ENABLED=0` + `-tags purego`；所有第三方依赖必须 cgo-free（SQLite 用 `modernc.org/sqlite`）。
3. **降级必须可观测**：任何"静默退化/静默黑图"都要在日志里变成一条显式记录（见 §8）。

## 1. 目标与非目标

**目标**

- 单进程 Go 应用，macOS + Windows 出签名安装包，体积从 366 MB 降到 ~15 MB，空闲内存从数百 MB 降到 ~130 MB（含 WebView 宿主）。
- 桌面窗口 UI、手机网页 UI、聊天协议、配对协议、数据目录**对用户保持完全兼容**：老用户升级后配置、对话、快捷键、已配对设备都不丢。
- 删除 Node 运行时与 Vercel AI SDK，聊天流式转发由 Go 实现（本项目只用 `textStream`，无工具调用，约 500 行）。
- 三平台（macOS 26 / macOS 27 / Windows）行为一致，且可被自动化检查覆盖。

**非目标**

- 不新增功能（不加重试策略、不改 UI 交互、不加多用户/公网能力）。
- 不做 Linux 支持（Wails 的 Linux 后端仍需要 cgo/GTK）。
- 不改手机端与服务端的 HTTP/SSE 契约（这是 `web/` 零改动的前提）。
- 不引入自动更新（后续单独评估）。

## 2. 分层与目录结构

```mermaid
flowchart TB
  subgraph desktop["desktop/（桌面窗口）"]
    dfe["React 19 + Tailwind v4<br/>通过生成的 TS 客户端调 Go"]
  end
  subgraph shell["internal/shell（唯一边界：import wails）"]
    win[窗口/托盘/菜单]
    hk[全局快捷键]
    perm[屏幕录制权限]
    bind[bound service + events]
  end
  subgraph core["core（零框架依赖，可纯 Go 测试）"]
    chat[chat<br/>会话/上游流/存储]
    gw[gateway<br/>HTTP + SSE]
    dev[device<br/>配对与凭据]
    cap[capture<br/>SCK / GDI]
    cfg[config<br/>userData/迁移]
    obs[obs<br/>日志与自检]
  end
  subgraph web["web/（手机网页，由 gateway 提供）"]
    wfe["React（chat/pair/models/unavailable）"]
  end
  dfe -->|bound service| bind
  bind --> core
  wfe -->|HTTP + SSE| gw
  gw --> chat
  chat --> cap
  chat --> dev
  shell --> cfg
  core --> obs
```

**依赖方向是硬约束**：`internal/shell` 可以 import `core`，`core` 绝不 import `internal/shell`，也不 import `github.com/wailsapp/wails`。

```
ask-shot/
├── main.go                       # 唯一入口：装配 + app.Run()
├── go.mod
├── internal/
│   ├── shell/                    # 框架层（唯一 import wails 的地方）
│   │   ├── app.go                # application.New/Options、OnShutdown、单实例
│   │   ├── window.go             # 主窗口、显示/隐藏、打开手机预览页
│   │   ├── tray.go               # 托盘菜单与状态文字
│   │   ├── hotkeys.go            # HotkeyRegistrar 的真实实现 + 事件回传
│   │   ├── permissions.go        # 屏幕录制：preflight/request/深链系统设置
│   │   ├── clipboard.go          # 复制地址/文本
│   │   └── bindings.go           # Bridge：18 个方法 + 事件（替代 preload）
│   ├── capture/                  # 跨平台抓屏（已验证）
│   │   ├── capture.go            # 平台无关入口：Monitors/NativePixelSize/Grab
│   │   ├── capture_darwin.go     # ScreenCaptureKit + CGDisplayMode
│   │   ├── capture_windows.go    # GDI BitBlt + per-monitor DPI
│   │   ├── encode.go             # ≤2560 等比缩放 + JPEG q=92 → data URL
│   │   └── selfcheck.go          # 尺寸/纯色自检（§8.7）
│   ├── gateway/
│   │   ├── server.go             # 监听、端口复用与回退、优雅关闭
│   │   ├── middleware.go         # Host/Origin 校验、设备 cookie、限速、暂停 423
│   │   ├── routes.go             # 路由表（见 §7）
│   │   ├── sse.go                # text/event-stream 写入器 + 心跳
│   │   ├── assets.go             # 提供 web/dist、cropper vendor 重定向
│   │   ├── qr.go                 # 配对二维码（URL fragment 携带凭证）
│   │   └── network.go            # 局域网 IPv4 枚举与排序
│   ├── chat/
│   │   ├── service.go            # Stream/SendCapture/Stop/History/会话管理
│   │   ├── upstream.go           # OpenAI 兼容 SSE 客户端（chat / responses）
│   │   ├── store.go              # database/sql + modernc.org/sqlite
│   │   ├── catalog.go            # config/providers.json
│   │   ├── provider_store.go     # 连接配置与迁移结果
│   │   ├── prompt_store.go       # 种子 + 自定义提示词
│   │   └── legacy_import.go      # 旧 api_keys.json / proxy_api.json 只读导入
│   ├── device/pairing.go         # token 哈希、设备列表、撤销、cookie
│   ├── hotkeys/                  # 无框架依赖
│   │   ├── accelerator.go        # 原 src/shared/accelerator.ts 的逐条移植
│   │   └── config.go             # hotkeys.json 读写与校验
│   ├── config/
│   │   ├── userdata.go           # userData 解析 + Snap-Solver→AskShot 迁移
│   │   └── scope.go              # config/product-scope.json
│   ├── contracts/                # 纯数据类型（bindings + 网关 JSON 共用）
│   ├── msg/                      # 用户可见文案集中管理（§8.9）
│   └── obs/                      # 日志、自检、诊断包（§8）
├── desktop/                      # 桌面窗口前端
│   ├── embed.go                  # package assets：//go:embed all:dist
│   ├── index.html
│   ├── vite.config.ts            # outDir: dist
│   └── src/                      # 原 src/renderer + src/ui
├── web/                          # 手机网页前端（原 src/phone）
│   ├── embed.go                  # package assets：//go:embed all:dist
│   ├── vite.config.ts            # 多入口：index/chat/pair/models/unavailable
│   └── src/
├── config/
│   ├── providers.json            # go:embed，随包发布
│   ├── prompts.json              # go:embed，只读种子
│   └── product-scope.json
├── build/                        # Wails 打包资产（windows manifest、dmg、nsis、图标）
├── scripts/                      # Go 工具：doctor、verify、release（见 §11）
└── docs/
```

> `desktop/` 与 `web/` 各自带一个 `package assets` 的 `embed.go`，直接 `//go:embed all:dist` 嵌自己的 Vite 产物，避免"构建后再拷贝目录"这一步。`dist/` 进 `.gitignore`。

## 3. 依赖规则与自动化守卫

| 规则 | 实现方式 |
| --- | --- |
| `core` 不得 import `wails` | `internal/obs/arch_test.go`：用 `go/packages` 或简单的 `go list -deps` 断言 `internal/{chat,gateway,device,capture,config,netinfo,hotkeys,contracts,msg,obs}` 的依赖里没有 `github.com/wailsapp/wails` |
| `core` 不得 import `internal/shell` | 同上，检查反向依赖 |
| 平台代码必须带 build tag | `capture_darwin.go` / `capture_windows.go`；三平台 `GOOS=darwin,windows CGO_ENABLED=0 go build ./...` 进 CI |
| 用户可见文案不得散落 | 全部经 `internal/msg`；`internal/msg/msg_test.go` 断言同一错误码文案唯一、不含实现细节（如文件路径、堆栈） |

## 4. 线程模型

Wails 的事件循环跑在主线程（AppKit / Carbon 要求），所有 `app.*` 的 UI 操作必须在主线程；截屏、HTTP、SQLite、上游请求必须在后台。

| 必须在主线程 | 必须在后台 goroutine |
| --- | --- |
| `application.New`、窗口创建/显示/隐藏/聚焦 | HTTP 监听、SSE 写入与 flush |
| 托盘、菜单、对话框、剪贴板 | ScreenCaptureKit 抓帧、缩放、JPEG 编码 |
| 全局快捷键注册/注销（Carbon） | SQLite 读写、上游模型请求 |
| 任何 `app.*` 的子管理器调用 | 文件 IO、二维码生成、网络枚举 |

两条纪律：

- 后台需要改 UI 时一律 `app.RunOnMainThread(func(){...})`，不要在 goroutine 里直接调 `app.*`。
- 主线程回调里**禁止**做截屏/HTTP/DB：Electron 时代这些是异步的，Wails 里同步做会直接卡住整个 UI。快捷键回调必须立刻 `go func(){...}()` 移交后台，并立即返回。

## 5. 三条关键链路

### 5.1 手机对话（HTTP + SSE）

```
手机 POST /api/chat  (x-snap-client: mobile, cookie 鉴权)
  → middleware：Origin/Host 校验 → 设备 cookie → 暂停则 423（已在生成的回答不中断）
  → sse.Open()：200 + text/event-stream，10s 心跳注释帧
  → chat.Stream(ctx, req, emit)
      emit {t:"start", conversationId, userMessageId}
      store.Append(user)                            # SQLite WAL
      upstream.Stream(ctx, messages, instructions)  # OpenAI 兼容
        → 逐 delta：emit {t:"delta", text} → SSE 写出 → flush
      emit {t:"done", assistantMessageId, stopped}
      store.Append(assistant)                       # 失败/中止也落已收到部分
  错误路径：
    - 上游 4xx/5xx → emit {t:"error", error:<msg 表里的用户文案>}，HTTP 语义已是 200，靠帧表达
    - 手机断开（ctx.Done）→ cancel 上游、落部分内容、日志 chat.stream.abort(reason=client)
    - 点击停止 POST /api/chat/stop → 同上，reason=user
```

### 5.2 快捷键截屏

```
Carbon 全局快捷键（主线程回调，立即返回）
  → go: capture.Grab(ctx, displayID)         # SCK，真像素
  → capture.Encode()                          # ≤2560 等比缩放 → JPEG q=92 → data URL
  → capture.SelfCheck()                       # 尺寸是否等于期望像素 + 是否纯色（§8.7）
  → chat.SendCapture(promptID, img)           # 追加到手机当前打开的会话
  → 同一个 SSE 把 delta 推给手机
  → app.Event.Emit("hotkey", {type:"ok"|"error", text})   # 桌面窗口只拿状态
```

铁律：**图片字节不经过桌面窗口的 IPC**，桌面只收状态字符串。

### 5.3 桌面窗口（bound service）

`internal/shell/bindings.go` 的 `Bridge` 方法 1:1 对应现有 18 个 IPC：

| 现有 IPC | Bridge 方法 |
| --- | --- |
| `snap:state` | `State() (StateResult, error)` |
| `snap:refresh-code` | `RefreshCode()` |
| `snap:network` | `SelectNetwork(addr string)` |
| `snap:revoke` | `Revoke(id string)` |
| `snap:pause` | `Pause(v bool)` |
| `snap:permission` | `Permission()` |
| `snap:copy-text` | `CopyText(text string)` |
| `snap:test-capture` | `TestCapture()` |
| `snap:copy` | `CopyAddress()` |
| `snap:preview` | `OpenPhonePreview()` |
| `snap:quit` | `Quit()` |
| `snap:hotkeys` / `:save` / `:remove` | `Hotkeys()` / `SaveHotkey()` / `RemoveHotkey()` |
| `snap:prompts` / `:save` / `:remove` | `Prompts()` / `SavePrompt()` / `DeletePrompt()` |
| `snap:hotkey`（事件） | `application.RegisterEvent[HotkeyEvent]("hotkey")` + `Events.On("hotkey")` |

前端在 `desktop/src/bridge.ts` 里写一层 60 行的同名包装（`window.snap.*` 保持原签名），**18 个调用点的组件一行不用改**。

## 6. 文件级映射

| 现有 | 行数 | 去向 |
| --- | --- | --- |
| `src/main/index.ts` | 416 | `internal/shell/{app,window,tray,bindings}.go` |
| `src/main/gateway.ts` | 532 | `internal/gateway/*`（见 §2） |
| `src/main/pairing.ts` | 157 | `internal/device/pairing.go` |
| `src/main/native.ts` | 114 | `internal/capture/*` + `internal/shell/permissions.go` |
| `src/main/hotkeys.ts` | 181 | `internal/hotkeys/config.go` + `internal/shell/hotkeys.go` |
| `src/main/chat/service.ts` | 336 | `internal/chat/{service,upstream}.go` |
| `src/main/chat/store.ts` | 164 | `internal/chat/store.go` |
| `src/main/chat/provider-store.ts` | 215 | `internal/chat/provider_store.go` |
| `src/main/chat/providers.ts` | 85 | `internal/chat/catalog.go` |
| `src/main/chat/prompt-store.ts` | 128 | `internal/chat/prompt_store.go` |
| `src/main/provider-config.ts` | 150 | `internal/chat/legacy_import.go` |
| `src/main/network.ts` | 16 | `internal/gateway/network.go` |
| `src/main/user-data.ts` | 41 | `internal/config/userdata.go` |
| `src/main/product-scope.ts` | 8 | `internal/config/scope.go` |
| `src/main/screen-source.ts` | 25 | 删除（SCK 后 `display_id` 问题不存在）；Windows 显示器索引回退并入 `capture_windows.go` |
| `src/shared/contracts.ts` | 177 | `internal/contracts/*.go`（字段名与 JSON tag 一字不改） |
| `src/shared/accelerator.ts` | 137 | `internal/hotkeys/accelerator.go`（逐条移植 + 同套测试） |
| `src/preload/index.ts` | 34 | 删除 → `internal/shell/bindings.go` |
| `src/renderer` + `src/ui` | ~2.2k | `desktop/src`（只换桥接层） |
| `src/phone` | ~1.1k | `web/src`（**零改动**） |
| `tests/*.ts` | 1140 | 逐文件翻译为 Go 测试（见 §10） |

## 7. 契约、数据与升级兼容

**HTTP 路由必须逐条对齐**（`web/` 零改动的前提）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| USE | `/snap/assets` | `web/dist` 静态资源 |
| GET | `/snap/vendor/cropper.js` `.css` | 从 `desktop/node_modules` 搬进 `web/vendor` |
| GET | `/snap/pair` | 配对页 |
| POST | `/snap/api/pair` | 配对（2 KB body，`x-snap-client: mobile`） |
| GET | `/snap/models` | 模型设置页 |
| GET | `/` `/chat` | 聊天页 |
| GET | `/snap/api/status` | 状态轮询（5 s） |
| POST | `/snap/api/capture` | 手机触发截屏 |
| GET | `/snap/api/providers` | 自定义服务列表 |
| POST | `/snap/api/providers/:id` | 增/改/删自定义服务 |
| GET | `/api/models` `/api/settings` `/api/prompts` | 只读配置 |
| POST | `/api/settings` | 模型设置、当前模型 |
| POST | `/api/current-conversation` | 手机上报当前对话 |
| GET | `/api/conversations` | 会话列表 |
| POST | `/api/conversations` | 新建会话 |
| DELETE | `/api/conversations/:id` | 删除会话 |
| GET | `/api/conversations/:id/messages` | 历史消息 |
| POST | `/api/chat` | SSE 对话（48 MB body 上限，图片走 data URL） |
| POST | `/api/chat/stop` | 停止生成 |

**必须保留的运行时约定**

- 环境变量：`SNAP_DATA_DIR`、`SNAP_PORT`、`SNAP_LEGACY_DIR`（现有测试依赖这些名字，不要改成 `ASKSHOT_*`）。
- userData 结构不变：`chat/chat.db`、`providers/`、`prompts/`、`settings.json`、`pairing.json`、`network.json`、`hotkeys.json`。
- SQLite schema 一字不改（两张表 + `PRAGMA journal_mode=WAL`），Go 侧用同一份 DDL `CREATE TABLE IF NOT EXISTS`。
- 端口策略不变：优先复用持久化端口；`EADDRINUSE` 时退到 `:0` 并写回配置；显式 `SNAP_PORT` 被占用则启动失败。
- 配对：二维码凭证在 URL fragment；只持久化 token 哈希；HttpOnly + SameSite=Strict cookie；最多 8 台设备；配对尝试限速。
- 截图契约不变：`data:image/jpeg;base64,...`，最长边 ≤2560，单图 <12 MB，一次最多 `maxImages`（12）。
- 提示词限额不变：名称 60 / 说明 200 / 内容 8000 字符；自定义 ID 前缀 `custom-` + 8 位十六进制。
- 默认快捷键不变：`Ctrl+Alt+X → ACM_hard`、`Ctrl+Alt+V → pattern_reasoning`。

**升级路径**：`internal/config/userdata.go` 移植现有 `migrateLegacyUserData`（`Snap-Solver → AskShot`，先复制到 `.migrating` 再改名，失败不阻塞启动），并额外支持从 Electron 的 userData 直接读取——因为 Wails 与 Electron 的 `userData` 都落在 `os.UserConfigDir()/AskShot`，路径天然一致。

## 8. 日志与自诊断

目标：用户报"截不到图 / 连不上 / 回答断了"时，只看 `logs/` 就能定位，不必要求他开 devtools（打包后 WebView 的 console 根本看不到）。

### 8.1 出口与轮转

| 出口 | 内容 | 用途 |
| --- | --- | --- |
| `<userData>/logs/app-YYYYMMDD.jsonl` | 结构化 JSON Lines，UTF-8 | 主日志，反馈时导出 |
| stderr | 人类可读单行文本 | `wails3 dev` / 终端调试 |
| 内存环形缓冲（最近 500 条） | 同结构化记录 | 导出诊断包时即时取用，崩溃也可捞 |
| `<userData>/logs/doctor-<ts>.txt` | 自检报告 | 见 §8.7 |

- 单文件满 **5 MB** 轮转，保留最近 **7 天**、最多 **10** 个文件；启动时清理过期文件。
- 级别：`SNAP_LOG_LEVEL=debug|info|warn|error`，默认 `info`；桌面窗口的"高级"折叠里有"记录调试日志"开关（写进 `settings.json` 的 `debugLog`）。
- 每条记录必带：`ts`(RFC3339 毫秒) `level` `comp` `event` `msg` `pid` `seq` `gover`。

### 8.2 字段规范

```jsonc
{"ts":"2026-11-27T10:33:47.691+08:00","level":"info","seq":1042,"pid":63557,
 "comp":"capture","event":"capture.done","msg":"抓图完成",
 "display":"1","want_w":2940,"want_h":1912,"got_w":2940,"got_h":1912,
 "dur_ms":167,"enc_ms":38,"jpeg_bytes":412233,"trace":"hk-7f3a"}
```

字段命名固定为 `snake_case`；时间一律毫秒整数（`dur_ms`、`ttfb_ms`）；错误统一 `err`（字符串）+ `err_kind`（枚举：`permission`/`network`/`upstream`/`db`/`io`/`internal`）+ `err_code`（`internal/msg` 里的稳定码，便于让用户报"错误码 E-CAP-002"）。

### 8.3 必须打的日志点（按模块）

| comp | event | 级别 | 关键字段 | 说明 |
| --- | --- | --- | --- | --- |
| `app` | `app.start` | info | `version` `os` `arch` `purego` `userdata` `debug_log` | 每次启动第一条 |
| `app` | `app.shutdown` | info | `uptime_ms` `reason`（`tray`/`window`/`signal`/`panic`） | 退出原因 |
| `app` | `app.panic` | error | `stack` `goroutine` | 接 `Options.PanicHandler` + 顶层 `recover` |
| `app` | `app.instance.second` | info | — | 第二个实例被挡下 |
| `cfg` | `cfg.migrate` | info/warn | `from` `to` `ok` | 旧目录迁移结果（失败也要记，不能静默） |
| `cfg` | `cfg.load` | debug | `files` `port` | 读到的配置文件清单 |
| `db` | `db.open` | info | `path` `journal_mode` `schema_version` `dur_ms` | 打开 SQLite |
| `db` | `db.slow` | warn | `op` `dur_ms` `rows` | >100 ms 的查询 |
| `db` | `db.error` | error | `op` `err` `err_kind=db` | 写失败、磁盘满等 |
| `gw` | `gw.listen` | info | `port` `fallback` `ifaces` | `fallback=true` 表示复用的端口被占，已退到随机端口 |
| `gw` | `gw.auth.fail` | warn | `reason`（`no_cookie`/`bad_token`/`origin`/`host`） `ip` | **不记 token** |
| `gw` | `gw.device.pair` | info | `device_id`（前 8 位） `total` `ip` | 新设备配对成功 |
| `gw` | `gw.device.revoke` | info | `device_id` `total` | 撤销 |
| `gw` | `gw.paused` | info | `paused` | 暂停手机访问开关 |
| `gw` | `gw.request.slow` | warn | `method` `path` `status` `dur_ms` | >2 s 的非 SSE 请求 |
| `sse` | `sse.open` | debug | `trace` `path` `device_id` | |
| `sse` | `sse.close` | info | `trace` `dur_ms` `frames` `bytes` | 关闭时带帧数，对比 `chat.stream.*` 可判断是不是代理层截断 |
| `chat` | `chat.stream.start` | info | `trace` `conv` `model` `images` `chars` | 每次生成 |
| `chat` | `upstream.request` | debug | `trace` `api_type`（`chat`/`responses`） `base_host` | **只记 host**，不记 URL 查询串与 header |
| `chat` | `upstream.first_byte` | info | `trace` `ttfb_ms` | 用户体感最直接的一项；>8000 ms 追加 warn |
| `chat` | `chat.stream.done` | info | `trace` `dur_ms` `deltas` `chars` `stopped` | |
| `chat` | `chat.stream.abort` | info | `trace` `reason`（`client`/`user`/`timeout`/`quit`） `chars` | |
| `chat` | `chat.stream.error` | error | `trace` `err` `err_kind=upstream` `status` | 上游 4xx/5xx；`body` 只记前 200 字节并脱敏 |
| `chat` | `chat.capture.append` | info | `trace` `conv` `display` `appended` | 快捷键截图是新建对话还是追加 |
| `perm` | `perm.state` | info | `screen_recording`（`granted`/`denied`/`undetermined`） | 启动与每次截屏前 |
| `perm` | `perm.request` | info | `result` | 触发系统授权后的结果 |
| `perm` | `perm.denied_hint` | warn | `platform` | 提示用户去系统设置的文案路径 |
| `cap` | `cap.displays` | info | `count` `detail`（id/点/像素/scale） | 枚举结果，专门用来抓"点数当像素" |
| `cap` | `cap.done` | info | 见 §8.2 示例 | |
| `cap` | `cap.degraded` | **warn** | `want_w` `got_w` `cg_pixels_w` `mode_pixel_w` | **尺寸与真实像素不符时必须打这条**（本次 macOS 27 的坑就是靠它发现） |
| `cap` | `cap.blank` | **error** | `sigma` `dur_ms` | 抓到的图近似纯色（未授权/锁屏/受保护内容） |
| `cap` | `cap.slow` | warn | `dur_ms` | >1500 ms |
| `cap` | `cap.error` | error | `err` `err_kind`（`permission`/`platform`/`internal`） | 含 `SCStreamError*` 原始码 |
| `hk` | `hk.register` | info/warn | `accel` `ok` `err` | 冲突不阻塞其他快捷键（与现行行为一致） |
| `hk` | `hk.fired` | info | `accel` `prompt` `trace` | 按键触发，trace 串起后续 chat 日志 |
| `hk` | `hk.config` | debug | `bindings` `count` | |
| `prov` | `prov.save` | info | `id` `custom` `models` `has_key` | **只记 has_key 布尔，不记密钥** |
| `prov` | `prov.resolve.fail` | warn | `model` `reason` | 模型不存在/未配置 |
| `prompt` | `prompt.save` / `prompt.delete` | info | `id` `custom` `referenced_by` | 删除被快捷键引用的提示词应被拒绝并记录 |
| `tray` | `tray.create` | info | `ok` | 托盘创建结果 |
| `ui` | `ui.error` | error | `where` `err` `stack` | 前端上报（§8.6） |

### 8.4 脱敏（硬性）

**永不写入日志**：API Key、设备 token / 配对码 / cookie、`Authorization` 头、请求/响应原始 body（除 `chat.stream.error` 允许前 200 字节且经脱敏）、对话正文与图片字节、用户输入的提示词内容。

**允许记录**：设备 ID 前 8 位、上游 `base_host`（不带路径与查询串）、模型 ID、像素尺寸、字节数、字数、耗时、错误码。

实现方式：`obs` 包提供 `obs.Redact(string) string`（正则替换 `{API_KEY_...}`、`sk-[A-Za-z0-9]{8,}`、`Bearer .*`、`data:image/...;base64,[^"]{32,}`），并且**禁止直接打印 struct**（`fields` 只接受显式白名单键名的 kv），CI 里用 `internal/obs/redact_test.go` 覆盖。

### 8.5 前端日志接入

`desktop/` 与 `web/` 各有一个 `report.ts`：

```ts
// 桌面：走 bound service，落同一个文件
await Bridge.Log({ level: "error", event: "ui.error", where: "PromptSection.save", message: String(err) });
```

```ts
// 手机页：POST /api/client-log（限速 20 条/分钟，body ≤4 KB，服务端按 gw.client_log 记录）
```

另加 `window.onerror` / `unhandledrejection` 自动上报（同样限速），这样打包后前端炸了也有痕迹。

### 8.6 启动自检（doctor）

每次启动跑一遍轻量自检（结果进日志 + 桌面窗口"高级"里的体检小节），并额外提供无 GUI 入口：

```bash
AskShot --doctor            # 或用 scripts/doctor 调用同一套代码
```

| 检查项 | 失败含义 | 级别 |
| --- | --- | --- |
| userData 可写 | 权限/磁盘 | error |
| SQLite 打开 + 写一次探针行 | 数据库损坏/锁 | error |
| 屏幕录制权限 | 未授权 | warn + 引导文案 |
| 显示器枚举 + `NativePixelSize` vs SCK 实抓尺寸 | 静默降级（§0 铁律 3） | **error** |
| 抓一帧并检查灰度标准差 | 黑图（TCC/锁屏/受保护内容） | error |
| 网关端口可用性 | 端口被占 | warn |
| 局域网地址枚举 | 无网络 | warn |
| 是否已配置可用模型 | 首次使用未配置 | info |
| 托盘/快捷键可注册 | 冲突 | warn |

报告同时写 `<userData>/logs/doctor-<ts>.txt`，格式是"检查项 / 结果 / 建议动作"，用户可直接截图发给你。

### 8.7 诊断包导出

托盘菜单与桌面窗口各一个"导出诊断包"，生成 `AskShot-diagnostics-<ts>.zip`：

- `logs/app-*.jsonl`（最近 3 天）
- `doctor-<ts>.txt`
- `system.json`：OS 版本、架构、是否 purego、Wails 版本、Go 版本、语言
- `settings-summary.json`：**只有元信息**——端口、是否暂停、设备数与最近连接时间、provider 数量与 `has_key`、模型 ID、快捷键绑定、提示词数量、对话总数
- 明确不含：任何密钥、token、cookie、对话正文、图片

### 8.8 panic 与崩溃

- `application.Options.PanicHandler` → 记 `app.panic`（含堆栈）→ 桌面窗口显示可复制的错误摘要 → 不静默退出。
- 每个后台 goroutine 入口统一用 `obs.Go(name, fn)` 包裹（内部 `recover` + 记 `app.panic`），避免单个 goroutine panic 直接带走进程。
- `go build` 保留符号（`-trimpath` 可以，但不加 `-s -w` 到调试包）；发布包可 strip，但诊断包里放 `system.json` 说明版本以便符号化。

### 8.9 用户可见文案集中管理

`internal/msg/msg.go` 定义 `Code → 文案`：

```go
const (
    ErrCapPermission = "E-CAP-001" // 屏幕录制权限未授予
    ErrCapBlank      = "E-CAP-002" // 抓到的画面为空（锁屏/受保护内容/HDR）
    ErrUpstreamAuth  = "E-UP-001"  // 上游返回 401/403
    ErrUpstreamQuota = "E-UP-002"  // 402/429
    ...
)
```

日志里记 `err_code`，UI 里显示对应中文文案（现文案逐条搬过来，不重写），用户报错时只要说错误码。`msg_test.go` 保证码唯一、无内部细节。

## 9. 启动与退出

```go
func main() {
    obs.Init()                                  // 1. 日志先就位（其它模块的错误才有地方写）
    cfg := config.Load()                        // 2. userData + 迁移 + 环境变量
    logStartup(cfg)                             //    app.start
    store := chat.OpenStore(cfg)                // 3. SQLite（db.open）
    chatSvc := chat.New(cfg, store)             //    加载 provider / prompt
    gw := gateway.New(cfg, chatSvc, webAssets)  // 4. 只构造，不监听

    app := application.New(application.Options{
        Name:        "AskShot",
        Assets:      application.AssetOptions{Handler: application.AssetFileServerFS(desktopAssets.FS)},
        Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false}, // 关窗进托盘
        PanicHandler: obs.PanicHandler,
        ShouldQuit:  func() bool { return gw.ActiveStreams() == 0 || bridge.ConfirmQuit() },
        OnShutdown:  func() { gw.Shutdown(ctx); chatSvc.Close(); obs.Flush() },
    })
    bridge := shell.NewBridge(app, cfg, chatSvc, gw)
    app.Bind(bridge)                            // 5. 必须在 Run 之前
    app.Window.NewWithOptions(...)              // 6. URL: "/"

    // 7. ApplicationStarted 之后：网关监听 → 托盘 → 恢复快捷键 → doctor
    if err := app.Run(); err != nil { obs.Error("app", "app.run_fail", "err", err); }
}
```

顺序上只有三条硬约束：日志先于一切；`Bind`/窗口早于 `Run`；托盘与快捷键在事件循环起来之后再注册。

退出顺序反向：注销快捷键 → 停网关（等在途请求 2 s）→ cancel 所有流 → 关 DB → `obs.Flush()`。

## 10. 测试分层与 CI

| 层 | 内容 |
| --- | --- |
| Go 单元 | `capture`（缩放/JPEG/尺寸断言）、`chat`（`httptest` 假上游验 delta 顺序、abort、错误映射）、`gateway`（鉴权/Origin/限速/端口回退/SSE 帧格式）、`store`（schema 迁移）、`hotkeys`（accelerator 全表） |
| 契约翻译 | `tests/*.ts` 1140 行逐文件翻译：`gateway.test`→`gateway/*_test.go`，`pairing.test`→`device/`，`provider-store.test`→`chat/`，`accelerator.test`→`hotkeys/`，`user-data.test`→`config/`，`prompt-store.test`→`chat/`；`screen-source.test` 随功能删除而废弃 |
| 手机 E2E | 保留 Playwright `tests/ui`，仍需一个 mock 模型服务（现有 Node mock 可继续用，网关只认 HTTP） |
| 桌面 E2E | ① Go 层：启动 → 断言 `gw.listen` → `/snap/pair` 200 → doctor 全绿；② 前端：用 `desktop/` 的浏览器模式 + bindings 打桩跑 Playwright；③ 真机人工核对截图 |
| 跨版本 | `scripts/doctor` 进 CI：`macos-26`、`macos-27`、`windows-latest` 三个 job 各跑一次，输出做快照断言（专门抓"点数当像素"这类静默退化） |
| 分层守卫 | `internal/obs/arch_test.go`（§3） |

环境耦合问题顺手修掉：现有 `provider-config.test.ts:142` 在导出 `DEEPSEEK_API_KEY` 的 shell 里会失败（env 优先于 legacy 导入）。Go 侧改为显式注入 `LookupEnv` 依赖，测试不再受外部环境污染。

## 11. 构建与发布

```bash
# 日常开发
WAILS_PUREGO=1 wails3 dev         # 前端 Vite HMR + Go 重编译

# 发布（macOS，本机）
WAILS_PUREGO=1 CGO_ENABLED=0 wails3 package      # → build/bin/AskShot.app + dmg
# 发布（Windows，Windows 宿主）
wails3 package GOOS=windows                      # → NSIS 安装包（含 WebView2 bootstrapper）
```

- macOS：Developer ID 签名 + 公证；**adhoc 签名会让每次重打包丢掉屏幕录制授权**（本次实测），发布前必须解决。
- Windows：`build/windows/wails.exe.manifest` 里的 `dpiAwareness=permonitorv2` 不能丢（截屏物理像素的前提）；exe 必须是 GUI 子系统（`wails3 package` 会处理，裸 `go build` 出来的是 console）。
- 体积预期：macOS .app ≈11 MB、dmg ≈3 MB；Windows exe ≈15 MB（含 WebView2 bootstrapper 另计）。
- 许可证：`LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md` 必须进包；新增 Go 依赖需补第三方声明。
- 待同步更新的文档：`docs/architecture.md`（Electron 版，切换后重写）、`docs/releasing.md`（electron-builder → wails3）、`docs/beginner-tutorial.md`（npm 命令 → wails3 命令）、根 `AGENTS.md` 的"Commands / Implementation"两节。

## 12. 五阶段迁移计划

每个阶段结束时仓库必须**可构建、可运行、可回退**。

| 阶段 | 范围 | 验收标准 | 估时 |
| --- | --- | --- | --- |
| **P0 骨架** | `main.go`、主窗口、`Bridge` 空实现、`obs` 日志与 `--doctor`、`web/` 静态资源由 gateway 提供（先复用现成产物） | 桌面窗口能开；手机连上能看到配对页；`app.start`/`gw.listen`/`doctor` 日志齐全；三条分层守卫测试通过 | 3 天 |
| **P1 网关 + 设备** | express → net/http 全路由、配对/撤销/限速/暂停、SSE 骨架、二维码 | `tests/ui` 的配对与状态轮询跑通；`gw.*` 日志可解释每次请求 | 4~5 天 |
| **P2 聊天运行时** | SQLite + provider/prompt + `upstream.go` + `/api/chat` 全链路 | 手机发消息拿到流式回复并落库；`chat.stream.*` 能看出 TTFB、delta 数、abort 原因；旧库可直接打开 | 5~6 天 |
| **P3 截屏 + 交互** | `capture`（已验证）+ 快捷键 + 托盘 + 权限引导 + `SendCapture` | 按快捷键 → 手机收到图与回复；`cap.degraded`/`cap.blank` 能覆盖异常；Windows 真机截一张图 | 4~5 天 |
| **P4 打包发布** | dmg/NSIS + 签名公证 + CI 矩阵 + 升级迁移验收 | macOS 26/27 与 Windows 三台真机各装一次；老用户数据（对话/设备/快捷键）无损；doctor 全绿 | 3~4 天 |

合计 **19~23 人天**。

## 13. 风险与对策

| 风险 | 对策 |
| --- | --- |
| WKWebView / WebView2 与 Chromium 的渲染差异（Tailwind v4、cropperjs） | P0 就把 `desktop/` 搬进 Wails 跑，别留到最后；`web/` 不受影响 |
| purego 后端为 experimental | CI 双 tag 编译（`purego` 与默认 cgo）；`core` 零 wails 依赖，可随时切回 cgo |
| adhoc 签名导致 TCC 反复失效 | P4 前确定 Developer ID；首启引导 + 系统设置深链 + `perm.*` 日志 |
| 静默降级（点数当像素） | 铁律 1 + `cap.degraded` 告警 + doctor 断言 |
| Windows GDI 在 HDR 屏偏灰 | 先上 GDI；`cap.degraded`/用户反馈触发再评估 DXGI Desktop Duplication |
| 上游行为差异（重试/超时/错误码） | `upstream.go` 显式定：连接超时 30 s、首字节超时 60 s、SSE 心跳注释帧；错误映射表见 `internal/msg` |
| WebView2 未安装 | NSIS 内置 bootstrapper；启动失败写 `app.start_fail` 并给出下载引导 |
| 端口占用 / 多网卡 / 休眠唤醒后 SCK 失效 | 沿用现有端口策略；只做一次性抓帧；抓图失败自动重试一次并记 `cap.error` |
