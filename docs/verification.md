# 验收记录

更新日期：2026-11-29。AskShot 是 **Wails v3 + Go 单实现**：没有 Electron、没有旧数据迁移层、没有测试服务器与浏览器 E2E。验证面只有 Go 单测、`--doctor` 与人工启动。

## 2026-11-29 顶栏、托盘图标与关于弹窗

### 实现

- 顶栏：删除主栏「连接手机」标题与说明，原地留 `h-14` 透明带，只做拖拽区；主栏内容从 `pt-5` 开始。
- 托盘图标：`SetLabel("AskShot")` 会让菜单栏显示一段文字，改成图标。两个 44×44 PNG 都由 `build/appicon.png` 生成：`internal/shell/assets/trayicon.png`（黑底透明模板图，字形四周留 6px 内边距，视觉尺寸与小图标一致；macOS 用 `SetTemplateIcon` 跟随亮暗外观）、`assets/trayicon-color.png`（彩色原图满幅，Windows 用 `SetIcon`）。Wails 会把图拉到状态栏满高，字形不内缩就会显得偏大。
- 托盘点击：macOS 不再 `AttachWindow`。之前左键点击走 `defaultClickHandler`，把窗口藏起来且菜单不可达；现在左键直接弹出菜单（打开 AskShot / 检查更新… / 退出）。Windows 保留 `AttachWindow`（左键切窗口、右键菜单）。
- 关于弹窗：左栏底部版本号文字换成 `Info` 图标；`UpdateDialog` 改为 `AboutDialog`，内容为图标 + 简介 + 版本 + 更新状态/进度/说明 + 检查更新、安装、重启、打开发布页。托盘「检查更新…」打开同一个弹窗。
- 检查更新卡在「正在检查更新」：updater 用事件在独立 goroutine 上报结果，`checkUpdate` 返回的快照可能还是 `checking`，前端又把调用返回值直接覆盖事件推来的终态，于是停在 `checking`。`checkUpdate` 现在在 `Updater.Check` 返回后同步落定终态（`settleUpdateCheck`，只在仍为 `checking` 时写入），并给 `contracts.UpdateState` 加 `revision`；前端 `applyUpdate` 只接受 `revision` 更大的快照。

### 本轮实际执行

