# AskShot

电脑负责截屏，手机负责对话。

在 macOS / Windows 启动桌面 App，手机连同一局域网并扫码。每次截屏添加一张图片，可以连续添加、按需框选，再把图片与问题一起发送；也可以在电脑上按全局快捷键，一键截图并按预设提示词自动提问。

![桌面连接窗口](docs/desktop.png)

> 截图为本机打包运行的 Wails v3 桌面窗口。

当前实现是 **Wails v3（单进程 Go + WebView）**：桌面窗口、局域网网关与聊天层都在同一个 Go 进程里，发布包不包含 Node 运行时。

## 源码启动

需要 Go 1.27.3、Node 22.18+ 与 [wails3 v3.1.0](https://v3.wails.io/)：

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
npm ci
make dev          # 前端产物 + bindings + Wails dev（purego）
make build        # 只生成 build/bin/AskShot
```

`make dev` 会先构建 `desktop/dist`、`web/dist` 与 Wails bindings，再以 `CGO_ENABLED=0 -tags purego` 启动桌面窗口。

## 打包

```sh
make package-dir   # 未压缩产物，便于本地检查
make package-mac   # macOS：AskShot.app + dmg + zip
make package-win   # Windows：NSIS 安装包 + zip（只能在 Windows 主机）
```

产物在 `build/dist/`。macOS 是 `AskShot-<version>-mac-<arch>.dmg` 与同名 `.zip`；Windows 是 `AskShot-<version>-win-amd64-setup.exe`、`.zip` 与裸 `AskShot-<version>-win-amd64.exe`。两个许可证文件会随 `.app` / 解压目录 / 安装器一起发布。macOS 产物为 adhoc 签名、未公证；第一次启动需要在系统设置的屏幕录制权限里允许 `AskShot`，重新打包或应用内更新后会再次要求授权。流程、签名与 TCC 细节见 [发布说明](docs/releasing.md)。

打 `v<version>` tag（必须与 `build/config.yml` 的 `info.version` 一致）会触发 `.github/workflows/release.yml`，在 macOS 与 Windows runner 上分别构建并发布 Release 附件。macOS zip 与 Windows 裸 exe 同时是应用内更新资产，发布 job 会生成 `SHA256SUMS`；3.0.0 起可在托盘「检查更新…」或左下角「关于」里打开同一个弹窗；检测到新版本时左下角会出现「更新」胶囊。

## 使用

1. 在电脑打开 App，允许屏幕录制权限；macOS 的权限名称是 **AskShot**。
2. 手机连接同一 Wi-Fi，扫描二维码，输入 6 位连接码（扫码链接免输入）。
3. 点击页面右上角的 **连接模型**，添加 API Key；之后可通过 **模型设置** 管理。也可以添加自定义 OpenAI 兼容端点、API Key 与模型名。
4. 点击 **截屏** 追加整屏图片（多屏时可选择屏幕）；**框选** 先截屏再裁剪。可以连续添加多张（每次最多 12 张）；图片按顺序编号，可翻看、删除与清空，10 秒内可撤销。
5. 可选：点 **提示词** 选一条解题风格（单选/多选/图形推理/行测/代码题等），发送时会作为系统提示词带给模型。电脑窗口「提示词」区块可新增、编辑、删除自定义提示词（内置 9 条只读），自定义项同步出现在手机选择器与快捷键绑定里。
6. 写下问题发送。回答流式显示（Markdown、公式、代码高亮），可追问、切换模型、停止生成；历史对话在左上角抽屉里。

电脑关窗后继续在菜单栏 / 托盘运行；退出 App 停止后台服务。二维码与连接码 10 分钟轮换，已配对设备不受影响。手机之间共享这台电脑的聊天记录和模型设置。局域网连接使用 HTTP，只在可信局域网使用。

## 全局快捷键

在电脑「快捷键截图」里点录制框、直接按键盘组合键即可绑定（自动识别并规范化为 Ctrl+Alt+X 这类写法）。在电脑任何界面按下快捷键，立即截屏并按绑定的提示词自动发送到「手机最近使用的模型」，截图问答会**追加到手机当前打开的对话**（手机未打开任何对话时新建，空闲时自动打开、阅读中提示跳转）。默认：

| 快捷键 | 提示词 |
| --- | --- |
| `Ctrl+Alt+X` | ACM 编程题（困难） |
| `Ctrl+Alt+V` | 图形推理题 |

在桌面窗口「快捷键截图」中可增删改绑定，支持 macOS / Windows；注册冲突会明确提示。默认模型取手机端最近一次使用的模型，尚未用过任何模型时快捷键会提示先在手机上发起一次对话。

## 聊天与模型

聊天运行层内置在 Go 进程里：`internal/chat` 负责 OpenAI 兼容流式转发（Chat Completions 与 Responses）、SQLite 会话存储与模型连接；`internal/gateway` 提供手机页面与 `/api/*`、`/snap/api/*` 契约。不依赖 Docker 或外部服务。内置目录只保留 DeepSeek 一家（deepseek-chat / deepseek-reasoner，2026-10-25 核验），其余服务在手机「模型设置」页以自定义服务接入：填写 API 基础地址、可选密钥与每行一个的模型名即可。型号、协议及来源见 [模型目录](config/providers.json) 与 [架构说明](docs/architecture.md)。具体可用性取决于账户权限。

## 数据

- 密钥、连接配置、聊天与附件保存在应用数据目录。macOS 通常为 `~/Library/Application Support/AskShot/`，Windows 为 `%APPDATA%/AskShot/`；用 `SNAP_DATA_DIR` 可以指定隔离目录。
- 截屏只发生在主动点击或快捷键时；发送后，所选图片、文字及对话上下文会交给所选模型服务。
- 手机端最近使用的模型会同步到电脑，作为快捷键截图的默认模型。

详细步骤见 [使用指南](docs/beginner-tutorial.md)。

## 开发与验证

```sh
npm run check      # scripts/check.ts：目录、版本、依赖与路由边界等静态守卫
make check         # bindings + desktop/web/根 tsc + check.ts + go vet + go test -race
make test          # go test -race -count=1 ./...
make build         # 前端 + bindings + 单测 + purego 二进制
make doctor        # 无 GUI 自检（源码或打包产物均可）
```

外部模型调用保持 0 次：Go 测试用 `httptest` 模拟上游、只监听回环地址，不访问真实账户。仓库不含测试服务器与浏览器测试执行面；打包产物由 `scripts/release verify`、`--doctor` 与人工启动验收。

验证范围、实际命令与未验证项见 [验收记录](docs/verification.md)。

## 目录结构

| 目录 | 职责 |
| --- | --- |
| `main.go` | 唯一入口：装配 core 与 `internal/shell`，不 import Wails |
| `internal/` | 纯 Go core：网关、配对、聊天、截屏、配置、快捷键、日志、自检；`internal/shell` 是唯一 import Wails 的目录 |
| `desktop/` | 桌面窗口（React + Wails bindings） |
| `web/` | 手机聊天、配对、模型设置与等待页（React，构建到 `web/dist` 后由网关提供） |
| `config/` | 模型目录与提示词种子（自定义提示词存 userData） |
| `build/` | Wails 打包元数据、图标、Info.plist、Windows manifest 与 NSIS 模板 |
| `scripts/` | `scripts/check.ts` 静态守卫与 `scripts/release` Go 打包工具 |

## 来源与开源协议

AskShot 是 [Snap-Solver](https://github.com/Zippland/Snap-Solver)（作者 Zippland）的衍生项目，与上游同为 [Apache License 2.0](LICENSE)。按协议第 4 条分发时保留完整许可证文本、上游版权与归属声明（见 [NOTICE](NOTICE)），修改说明也记录在那里。允许商业使用、修改与再分发，但需保留版权与 NOTICE 声明；上游名称与商标不在授权范围内，本项目与上游不构成官方关联。

与上游相比的主要改动：应用与仓库更名为 AskShot；桌面运行时从 Electron 迁移到 Wails v3 + Go；聊天运行层改为 Go 内置实现（OpenAI 兼容流式 + SQLite），移除 Open WebUI 与 Python / uv 依赖；新增自定义提示词与全局快捷键截图发送；补充 macOS / Windows 打包与 GitHub Actions 发布流程。
