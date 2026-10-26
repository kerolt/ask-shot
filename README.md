# Snap-Solver

电脑负责截屏，手机负责对话。

在 macOS / Windows 启动桌面 App，手机连同一局域网并扫码。每次截屏添加一张图片，可以连续添加、按需框选，再把图片与问题一起发送；也可以在电脑上按全局快捷键，一键截图并按预设提示词自动提问。

![电脑连接窗口](artifacts/desktop.png)

[手机聊天界面](artifacts/answer.png) · [模型设置界面](artifacts/models.png)

## 源码启动

需要 Node.js 22.18+。没有 Python 或其他外部运行时依赖。

```sh
npm ci
npm run dev
```

`dev` 构建后以监视模式启动桌面 App（主进程改动自动重启，窗口改动热更新）。`npm start` 做一次完整构建后启动；`npm run build` 只生成产物到 `out/`。

## 打包 macOS 应用

```sh
npm run package:mac
```

产出 `build/dist/Snap-Solver-darwin-arm64/Snap-Solver.app`，可直接双击运行或拖到 `/Applications`。构建复用本机 Electron 缓存；缓存缺失时从 `node_modules/electron/dist` 生成。产物为 adhoc 签名，没有开发者证书与公证。第一次从访达启动时需要在系统设置的录屏权限里允许 `Snap-Solver`，然后重启 App。

## 使用

1. 在电脑打开 App，允许屏幕录制权限；macOS 开发态权限名称是 **Electron**，授权后重启。
2. 手机连接同一 Wi-Fi，扫描二维码，输入 6 位连接码（扫码链接免输入）。
3. 点击页面右上角的 **连接模型**，添加 API Key；之后可通过 **模型设置** 管理。也可以添加自定义 OpenAI 兼容端点、API Key 与模型名。旧 `.snapsolver/` 中的密钥与中转地址会在首次启动时只读导入。
4. 点击 **截屏** 追加整屏图片（多屏时可选择屏幕）；**框选** 先截屏再裁剪。可以连续添加多张（每次最多 12 张）；图片按顺序编号，可翻看、删除与清空，10 秒内可撤销。
5. 可选：点 **提示词** 选一条解题风格（单选/多选/图形推理/行测/代码题等），发送时会作为系统提示词带给模型。电脑窗口「提示词」区块可新增、编辑、删除自定义提示词（内置 9 条只读），自定义项同步出现在手机选择器与快捷键绑定里。
6. 写下问题发送。回答流式显示（Markdown、公式、代码高亮），可追问、切换模型、停止生成；历史对话在左上角抽屉里。

电脑关窗后继续在菜单栏 / 托盘运行；退出 App 停止后台服务。二维码与连接码 10 分钟轮换，已配对设备不受影响。手机之间共享这台电脑的聊天记录和模型设置。局域网连接使用 HTTP，只在可信局域网使用。

## 全局快捷键

在电脑「快捷键截图」里点录制框、直接按键盘组合键即可绑定（会自动识别并规范化为 Ctrl+Alt+X 这类写法，也可手动输入）。在电脑任何界面按下快捷键，立即截屏并按绑定的提示词自动发送到「手机最近使用的模型」，截图问答会**追加到手机当前打开的对话**（手机未打开任何对话时新建，空闲时自动打开、阅读中提示跳转）。默认：

| 快捷键 | 提示词 |
| --- | --- |
| `Ctrl+Alt+X` | ACM 编程题（困难） |
| `Ctrl+Alt+V` | 图形推理题 |

在桌面窗口「快捷键截图」中可增删改绑定，支持 macOS / Windows；注册冲突会明确提示。默认模型取手机端最近一次使用的模型，尚未用过任何模型时快捷键会提示先在手机上发起一次对话。

## 聊天与模型

聊天运行层内置在 App 里（Electron 主进程）：Vercel AI SDK 做 OpenAI 兼容流式转发，`node:sqlite` 存对话与消息，不依赖 Docker 或外部服务。内置目录只保留 DeepSeek 一家（deepseek-chat / deepseek-reasoner，2026-10-25 核验），其余服务在手机「模型设置」页以自定义服务接入：填写 API 基础地址、可选密钥与每行一个的模型名即可。型号、协议及来源见 [模型目录](config/providers.json) 和 [架构说明](docs/architecture.md)。自定义服务使用 OpenAI 兼容接口（Chat Completions 或 Responses）；具体可用性取决于账户权限。

## 数据与迁移

- 密钥、连接配置、聊天与附件保存在 Electron 应用数据目录。macOS 通常为 `~/Library/Application Support/Snap-Solver/`，Windows 为 `%APPDATA%/Snap-Solver/`。
- 截屏只发生在主动点击或快捷键时；发送后，所选图片、文字及对话上下文会交给所选模型服务。
- 旧 `.snapsolver/` 只读迁移密钥与中转地址，不删除原文件。旧版 Open WebUI 时期（v2.0 之前）的聊天记录不迁移。
- 手机端最近使用的模型会同步到电脑，作为快捷键截图的默认模型。

详细步骤见 [使用指南](docs/beginner-tutorial.md)。

## 开发与验证

```sh
npm run check      # TypeScript 类型、浏览器构建与模型目录检查
npm test           # 配对、网关、快捷键与聊天存储单元测试
npm run build      # 生成 out/（主进程、桌面窗口与手机页面）
npm run dev        # 构建并以监视模式启动
npx playwright install chromium webkit
npm run test:ui
npm run test:desktop
```

浏览器测试使用本地模拟模型服务，**不使用真实 API Key、不调用外部模型**。桌面检查使用独立数据目录。验证范围和限制见 [验收记录](docs/verification.md)。

| 目录             | 职责                                            |
| ---------------- | ----------------------------------------------- |
| `src/main/`      | Electron 主进程：生命周期、系统截屏、局域网网关、配对、全局快捷键 |
| `src/main/chat/` | 内置聊天层：AI SDK 流式转发、SQLite 会话、模型连接 |
| `src/preload/`   | 桌面窗口窄 IPC 预加载                            |
| `src/renderer/`  | 桌面窗口（React + Tailwind）                    |
| `src/phone/`     | 手机聊天、配对、模型设置与等待页（React）        |
| `src/shared/`    | 跨端类型                                        |
| `src/ui/`        | 渲染层共享 UI 基件与设计令牌                    |
| `config/`        | 模型目录与提示词种子（自定义提示词存 userData） |
| `resources/`     | 应用图标与打包静态资源                          |
| `tests/`         | 单元测试与浏览器流程（模拟模型）                |

本项目遵循仓库的 [MIT License](LICENSE)。第三方组件见 [第三方说明](THIRD_PARTY_NOTICES.md)。