| 命令/动作 | 结果 |
| --- | --- |
| `make check` | 通过：bindings、desktop/web/根 tsc、`scripts/check.ts`、`go vet`、`go test -race` |
| `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -tags purego ./...` | 通过（交叉编译） |
| 菜单栏图标 | 菜单栏显示扫描框字形，原有「AskShot」文字项消失 |
| 托盘左键 | 弹出菜单：打开 AskShot / 检查更新… / 退出；窗口保持可见 |
| 托盘「检查更新…」 | 窗口前置并打开关于弹窗，结局 `已是最新版本。` |
| 关于弹窗 | 简介、`v3.0.0`、更新状态、关闭/检查更新均正常；截图 `docs/desktop-about.png` |
| 连续检查三次 | 每次都落到 `已是最新版本。`，不再停在 `正在检查更新…` |
| 顶栏拖拽与双击 | CGEvent 在空白顶带按住拖 (-100, 60)：窗口 305,125 → 205,185；双击：859×739 → 1470×923 @0,33，再双击回到 205,185 |
| `make package-mac`（3.0.1） | 通过：`.app`、`dmg`、`zip`，`scripts/release verify` 输出 version 3.0.1、licenses 齐备 |
| 打包产物启动 | `build/dist/AskShot.app` 正常渲染，托盘同款图标，关于弹窗显示 `v3.0.1` 与「已是最新版本。」 |
| 发布 `v3.0.1` | release 工作流 [46233717007](https://github.com/kerolt/ask-shot/actions/runs/46233717007) 三个 job 全绿：macos（check / test / package-mac / doctor）、windows（check RACE= / package-win / doctor）、release |
| Release 资产 | dmg、mac zip、win setup exe、win zip、win 裸 exe 与 `SHA256SUMS`；清单里的两行 digest 与上传资产一致，应用内更新可直接校验 |

窗口截图 `docs/desktop.png` 为本次构建实际渲染。

### 未验收

- Windows 真机：托盘彩色图标、左键切窗口与右键菜单只在 Windows 上生效，本轮只做了交叉编译。
- Windows 真机：托盘彩色图标、左键切窗口与右键菜单只在 Windows 上生效；CI 已交叉编译与打 NSIS 包，真机运行未做。
- 更新安装链路：本轮只跑到「已是最新版本」与校验文件生成；下载、校验、换包与重启仍未真机执行。

## 2026-11-29 窗口拖拽与双击缩放

### 原因

3.0.0 换成 Wails v3 后，桌面页仍保留 Electron 的 `-webkit-app-region: drag`。Wails 的隐藏标题栏窗口只认 CSS 自定义属性 `--wails-draggable: drag`（`pkg/application` 的 drag runtime 读取计算样式后经桥回调 `wails:drag`），于是顶部既没有拖拽区，也没有被 `wails:drag:doubleclick` 分支接管的双击事件。macOS 又是 `MacTitleBarHiddenInset`，原生标题栏不可点，所以拖拽与双击缩放同时失效。

### 实现

- `desktop/src/App.tsx`：「连接手机」标题从滚动区内的 header 移到主栏顶部固定带（`h-14`、`[--wails-draggable:drag]`），主栏滚动区改为 `pt-5 pb-6`。
- `desktop/src/components/HostPanel.tsx`：侧栏品牌带同样改为 `[--wails-draggable:drag]`，与主栏顶带拼成一条 56px 的通栏拖拽区。
- 交互元素不在拖拽带内，自定义属性不会被按钮继承，点击行为不变。
- `scripts/check.ts`：新增 `no-electron-drag-region` 守卫，`desktop/src` 再出现 `-webkit-app-region` 即失败。

### 本轮实际执行

| 命令 | 结果 |
| --- | --- |
| `make check` | 通过：bindings、desktop/web/根 tsc、`scripts/check.ts`、`go vet`、`go test -race` |
| 守卫负向验证 | 临时加入含 `-webkit-app-region` 的 `desktop/src` 文件后 `node scripts/check.ts` 报错退出，删除后恢复通过 |
| `CGO_ENABLED=0 go build -tags purego -ldflags "-X main.version=3.0.0"` | 通过，隔离数据目录启动 |
| 真机窗口拖拽 | 用 CGEvent 在顶带按住拖动：主栏顶带 (1005,153) 拖 (-150,70)、侧栏品牌带 (305,223) 拖 (80,-40)，窗口左上角从 305,125 → 155,195 → 235,155，与拖动距离一致 |
| 真机双击缩放 | 同一顶带双击：窗口 859×739 @305,125 → 1470×923 @0,33（`AppleActionOnDoubleClick=Maximize` 的填充屏幕），再次双击回到 859×739 @305,125 |
| 点击不受影响 | 点击底栏「暂停手机访问」，日志出现 `gw.paused paused=true` |

截图 `docs/desktop.png` 为本次构建实际渲染（窗口截图，缩放到 1400 宽）。

### 未验收

- Windows 真机：只做了 macOS 本机验证；Windows 上窗口仍带原生标题栏，顶带拖拽与双击行为未在真机确认。
- 合成鼠标事件来自 `CGEvent`，没有用真实鼠标手势复核触控板双击（系统偏好里的双击速度与位置阈值未单独调整）。


## 2026-11-28 应用内更新（手动检查 + 就地安装）

### 实现

- `internal/shell/update.go`：Wails v3 `pkg/updater` + GitHub Releases；`verifiedProvider` 强制要求 SHA-256 digest；`WindowNone` + `update` 事件驱动桌面卡片，不开框架自带的英文窗口。
- `main.go`：`-X main.version` 注入产品版本；`--version` 输出；`run()` 首行调用 `shell.HandleUpdateHelper()`，helper 子进程在打开 SQLite、绑定网关端口之前完成换包。
- 托盘「检查更新…」与左栏底部的版本号共用同一个更新弹窗：`Check` → `DownloadAndInstall` → `Restart`；平时只显示版本号，检测到新版本才出现「更新」胶囊。macOS 安装确认会明确提示更新后需要重新允许屏幕录制。
- 发布：macOS zip（单顶层 `AskShot.app`）/ Windows 裸 exe / `SHA256SUMS`；`release.yml` 校验 tag 与 `build/config.yml` 一致；NSIS 改为 per-user 安装。

### 本轮实际执行

| 命令 | 结果 |
| --- | --- |
| `make check` | 通过：bindings、desktop/web/根 tsc、`scripts/check.ts`、`go vet`、`go test -race` |
| `make test` | 通过：`go test -race -count=1 ./...` |
| `make package-mac` | 通过：`.app`、dmg、zip；zip 内单顶层 `AskShot.app` |
| `make checksums`（仅 macOS 产物） | 通过：zip 校验和 `a49b2688…`；发布用的双平台清单由 `release.yml` 生成 |
| `build/dist/AskShot.app/Contents/MacOS/AskShot --version` | `3.0.0` |
| `SNAP_DATA_DIR=<tmp> …/AskShot --doctor` | 10 pass + 1 warn（未配置模型），0 error |
| 打包产物启动 | 日志 `update.ready version=3.0.0`；左栏底部只显示 `v3.0.0`，点版本号打开更新弹窗，截图 `docs/desktop.png` |
| `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -tags purego ./...` | 通过（交叉编译） |
| `git diff --check` | 通过 |

### 未验收

- 当前最新 release 是 `v2.0.1`，没有 `v3.0.1`，所以「检查到新版本 → 下载 → 校验 → helper 换包 → 重启」完整链路没有实际执行；`Check` 的 GitHub 响应、`SHA256SUMS` 解析与 helper 换包目前只由 updater 框架测试与本仓库单测覆盖。
- Windows 仅交叉编译；NSIS per-user 安装、裸 exe 就地替换与 SmartScreen 行为未在 Windows 真机执行。
- macOS 更新后 TCC 的「更新 → 重启 → 未授权 → 重新允许」完整链路未执行；adhoc 签名变化导致重新授权是已知限制。
- 2.0.x 手动升级到 3.0.0 未执行。

## 2026-11-28 移除 Go 测试服务器与浏览器 E2E

### 删除

- `internal/testserver/`：为手机 E2E 提供的测试网关进程与 `/__test__/*` 控制面。
- `cmd/ask-shot-testserver/`：整个 `cmd/` 目录随之删除。
- `tests/`：`fixture.ts`、`mock-provider.ts` 与 `ui/` 套件。
- `playwright.config.ts`；npm `test:ui`、`@playwright/test` 依赖；`make test-ui`；CI 的 Playwright 浏览器安装步骤。
- `.gitignore` 中的 `test-results/`、`playwright-report/`、`.test-data/`。
- 文档中的测试服务器 / E2E 与第三方依赖描述。

### 保留

- Go 单测（`internal/**/*_test.go`、`scripts/release`），外部模型仍用 `httptest` 模拟、只监听回环地址。
- 生产网关测试仍断言 `/__test__/*` 不提供服务（302 / 405）。
- `make check`、`make test`、`make doctor`、`scripts/release verify` 与人工启动验收。

### Go module 更名

- module 从 `github.com/askshot/ask-shot` 改为 `github.com/kerolt/ask-shot`：`go.mod` 与 32 个 Go 文件的 import 同步替换，`gofmt` 重新排序 import 分组。
- `make bindings` 重新生成 `desktop/src/generated`（旧路径目录被 `-clean` 清除），`desktop/src/bridge.ts` 的生成物 import 同步更新。
- `scripts/check.ts` 增加 module 路径守卫；`go build` 后 `go version -m` 显示 `path github.com/kerolt/ask-shot`。
- 与 bundle id `com.askshot.desktop`、`/snap/` 路由、`SNAP_*` 环境变量无关，这些保持不变。

### 新增守卫

`scripts/check.ts` 断言 `internal/testserver`、`cmd/ask-shot-testserver`、`playwright.config.ts` 不存在，`@playwright/test` 不在依赖中，生产网关源码不含 `__test__`。

### 本轮实际执行

| 命令 | 结果 |
| --- | --- |
| `npm ci` | 通过，217 个包；lockfile 与 `node_modules` 无 Playwright |
| `npx tsc --noEmit` | 通过（只编译 `scripts/`） |
| `make check` | 通过：bindings、desktop/web/根 tsc、`scripts/check.ts`、`go vet`、`go test -race` |
| `make test` | 通过：`go test -race -count=1 ./...` |
| `SNAP_DATA_DIR=<tmp> make doctor` | 10 pass + 1 warn（未配置模型），0 error |
| `go test -race -count=1 ./...` | 通过 |
| `GOOS=darwin CGO_ENABLED=0 go build -tags purego ./...` | 通过 |
| `GOOS=windows CGO_ENABLED=0 go build -tags purego ./...` | 通过 |
| `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -tags purego ./...` | 通过 |
| `make package-mac` | 通过：`.app` 26 MB，dmg / zip 生成，`scripts/release verify` 通过 |
| `./build/dist/AskShot.app/Contents/MacOS/AskShot --doctor` | 10 pass + 1 warn，0 error |
| `git diff --check` | 通过 |

### 打包产物

- `build/dist/AskShot.app`（26 MB）：`Contents/Resources` 内含 `LICENSE`、`NOTICE` 与 `icons.icns`；adhoc 签名、未公证。
- `build/dist/AskShot-3.0.0-mac-arm64.dmg`（14,594,421 字节），`hdiutil verify` VALID。
- `build/dist/AskShot-3.0.0-mac-arm64.zip`（15,062,592 字节），zip 内同样含两份许可证。
- `scripts/release verify` 输出 `executable: true`、`licenses: [LICENSE, NOTICE]`、`version: 3.0.0`。
- 桌面滚动条：`desktop/src/ui/globals.css` 把 WKWebView 默认滚动条收细为 8px 宽、4px 可见拇指（`hsl(var(--foreground) / 0.18)`，悬停 0.3，轨道透明）。同一窗口截图实测：旧包拇指 22 设备像素（11pt、`#767776`），新包 8 设备像素（4pt、`#cfd2d0`），打包产物已包含该样式。
- dmg 图标与背景：卷图标（`.VolumeIcon.icns`）与 dmg 文件图标（`com.apple.ResourceFork`）都是 `build/darwin/icons.icns`，与 `build/windows/icon.ico`、`.app` 内图标同源（`build/appicon.png`）；挂载后 `.background.png` 与 `build/darwin/dmg-background.png` 哈希一致，是白到浅灰的中性渐变，不含 Wails 背景或 Wails 磁盘图标。

## 2026-11-28 删除 Electron 参考实现与迁移层

### 删除的内容

- Electron 源码与资源：`src/`、`resources/`、`out/`；Electron 测试与构建配置（`electron-builder.yml`、`electron.vite.config.ts`、`vite.phone.config.ts`、旧 Node 测试与脚本）。
- 旧 workflow 与迁移施工文档 `docs/wails-refactor.md`。
- 依赖：`electron`、`electron-builder`、`electron-vite`、`ai`、`@ai-sdk/*`、`zod`、`express`、`qrcode` 与对应 `@types/*`；lockfile 重新生成。
- 图标来源统一为 `build/appicon.png`（与删除的 `resources/app-icon.png` 同一张图，哈希一致）。

### 去掉的迁移逻辑

- userData 目录整体复制迁移（Go 与 Node 两份实现及其测试）。
- 旧配置目录只读导入、环境变量密钥导入、旧中转地址导入。
- provider 存储的 `ProviderOptions`、环境变量查询注入、目录导入、目录键/环境变量键字段及其测试。
- 聊天服务与网关测试里的迁移专用字段与旧目录参数。
- `config/providers.json` 不再携带目录键/环境变量键字段。
- 迁移期的 "P1/P2/P3 / migrated / Electron contract" 注释改为描述当前实现。

### 命名收束

| 原名称 | 最终名称 |
| --- | --- |
| `scripts/check-wails.ts` | `scripts/check.ts` |
| `.github/workflows/wails-release.yml` | `.github/workflows/release.yml` |
| `make check-wails` / `test-wails` | `make check` / `test` |
| npm `check:wails` | `npm run check` |

启动自检脚本（Wails 与 Electron 各一份）已全部删除，没有改名保留、没有替代脚本；Makefile、npm scripts、CI、文档中不再有对应入口。测试服务器与 Playwright E2E 随后也整体移除，见上一节。

`scripts/check.ts` 的守卫：`src`、`out`、Electron 配置不存在；`package.json` 无 `main` 与已移除依赖；源码中无迁移标识；`scripts/` 下无启动自检脚本；生产网关无测试专用路由。

## 2026-11-27 Wails 截屏、快捷键与诊断（仍然有效）

- 截屏后端：macOS 用 purego 绑定 CoreGraphics + ScreenCaptureKit，物理像素来自 `CGDisplayModeGetPixelWidth/Height`；Windows 使用 GDI。`--doctor` 在真机枚举 2 块显示器并实抓 2940×1912。
- 桌面窗口：React + Wails bindings，`window.snap.*` 桥接保持窄接口，图片字节不经过桌面事件，只传状态文本与错误布尔值。
- 快捷键：`hotkeys.json` 保存加速键字符串，Wails `GlobalShortcut` 注册；注册冲突不阻塞其他快捷键，错误显示在窗口。
- 诊断：`--doctor` 输出 userData、SQLite、手机页面资源、屏幕权限、显示器、实抓尺寸/纯色、端口、网络、模型、快捷键、桌面会话共 11 项；诊断包导出有单元测试，断言压缩包不含密钥、bearer、cookie 与图片字段。

## 人工验收（macOS 打包产物）

在隔离数据目录启动 `build/dist/AskShot.app/Contents/MacOS/AskShot`：

- 窗口正常显示：标题 AskShot、侧栏「这台电脑 / 可以连接手机」、连接地址与六位连接码、网卡选择、截屏权限卡片、配对二维码、已配对设备 0 台、提示词 9 条、底部预览/暂停/退出。截图见 `docs/desktop.png`。
- 菜单栏出现 AskShot 与托盘项；`tray.create ok=true`。
- `/snap/pair` 返回 200，标题「连接电脑 · AskShot」。
- 两条默认快捷键注册成功（`hk.register ok=true`）；系统级按键模拟触发第一条，日志依次出现 `hk.fired` → `cap.done`（实抓 2940×1912 → 编码 2560×1665，JPEG 367 KB，138 ms 抓帧 + 201 ms 编码，无 `cap.degraded`/`cap.blank`）→ `hk.fire_fail`（未配置模型，提示先在手机上发起对话，符合预期）。
- SIGTERM 后进程退出，日志出现 `app.shutdown`，无残留进程。
- 最终源码重新打包后又启动一次：窗口与二维码正常渲染，`gw.listen`/`tray.create`/`hk.register` 日志齐全，SIGTERM 正常退出。

未做的人工动作：实体手机扫码与手机端真机聊天、桌面窗口「检查截屏」按钮点击（抓图链路已由快捷键与 doctor 覆盖）、Windows 真机操作。

## 测试边界

- 外部模型调用 **0 次**：Go 测试用 `httptest` 模拟上游并只监听回环地址。
- 不再有浏览器自动化：手机页面只做人工渲染检查与真实渲染截图，不声称做过 Chromium / WebKit 回归。
- Windows 只做交叉编译；NSIS 安装器、WebView2、真实 DPI 与 GDI 抓图由 `release.yml` 与真机验收负责，本机未验证。
- macOS 产物为 adhoc 签名、未公证；重新打包会改变签名，系统会重新要求屏幕录制权限。本轮终端已授权，未重复做「撤销授权 → 新包 → 重新授权」的完整 TCC 验收。
- 实体手机、局域网真机访问与防火墙规则未在本轮验收。

## 复现

```sh
npm ci
npx tsc --noEmit
make check
make test
SNAP_DATA_DIR="$(mktemp -d)" make doctor
go test -race -count=1 ./...
GOOS=darwin CGO_ENABLED=0 go build -tags purego ./...
GOOS=windows CGO_ENABLED=0 go build -tags purego ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -tags purego ./...
make build
make package-dir
SNAP_DATA_DIR="$(mktemp -d)" ./build/dist/AskShot.app/Contents/MacOS/AskShot --doctor
make package-mac
git diff --check
```

Windows 主机上把 `make check` / `make package-dir` / `make package-mac` 换成 `make check RACE=` / `make package-win`。打包产物的人工启动结果记录在本文件中，不由脚本自动断言。
