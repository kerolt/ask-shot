# 发布与打包

AskShot 是 **Wails v3（Go + WebView）** 应用，打包由根目录 `Makefile` 与 `scripts/release` 负责。macOS 产出 `.app`、`dmg` 与 `zip`，Windows 产出 NSIS 安装包与 `zip`。

| 平台 | 本地命令 | 产物（`build/dist/`） |
| --- | --- | --- |
| macOS（当前架构） | `make package-mac` | `AskShot-<version>-mac-<arch>.dmg` / `.zip`，以及 `AskShot.app` |
| Windows（x64） | `make package-win` | `AskShot-<version>-win-amd64-setup.exe` / `.zip`，以及解压目录 `AskShot/` |
| 任意平台（本机检查） | `make package-dir` | 未压缩的 `AskShot.app` 或 `AskShot/` |

版本号只有一个权威来源：`build/config.yml` 的 `info.version`。Makefile 读取该值后传给 `scripts/release stage`，不要在其他文件里再写一份版本号。

## 前置条件

- Go 1.27.3，默认 `CGO_ENABLED=0` + `-tags purego`。
- Node 22.18+ 与 `npm ci`（只在开发/构建阶段生成 `desktop/dist`、`web/dist`，发布包不含 Node）。
- [wails3](https://v3.wails.io/) v3.1.0：`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`。
- Windows 打包额外需要 NSIS（`makensis`）与 `cygpath`（Git Bash 自带）；GitHub `windows-latest` 已预装或由工作流安装。

## 本地打包

### macOS

```sh
make package-dir    # build/dist/AskShot.app
make package-mac    # .app + dmg + zip
```

- `.app` 由 `scripts/release stage` 组装：`Contents/MacOS/AskShot`、`Contents/Info.plist`、`Contents/Resources/icons.icns`，以及 `LICENSE`、`NOTICE`。
- 图标来自 `build/appicon.png`（1024×1024），经 `wails3 generate icons` 生成 `build/darwin/icons.icns` 与 `build/windows/icon.ico`。
- dmg 由 `wails3 tool package --format dmg` 生成：卷图标与 dmg 文件图标都用 `build/darwin/icons.icns`（与 `icon.ico`、应用图标同源），背景用 `build/darwin/dmg-background.png`（白到浅灰的中性渐变，无第三方品牌）；dmg 内包含 `AskShot.app` 和 `Applications` 链接。
- `make package-mac` 最后执行 `scripts/release verify`，断言 app 内可执行文件、两个许可证文件、`CFBundleVersion` 与 zip 内容。
- 签名是 **adhoc**（`codesign --sign -`），未公证。arm64 可执行文件必须有签名才能运行，所以不要去掉这一步。

### Windows

```sh
make package-win    # 只能在 Windows 主机运行
```

流程：

1. `make frontend vendor bindings` 生成两个 Vite 产物、cropper vendor 与 Wails bindings。
2. `wails3 generate syso` 把 `build/windows/{icon.ico,wails.exe.manifest,info.json}` 编进 exe 资源，保留 **permonitorv2** DPI 感知与版本信息。
3. `go build -ldflags "-H windowsgui"` 生成无控制台窗口的 `build/bin/AskShot.exe`。
4. `scripts/release stage` 生成 `build/dist/AskShot/`（exe + 两个许可证文件）。
5. `wails3 generate webview2bootstrapper` 准备 WebView2 安装引导，`makensis` 生成安装器；安装器同时安装两个许可证文件。
6. `scripts/release zip` 生成解压即用的 zip，`verify` 断言内容。

安装器产物命名由 `build/windows/nsis/project.nsi` 的 `OutFile` 决定：`AskShot-<version>-win-amd64-setup.exe`。

### 未签名与 Windows WebView2

- macOS 只有 adhoc 签名、未公证：首次打开需右键 →「打开」，或在「系统设置 → 隐私与安全性」里点「仍要打开」。命令行放行：`xattr -dr com.apple.quarantine /Applications/AskShot.app`。
- Windows 安装器与 exe 都没有 Authenticode 签名：SmartScreen 会提示未知发布者，点「更多信息」→「仍要运行」。企业策略可能直接拦截。
- NSIS 安装器带 WebView2 bootstrapper；Windows 10/11 通常已预装 WebView2，缺失时安装器会引导安装。
- 用户校验手段：比对 Release 页面的 SHA-256，例如 `shasum -a 256 AskShot-<version>-mac-<arch>.dmg`、`certutil -hashfile AskShot-<version>-win-amd64-setup.exe SHA256`。

## 产物校验

```sh
make check          # tsc、scripts/check.ts、go vet、go test -race
make test           # go test -race -count=1 ./...
make doctor         # 源码态无 GUI 自检
```

- `scripts/release verify` 在 `package-mac` / `package-win` 末尾自动执行，不只检查目录，还能校验 zip 内的许可证与可执行文件。
- `make doctor` 在源码态与打包态都可运行；`model` 项在未配置模型时是 warn，核心检查必须为 0 error。打包态可执行 `SNAP_DATA_DIR="$(mktemp -d)" ./build/dist/AskShot.app/Contents/MacOS/AskShot --doctor`。
- 打包产物的人工启动（窗口、托盘、快捷键、配对页）记录在 `docs/verification.md`，不作为自动化脚本。

## CI 发布流程

发布工作流：[`.github/workflows/release.yml`](../.github/workflows/release.yml)。

| job | runner | 关键步骤 |
| --- | --- | --- |
| `macos` | `macos-latest` | checkout → Go 1.27.3 → Node 22.18 → 安装 wails3 → `npm ci` → `make check` → `make test` → `make package-mac` → `make doctor` → 上传 dmg/zip |
| `windows` | `windows-latest` | checkout → Go 1.27.3 → Node 22.18 → 安装 wails3 → `npm ci` → 准备 NSIS → `make check RACE=`（Windows 无 race 依赖）→ `make package-win` → `make doctor` → 上传 setup.exe/zip |
| `release` | `ubuntu-latest` | 仅在 `refs/tags/v*` 时创建 Release，附上 dmg / zip / setup.exe |

说明：

- 外部模型调用保持 0 次；Go 测试用 `httptest` 模拟上游，只监听回环地址。
- Windows job 只做静态检查、交叉编译、打包与 doctor。
- 上传产物名带版本号与架构；`scripts/release verify` 在 CI 中已作为打包步骤的一部分执行。
- 两个 job 都是 adhoc / 未签名产物。**每次重新打包都会改变 macOS 代码签名，系统会重新要求授予屏幕录制权限**；这是当前 TCC 的主要限制。

## 接入 Developer ID 与公证

当前工作流没有配置证书，以下为接入口径，落地时再启用：

### macOS

- 需要 `Developer ID Application` 证书。在仓库 Secrets 中保存 `.p12` 的 base64（如 `MACOS_CERTIFICATE`）、密码（`MACOS_CERTIFICATE_PASSWORD`），CI 里用 `security import` 导入临时钥匙串。
- 把 `make package-mac` 的 adhoc `codesign` 替换为带 `--options runtime --timestamp` 的 Developer ID 签名；`scripts/release stage` 只负责组装，签名命令留在 Makefile，便于替换。
- 公证需要 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（或 App Store Connect API key），用 `xcrun notarytool submit --wait` 提交 zip，之后 `xcrun stapler staple` 到 `.app` 与 dmg。
- 公证要求 hardened runtime；`entitlements` 需要按真实权限补齐（屏幕录制本身由 TCC 授权，不靠 entitlement 绕过）。

### Windows

- 需要 Authenticode 证书。可用 `signtool sign /fd sha256 /tr <timestamp> /td sha256` 对 exe 与安装器签名；EV 证书通常要求硬件令牌或云签名服务，CI 更适合 Azure Trusted Signing。
- 签名顺序：先签 `AskShot.exe`，再打 NSIS，最后签安装器；zip 内使用已签名的 exe。

## 排错

| 现象 | 原因与处理 |
| --- | --- |
| `make package-mac` 报 `requires macOS` | dmg / codesign 只能在 macOS 生成；Windows 用 `package-win` |
| `make package-win` 报 `requires Windows` | NSIS、rcedit 与路径语义依赖 Windows；用 `windows-latest` runner |
| `makensis: command not found` | 安装 NSIS 并把安装目录加入 PATH；工作流已带 fallback |
| dmg 打不开 / 被 Gatekeeper 拦截 | 产物未公证；右键打开、`xattr -dr com.apple.quarantine`，或接入 Developer ID |
| 授权后仍抓不到屏 | 重新打包后 adhoc 签名变化，需要在「隐私与安全性 → 屏幕与系统音频录制」重新允许 AskShot；详见 `docs/verification.md` |
| Windows 提示缺少 WebView2 | 运行安装器内的 bootstrapper，或手动安装 Evergreen WebView2 Runtime |
| `scripts/release verify` 报缺许可证 | `stage` 时 `-licenses .` 指向了错误目录，或打包前删除了 `LICENSE` / `NOTICE` |
| 版本号不一致 | 只改 `build/config.yml` 的 `info.version`；Info.plist、NSIS、产物名都由它派生 |
