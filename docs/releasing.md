# 发布与打包

AskShot 是 **Wails v3（Go + WebView）** 应用，打包由根目录 `Makefile` 与 `scripts/release` 负责。macOS 产出 `.app`、`dmg` 与 `zip`，Windows 产出 NSIS 安装包与 `zip`。

| 平台 | 本地命令 | 产物（`build/dist/`） |
| --- | --- | --- |
| macOS（当前架构） | `make package-mac` | `AskShot-<version>-mac-<arch>.dmg` / `.zip`，以及 `AskShot.app` |
| Windows（x64） | `make package-win` | `AskShot-<version>-win-amd64-setup.exe` / `.zip`，以及解压目录 `AskShot/` |
| 任意平台（本机检查） | `make package-dir` | 未压缩的 `AskShot.app` 或 `AskShot/` |
| 应用内更新包 | 随 `package-mac` / `package-win` 产出 | macOS 的 `.zip`、Windows 裸 `AskShot-<version>-win-amd64.exe`，以及 `SHA256SUMS` |

版本号只有一个权威来源：`build/config.yml` 的 `info.version`。Makefile 读取该值后传给 `scripts/release stage`，并用 `-ldflags "-X main.version=$(VERSION)"` 写进二进制；不要在 Go 代码里再写一份版本号。发布 tag 必须是 `v<version>`，`release.yml` 会校验两者一致。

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
2. `scripts/release wininfo` 把 `build/config.yml` 的版本写进 `build/bin/windows-info.json`；`wails3 generate syso` 用它和 `build/windows/{icon.ico,wails.exe.manifest}` 生成 exe 资源，保留 **permonitorv2** DPI 感知与版本信息。`build/windows/info.json` 只是 `0.0.0` 占位模板，`scripts/check.ts` 会守住这一点。
3. `go build -ldflags "-H windowsgui -X main.version=<version>"` 生成无控制台窗口的 `build/bin/AskShot.exe`。
4. `scripts/release stage` 生成 `build/dist/AskShot/`（exe + 两个许可证文件）。
5. 复制 `build/bin/AskShot.exe` 为 `build/dist/AskShot-<version>-win-amd64.exe`，作为应用内更新资产。
6. `wails3 generate webview2bootstrapper` 准备 WebView2 安装引导；`makensis -DINFO_PRODUCTVERSION=<version>` 生成安装器，使安装包文件名、记录版本与 `build/config.yml` 一致，并同时安装两个许可证文件。
7. `scripts/release zip` 生成解压即用的 zip，`verify` 断言内容。

安装器固定为**按用户安装**（`WAILS_INSTALL_SCOPE "user"`，`$LOCALAPPDATA\Programs\AskShot`）。这是应用内更新的前提：helper 以当前用户身份替换 `AskShot.exe`，装在 `Program Files` 下会因权限失败。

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

## 应用内更新（3.0.0 起）

实现位于 `internal/shell/update.go`，使用 Wails v3 自带的 `pkg/updater`：GitHub Releases 作为更新源，`WindowNone` + 桌面 React 卡片，不打开框架自带的英文更新窗口。

- 托盘「检查更新…」与左下角「关于」都会打开同一个更新弹窗，流程为 `Check` → `DownloadAndInstall` → 用户确认后 `Restart`。弹窗里显示简介、版本与更新状态，检测到新版本时左下角才出现「更新」胶囊。
- 下载完成后先校验 `SHA256SUMS` 中的对应行，再暂存；点「重启并安装」后 helper 子进程等旧进程退出，替换 `.app` / `.exe` 并重新启动。替换失败会回滚并用旧版本启动，helper 日志在 `$TMPDIR/wails-update-<pid>.log`。
- 更新源只读 GitHub 的 latest 非预发布 release；tag 必须是 `v<version>`，客户端按 semver 只升不降。
- 更新包规则：
  - macOS：`AskShot-<version>-mac-<arch>.zip`，zip 内只能有一个顶层 `AskShot.app`（现有 zip 已满足）。
  - Windows：`AskShot-<version>-win-amd64.exe`，裸 exe；NSIS 安装器只用于首次安装。
  - `SHA256SUMS`：`sha256sum` 格式，覆盖上面两个文件。`release.yml` 在发布 job 里统一生成；本地 `make checksums` 只列出当前 `build/dist` 里已有的更新包，可预演，但**不要**把它当作发布文件上传（单平台清单会让另一平台拒绝更新）。客户端 `verifiedProvider` 强制要求 digest，缺少条目会拒绝安装。
- 发布顺序：改 `build/config.yml` → 本地 `make check` / `make package-mac`（或 `package-win`）→ 打 tag `v<version>` → CI 构建并生成 `SHA256SUMS` → GitHub Release。tag 与版本不一致时发布 job 直接失败。
- macOS 的 adhoc 签名每次构建都会变，**每次应用内更新后都需要重新允许屏幕录制**；桌面权限卡片会重新出现。接入 Developer ID 且签名稳定后，这个限制才会消失，届时才适合考虑静默自动更新。
- 已安装 2.x（Electron）的用户没有更新器，必须手动安装 3.0.0；应用内更新从第一个带 updater 的版本开始生效。
- 回滚：客户端只接受更高版本，坏版本不能靠重新发旧版回滚；只能发一个更高版本修复，或把坏版本改为 prerelease（或删除）并让用户手动装回。
- 手动兜底：更新弹窗里的「打开发布页」打开 `https://github.com/kerolt/ask-shot/releases/latest`，适用于当前平台没有更新包或安装目录不可写的情况。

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
| 应用内更新提示「没有为当前平台提供更新包」 | 该 release 缺 macOS zip 或 Windows 裸 exe；确认资产命名包含 `-mac-<arch>.zip` / `-win-amd64.exe` |
| 应用内更新校验失败 | `SHA256SUMS` 缺少对应文件名，或发布后重新上传过资产；重新生成校验文件并发新版本 |
| 应用内更新提示「所在目录不可写」 | 当前用户对 `.app` / exe 所在目录没有写权限；把 AskShot 拖到「应用程序」，或用新版安装包覆盖安装 |
| macOS 更新后截屏未授权 | adhoc 签名每次构建都会变；在「屏幕与系统音频录制」里重新允许 AskShot 并重启 |
| Windows 更新提示无法替换 | 旧版装在 `Program Files`（machine scope）；用新版安装器覆盖安装一次，之后为按用户安装 |
| 版本号不一致 | 只改 `build/config.yml` 的 `info.version`；Info.plist、NSIS、产物名都由它派生 |
