# 发布与打包

AskShot 用 [electron-builder](https://www.electron.build/) 生成安装包，配置在仓库根目录 [`electron-builder.yml`](../electron-builder.yml)。macOS 产出 `dmg` 与 `zip`，Windows 产出 NSIS 安装包与 `zip`。当前产物**没有开发者证书签名，也未公证**：macOS 用 adhoc 签名，Windows 完全未签名，分发时系统会给出安全提示，见下文「未签名的后果」。

| 平台 | 本地命令 | 产物（`build/dist/`） |
| --- | --- | --- |
| macOS（arm64） | `npm run package:mac` | `AskShot-<version>-mac-arm64.dmg` / `.zip` |
| Windows（x64） | `npm run package:win` | `AskShot-<version>-win-x64-setup.exe` / `-win-x64.zip` |

同一份配置也会在 `npm run package:dir` 下产出未压缩目录（`build/dist/mac-arm64/AskShot.app`、`build/dist/win-unpacked/`），用于本地快速检查。

## 本地打包

前置条件：Node 22.18+（`package.json` 的 `engines`），已执行 `npm ci`。`package:mac` / `package:win` 会先跑 `npm run build`（`buildPhone()` + `electron-vite build` 生成 `out/`），再调用 electron-builder；`build/` 与 `out/` 都在 `.gitignore` 中，不要提交。

### macOS

```bash
npm run package:mac
```

- 等价于 `npm run build && electron-builder --mac --publish never`，只能在 macOS 上运行（`hdiutil`、`codesign` 需要宿主系统）。
- 图标：`resources/app-icon.png`（1024 × 1024）由 electron-builder 转换成 `Contents/Resources/icon.icns`，不需要再手写 `sips` / `iconutil`。
- 签名：`electron-builder.yml` 里 `mac.identity: "-"`，即 `codesign --sign -` 的 adhoc 签名；`hardenedRuntime: false`、`gatekeeperAssess: false`。arm64 的可执行文件必须有签名才能运行，所以不要把它改成 `null`。
- dmg 是「应用 + 应用程序文件夹」双栏布局，`dmg.contents` 在配置里。
- 默认打当前机器的架构；需要 Intel 包时：`npm run build && npx electron-builder --mac --x64 --publish never`（`--arm64 --x64` 可一次出两个架构）。

### Windows

```bash
npm run package:win
```

- 等价于 `npm run build && electron-builder --win --publish never`，**必须在 Windows 上运行**：写 EXE 图标与版本资源要调用 rcedit，macOS 上还需要额外的 wine 环境。
- 产物：`-setup.exe`（NSIS 安装包，非一键模式、可改安装目录、创建开始菜单与桌面快捷方式、卸载保留 `%APPDATA%/AskShot`）与 `.zip`（解压即用）。
- 图标：与 macOS 共用 `resources/app-icon.png`（1024 × 1024），由 electron-builder 转成含 16–256 各档的 `.ico`；可执行文件名为 `AskShot.exe`（`win.executableName`）。
- 架构默认当前机器，可用 `--x64` / `--arm64` 覆盖；electron-builder 会自行下载 NSIS 与代码签名工具（首次打包需要网络）。

### 打包内容

- `files` 是白名单：`out/**`、`config/**`、`resources/**`、`package.json`、`LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`。
- 生产依赖由 electron-builder 按 `package.json` 的 `dependencies` 自动收集，devDependencies 不会进入安装包，不需要再手工 stage + `npm ci --omit=dev`。
- `asar: true`：桌面窗口、手机页面与 `/snap/assets` 静态资源都从 `app.asar` 读取，已在打包产物上实测通过。
- `npmRebuild: false`：没有原生模块（`node:sqlite` 是 Node 内置），跳过 rebuild。

### 打包产物自检

```bash
npm run check:deps      # 生产依赖的非可选 peer 是否都在 dependencies 里
npm run test:packaged   # 把 .app 复制到仓库外启动，断言标题、网关就绪与 /snap/pair 200
```

electron-builder 只沿 `dependencies` / `optionalDependencies` 收集 `node_modules`，**`peerDependencies` 不会进包**。AI SDK 把 `zod` 声明成 peer，所以 `zod` 必须是根 `dependencies` 的显式依赖；2.0.0 就是因为漏了它，安装到 `/Applications` 后主进程直接 `ERR_MODULE_NOT_FOUND`。

`test:packaged` 会先把 `.app` 复制到仓库外（`ditto`）再启动：如果直接在 `build/dist` 里跑，Node 会沿真实目录向上解析到仓库根的 `node_modules`，把漏打的依赖掩盖掉。CI 的 macOS job 在打包后会自动跑这两个检查。

## CI 发布流程

工作流：[`.github/workflows/release.yml`](../.github/workflows/release.yml)。

1. 在主干上确认 `npm run check` 与 `npm test` 通过。
2. 同步版本号：改 `package.json` 的 `version`（`electron-builder.yml` 的 `${version}` 会取它），提交后再打标签。
3. 打标签并推送：`git tag v2.0.0 && git push origin v2.0.0`。
4. Actions 跑两个平台的 job；两个都成功后，`release` job 创建 GitHub Release，附上 dmg / zip / setup.exe，写入首开提示并按提交历史自动生成发布说明。

手动触发（Actions → Release → Run workflow）只构建并上传 artifact，不会创建 Release；版本号始终来自 `package.json`。

| job | runner | 关键步骤 |
| --- | --- | --- |
| `macos` | `macos-latest`（Apple Silicon） | checkout → setup-node 22（npm 缓存）→ `npm ci` → `npm run check` → `npm test` → `npm run package:mac` → upload-artifact（`*.dmg`、`*.zip`） |
| `windows` | `windows-latest`（x64） | checkout → setup-node 22（npm 缓存）→ `npm ci` → `npm run check` → `npm test` → `npm run package:win` → upload-artifact（`*.exe`、`*.zip`） |
| `release` | `ubuntu-latest` | 仅 `refs/tags/v*` 触发；合并下载两个 artifact，用 `softprops/action-gh-release@v2` 发布 dmg / zip / exe |

说明：

- 工作流权限为 `contents: write`，`release` job 需要它来创建 Release。
- 两个平台都先跑 `npm run check` 与 `npm test`：Windows job 同时覆盖了 Windows 上的类型检查、浏览器构建与离线单测；macOS job 在打包后再跑 `npm run test:packaged`，防止把缺依赖的包装进 Release。
- 没有安装 Playwright 浏览器：`npm run check` 只做类型检查、浏览器构建与目录校验，`npm test` 是离线单元测试，均不启动真实浏览器。
- 产物名带 `${version}` 与 `${arch}`，新增架构（例如给 macOS job 加 `--x64`）不会覆盖已有文件，`release` job 用 `artifacts/*` 通配上传。
- artifact 默认保留 90 天，可在仓库设置里调整。
- electron-builder 还会在 `build/dist/` 生成 `latest-mac.yml`、`*.blockmap` 等更新元数据；现在没有接 `electron-updater`，它们不上传 Release，接自动更新时再加。

## 未签名的后果

macOS 侧只有 adhoc 签名（`codesign --sign -`），Windows 侧完全没有 Authenticode 签名，且都没有公证。分发后系统会拦截：

### macOS

- Gatekeeper 首次打开提示「无法打开 AskShot，因为 Apple 无法检查其是否包含恶意软件」或「已损坏，无法打开」。
- 放行方式：在访达里**右键 → 打开**，确认后再打开；或在「系统设置 → 隐私与安全性」里点「仍要打开」。
- 命令行放行（从 dmg / zip 安装后）：

  ```bash
  xattr -dr com.apple.quarantine /Applications/AskShot.app
  ```

- 企业 MDM 或终端安全策略可能直接阻止未公证应用，此时只能走签名 + 公证。

### Windows

- SmartScreen 提示「Windows 已保护你的电脑」，发布者显示为「未知发布者」。
- 放行方式：点「更多信息」→「仍要运行」。
- 从浏览器/网盘下载的 zip 会带上「来自其他计算机」标记（Mark of the Web），解压后的 `AskShot.exe` 同样会触发提示；在企业环境里可能被 AppLocker / SmartScreen 策略拦截。
- 用户校验手段：比对 Release 页面的 SHA-256（本地 `certutil -hashfile AskShot-<version>-win-x64-setup.exe SHA256`）。

## 接入证书与公证

改用 electron-builder 之后，签名与公证都是配置项，不需要改脚本：

### macOS

- 需要 `Developer ID Application` 证书。CI 里把 `.p12` 以 base64 存进 secret，构建时通过环境变量交给 electron-builder：`CSC_LINK`（base64 或路径）、`CSC_KEY_PASSWORD`。
- 配置里删掉 `mac.identity: "-"`（或改成证书名），并打开 `hardenedRuntime: true`；需要 `resources/entitlements.mac.plist` 声明 `com.apple.security.cs.allow-jit` 等 Electron 需要的权限（可用 `mac.entitlements` / `mac.entitlementsInherit` 指定）。
- 公证：设置 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` 三个 secret，并在配置里加 `mac.notarize: true`（或 `notarize: { teamId }`）。electron-builder 会在签名后提交 `notarytool` 并装订票据，`dmg` / `zip` 都是公证后的产物。
- 公证要求 hardened runtime，因此上一步不能跳过；`gatekeeperAssess` 可以移除。

### Windows

- 在配置里加证书：`win.certificateFile` + `certificatePassword`（或 `CSC_LINK` + `CSC_KEY_PASSWORD`），并可设置 `signingHashAlgorithms: ["sha256"]` 与 RFC 3161 时间戳；证书也可以按主题名从钥匙串取（`win.certificateSubjectName`）。
- EV 证书通常需要硬件令牌或云签名服务；CI 里更适合用 `win.azureSignOptions`（Azure Trusted Signing）或别的云签名提供方。
- 若要发布 MSI / AppX，在 `win.target` 里追加对应 target，签名会自动应用到安装器本体。

签名与公证上线后，仍建议在 Release 说明里保留「首次打开方式」的提示，作为旧版本产物的兜底。

## 排错

| 现象 | 原因与处理 |
| --- | --- |
| `npm run package:win` 在 macOS 上失败 | Windows 打包需要 Windows（或 wine + rcedit）；用 `windows-latest` runner |
| `npm ci` 报 `Exit handler never called!` 或 `ENOTFOUND` | `package-lock.json` 里有内网镜像（如 `bnpm.byted.org`）地址；改成 `registry.npmjs.org`，或 `npm ci --replace-registry-host=always` |
| electron-builder 下载 Electron / NSIS 失败 | 网络或镜像限制；可设 `ELECTRON_MIRROR`、`ELECTRON_BUILDER_BINARIES_MIRROR` 后重试 |
| macOS 提示应用「已损坏」 | 未公证 + quarantine 属性；右键打开或 `xattr -dr com.apple.quarantine` |
| arm64 打包后应用无法启动 | `mac.identity` 被设成了 `null`，arm64 需要至少 adhoc 签名；保持 `"-"` |
| 安装后启动报 `Cannot find package 'xxx'` | 该包是某个依赖的 peer 依赖，没进安装包；加进根 `dependencies`，并用 `npm run check:deps` / `npm run test:packaged` 复验 |
| 手机页面 404 / 聊天页打不开 | 打包前没有 `out/phone`；`package:*` 已内置 `npm run build`，手动构建时先 `node scripts/build-phone.ts` |
| dmg 里没有「应用程序」快捷方式 | `dmg.contents` 被改动；恢复 `/Applications` 链接项 |
| 产物体积偏大（约 361 MB） | Electron Framework 占主要部分；`asar: true` 已压缩应用代码，剩余是运行时 |
