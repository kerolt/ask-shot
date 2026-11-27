# 验收记录

更新日期：2026-10-26。源码开发态，未公证、未发布安装包。

## 已实际验证

| 项目 | 证据与结果 |
| --- | --- |
| macOS Electron App | 窗口实际打开，聊天运行层就绪；见 `artifacts/native-check.json` |
| macOS 打包应用 | `npm run package:mac` 生成 adhoc 签名应用；独立数据目录启动后运行层就绪、屏幕权限 granted |
| 原生屏幕获取 | 系统权限 granted，获取 2560 × 1655 截图；只检查尺寸，没有向外部模型发送 |
| 关闭到托盘 | 窗口隐藏、进程保留；退出后停止后台子进程 |
| 手机网页流程 | Chromium、WebKit 的 390 × 844 与 320 × 740 触屏视口，真实 Open WebUI 0.12.2 |
| 局域网 HTTP | 2026-10-16 已通过实际网卡 IPv4 测试；2026-10-17 界面回归使用 loopback HTTP |
| 连续附件 | 连截 2 张，加 1 张框选图片；草稿未变、模型调用为 0；删除 1 张后一次提交 2 张 |
| 附件整理 | 编号、大图翻看、放大、单张删除、清空及撤销；逐字节比较模型收到的图片与当前附件，内容和顺序一致 |
| 截屏并发与失败 | 截图待完成时点击发送和 Enter 均不提交；切换到新对话后迟到截图被拒绝；失败保留原文字 |
| 手机选图与上限 | 通过实际文件选择器添加图片，超限整批拒绝，达到上限禁用追加，移除后恢复；原生草稿保存完成后刷新保留图片与文字 |
| 功能裁剪 | 可见入口与状态文字检查；旧的文件夹、生成图像和评价开关被产品策略关闭，模型连接配置保持原值；后台页面重定向，非核心写入路由返回 403 |
| 多轮与切换 | 流式输出、公式和代码显示，第二轮保留上下文并切换到另一型号 |
| 停止生成 | 点击原生停止按钮，本地模拟模型连接在完成前被关闭 |
| 历史与撤销 | 完整回答后刷新仍在；撤销设备后需重新配对 |
| 首次引导 | 没有任何密钥时可进入模型配置，截屏按钮明确禁用；Chromium / WebKit 均已验证 |
| 模型设置 | 表单按需展开，留空保存保留密钥，不回显、不额外调用模型 |
| 自定义端点与模型名 | 手机表单创建、编辑、移除自定义 OpenAI 兼容服务；原生模型选择器出现填写的模型名，请求实际使用该名称；修改模型列表会删除旧模型配置，移除后连接与模型配置都消失；自定义服务接口不返回密钥 |
| 状态与窄屏 | 320 像素宽度下常用按钮可点击且无遮挡；权限不足只禁用截屏；暂停、启动失败、断连、模型列表读取失败和恢复均已验证 |
| 刷新后的异常页面 | 423 / 503 返回可操作的等待页；恢复后回到原 URL；API 保持 JSON 响应与原错误码 |
| OpenAI Responses | 真实框架将 Chat Completions 风格图片消息转成 `input_image` 并路由到 `/responses`，通过本地模拟端点验证 |
| 配对 / 网关 | 10 项 Node 测试通过：授权、跨站阻断、产品路由裁剪、撤销、过期、限速、Unicode 输入、端口复用与冲突回退、自定义连接重排与校验 |
| Windows 依赖 | Python 3.12 / x86_64 Windows、仅二进制包解析通过；跨平台依赖锁已生成 |

## 2026-10-30 Windows 截屏取源回退

- 背景：Windows 上截屏失败时只报「暂时无法读取屏幕」，看不出是取源失败还是空帧。`desktopCapturer` 的 `display_id` 在远程桌面、部分显卡驱动与旧系统上会是空串，原实现只按它匹配显示器，匹配不到就直接抛错。
- 改动：新增 `src/main/screen-source.ts`，取源改为 `display_id` → 名称里的「Screen N」序号 → `getSources` 返回顺序三级回退；空帧时把缩略图尺寸减半重试一次；Windows 的失败文案补上锁屏 / 远程桌面 / HDR / `--disable-gpu` 的排查方向。
- 验证：`npx tsc --noEmit`、`npm run check` 通过；`npm test` 28 项通过（新增 `tests/screen-source.test.ts` 3 项，覆盖三种匹配路径）。
- 未验证：本机为 macOS，没有在真实 Windows 上跑过三级回退、减半重试与 HDR 场景；需 Windows 真机用「检查截屏」复核。

## 2026-10-26 2.0.0 启动崩溃与 2.0.1 修复

- 现象：2.0.0 安装到 `/Applications/AskShot.app` 后启动即弹「A JavaScript error occurred in the main process」，`ERR_MODULE_NOT_FOUND: Cannot find package 'zod'`，导入位置是 asar 里的 `@ai-sdk/provider-utils`。
- 根因：`zod` 是 `ai` / `@ai-sdk/*` 的 **peerDependency**，npm 7+ 会自动把它装到仓库根 `node_modules`，所以源码态与本地打包测试都正常；electron-builder 只沿 `dependencies` / `optionalDependencies` 收集 `node_modules`，peer 依赖不会进包。此前本地「验证通过」是因为 `.app` 还在仓库内，Node 沿真实目录向上解析到了仓库根的 `node_modules/zod`；装到 `/Applications` 后这个兜底消失，主进程启动即崩。
- 修复：
  - `zod` 加进根 `dependencies`（`^4.6.7`），asar 内确认包含 `node_modules/zod`（744 个文件）。
  - 新增 `scripts/check-package-deps.ts`：按 electron-builder 的收集规则遍历生产依赖，任何非可选 peer 不在 `dependencies` 里就报错；已接入 `npm run check` 与独立的 `npm run check:deps`。
  - 新增 `scripts/smoke-packaged.ts`（`npm run test:packaged`）：用 `ditto` 把 `.app` 复制到仓库外（Home 下的非隐藏目录）再启动，断言窗口标题、`snap.state().ready`、`packaged` 与 `/snap/pair` 返回 200；CI 的 macOS job 在打包后执行它。
  - 复制必须用 `ditto`：`fs.cpSync` 复制 `.app` 会破坏 bundle 元数据，Electron 起来后报 `icudtl.dat not found` 并以 SIGTRAP 退出；工作目录也不能用隐藏目录，否则 Express 的 `sendFile` 忽略 dotfile，`/snap/pair` 会 404。
- 已验证：`npm run check`、`npm test`（25 项）通过；`npm run package:dir` 后 `npm run test:packaged` 在 `~/askshot-smoke-*` 启动成功（title AskShot、ready、packaged、phonePage 200）。该冒烟脚本在修复前对同一产物确实失败，说明能拦住这类回归。
- 尚未验证：Windows 侧没有对应的打包产物启动检查（脚本仅 macOS），Windows 安装器的启动仍依赖人工验证。

## 2026-10-26 首次发版失败与修复

- 首次 tag `v2.0.0` 的 Release 在 `npm ci` 失败：macOS 与 Windows 两个 job 同一阶段退出，报 `Exit handler never called!`。用与 CI 相同的 Node 22.23.4（npm 10.9.9）在干净副本上复现，npm debug 日志显示 106 条 `resolved` 指向内网镜像 `bnpm.byted.org`（上游 lockfile 遗留），公网 runner 解析失败（`ENOTFOUND`），npm 10 把这个网络错误表现成了 `Exit handler never called!`。
- 修复：把 `package-lock.json` 中 106 条内网地址改成 `registry.npmjs.org`；CI 的 `npm ci` 加 `--replace-registry-host=always` 兜底（用改动前的旧 lockfile 实测也能装成功）。
- 同时修复：`npm test` 原来写成 `node --test tests/`，Node 22 会把目录当模块解析并报 `MODULE_NOT_FOUND`；改为 `node --test "tests/**/*.test.ts"`，Node 22.23.4 与 Node 26 都通过 25 项。
- 修复后在 Node 22.23.4 的干净副本上重跑：`npm ci`（585 个包）、`npm run check`、`npm test` 全部通过；重打 `v2.0.0` 后 macOS job 通过（dmg + zip 上传成功）。
- 第二次运行暴露 Windows 打包失败：`Icon must be at least 256x256 pixels, provided: 128x128`——`resources/app.ico` 只有 128×128，`@electron/packager` 能接受，electron-builder 不能。改为 `win.icon: resources/app-icon.png`（1024×1024，和 macOS 同一张），删除旧的 `resources/app.ico`；用 electron-builder 自带的 icon 工具实测转换出 16/24/32/48/64/128/256 共 7 档 ICO。
- 第三次运行（run 40277619248）通过：macos 打包 dmg + zip、windows 打包 NSIS 安装包 + zip（5m45s）、release job 发布（34s）。Release `v2.0.0` 已上线，附件为 `AskShot-2.0.0-mac-arm64.dmg`（137.9 MB）、`AskShot-2.0.0-mac-arm64.zip`（133.5 MB）、`AskShot-2.0.0-win-x64-setup.exe`（125.6 MB）、`AskShot-2.0.0-win-x64.zip`（162.0 MB）；Release 正文包含首开方式提示与自动生成变更说明。
- 未做的检查：Windows 安装器与 zip 未在真实 Windows 机器上双击验证（CI 只证明构建与打包成功）；本次未下载 Release 附件做二次解包校验（GitHub 下载带宽过低）。
- 运行器提示（不影响结果）：`actions/checkout@v4`、`actions/setup-node@v4`、`actions/upload-artifact@v4` 等仍以 Node 20 运行，被强制升级到 Node 24；后续可升级到 v5 后再验证一次发版。

## 2026-10-26 打包链切换到 electron-builder

- 打包从 `@electron/packager` + 手写 stage 脚本（`scripts/package-mac.ts`、`scripts/package-win.ts`）整体换成 electron-builder 26.18.0，配置集中在 `electron-builder.yml`：`files` 白名单（`out/`、`config/`、`resources/`、`package.json`、三个许可证文件）、`asar: true`、`npmRebuild: false`，生产依赖由工具按 `dependencies` 自动收集。两个旧脚本与 `@electron/packager` 依赖已删除。
- 平台产物：macOS `dmg` + `zip`，Windows `nsis` 安装包 + `zip`，`artifactName` 带版本与架构；`npm run package:dir` 只出未压缩目录用于本地检查。`package.json` 增加 `author`（electron-builder 需要）。
- 签名：`mac.identity: "-"` 走 adhoc 签名。`identity: null` 会在 arm64 上产出无法运行的应用，实测 `codesign --verify --deep --strict` 只有 adhoc 时才通过。
- 已验证（macOS arm64 本机）：`npm run package:dir` 产出 `build/dist/mac-arm64/AskShot.app`（361 MB，`CFBundleIdentifier=com.askshot.desktop`，`codesign --verify --deep --strict` 通过）；用 Playwright 启动打包产物，窗口标题 AskShot、`snap.state()` 为 `ready`、`packaged: true`、`appName: AskShot`；手机 `/snap/pair` 返回 200（标题「连接电脑 · AskShot」），`/snap/assets/chat.js` 返回 200，确认 asar 内的手机页面与静态资源可用。
- `npm run package:mac` 产出 `AskShot-2.0.0-dev-mac-arm64.dmg`（132 MB）与同名 `.zip`（127 MB）；dmg 挂载后包含 `AskShot.app` 与 `Applications` 链接，dmg 内应用签名校验通过；zip 解压出的应用再次启动，手机配对页与静态资源均 200。
- `npm run check` 通过、`npm test` 25 项通过；`electron-builder.yml` 与工作流均通过严格 YAML 解析。
- 未验证：Windows 上的 NSIS / zip 真实构建（rcedit、NSIS 下载、安装器行为）、macOS x64 产物、真实 `v*` tag 的 Release 发布；本机为 macOS，Windows 打包只能由 CI 首次运行确认。

## 2026-10-26 改名 AskShot、上游协议与发布 CI

- 仓库目录与 `package.json` 名称改为 `ask-shot` / AskShot；Electron 应用名、窗口标题、菜单、托盘提示、桌面与手机页面品牌、HTML title、macOS bundle id（`com.askshot.desktop`）与打包应用名同步。源码内部标识（`snap:` IPC、`/snap/` 路由、`SNAP_*` 环境变量、`.snapsolver` 旧配置目录）保持不变，避免打断既有配对、迁移与数据。
- userData 随应用名变化：新增 `src/main/user-data.ts`，首次启动把旧 `Snap-Solver` 目录整体复制成 `AskShot`（先写 `AskShot.migrating` 再改名，旧目录保留），`SNAP_DATA_DIR` 隔离启动不迁移；`npm test` 新增 4 项覆盖首次迁移、已有新目录不覆盖、无旧目录不创建、清理中断残留。
- 协议：上游 [Zippland/Snap-Solver](https://github.com/Zippland/Snap-Solver) 为 Apache-2.0，`LICENSE` 保留上游版权段；新增 `NOTICE`（归属与修改清单）与 README「来源与开源协议」，`THIRD_PARTY_NOTICES.md` 增补上游来源与打包附带要求，`AGENTS.md` 增加 Licensing 约定。
- 发布：新增 `.github/workflows/release.yml`，`package.json` 增加 `package:win`（当时先用 `scripts/package-win.ts` 加 `@electron/packager`；同日随后整体切到 electron-builder，见上一节，两个脚本已删除）。`docs/releasing.md` 记录本地打包、CI 流程、未签名后果与证书落点。
- `npm test` 改为 `node --test tests/`：Windows 的 `cmd` 不展开 glob，目录参数在两个平台一致。
- 已验证：`npm run check` 通过；`npm test` 25 项通过；`npm run package:mac` 产出 `build/dist/AskShot-darwin-arm64/AskShot.app`（397 MB，`CFBundleName=AskShot`、`CFBundleIdentifier=com.askshot.desktop`、版本 2.0.0，`codesign --verify --deep --strict` 通过，`Contents/Resources/app` 内包含 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`；用独立数据目录启动打包应用，网关写入 `network.json`（端口 49688）并生成 `chat/`、`hotkeys.json`、`providers`、`prompts`）；`npm run test:desktop` 启动后网关就绪、快捷键 2 条、关窗驻留托盘，屏幕权限为 denied（开发态 Electron 未在系统设置授权，属预期，不算通过）；`npm run test:ui` Chromium / WebKit 共 28 项通过。首次全量运行中 WebKit「停止生成保留已输出的部分回答」曾 90 秒超时，单独重跑与随后全量重跑均通过，判定为负载下的偶发超时。
- 未验证：Windows 上的真实 `package:win`（Electron 下载、rcedit 写 EXE 资源、`Compress-Archive`）与真实 `v*` tag 的 Release 发布，两者只能在 GitHub Actions 首次运行确认。打包仍输出 macOS 26 `.icon` 格式缺失告警（沿用原有 `.icns` 图标），不阻塞产物。

## 2026-10-26 桌面布局整理

- 快捷键输入端收敛为一行：录制框（无提示文案、无手动输入）+ 提示词下拉 + 添加按钮。
- 「手动连接与网络设置」并入左侧栏：浏览器地址（可复制）、六位连接码、局域网地址选择与热点提示；左栏顶部的电脑手机占位图删除，主栏对应区块移除。
- 验证：`npm run check` 通过；桌面冒烟新增断言「#address / #code / #networks 位于 aside 内」，并在真实 Electron 中录制 Ctrl+Alt+J（录制框显示 Ctrl+Alt+J），截图见 `artifacts/desktop.png` 与 `artifacts/desktop-hotkey-recorder.png`。

## 2026-10-26 截屏检查提示移入左栏

- 「检查截屏」的结果（成功尺寸 / 失败原因）不再写主栏「已配对设备」下方的提示区，改为显示在左侧栏权限卡片内，带关闭按钮，可随时收起。
- 清理错误文案的 `Error:` 前缀，权限拒绝信息直接给出手动开启指引。
- 验证：桌面冒烟点击「检查截屏」后断言 `#capture-notice` 位于 `aside` 内、主栏 `#notice` 不含「截屏」、点击关闭后提示消失；截图 `artifacts/desktop-capture-notice.png`。

## 2026-10-26 连接地址点按复制

- 左栏地址整行可点（去掉了「复制」按钮），地址换行完整显示不再截断，文案改为「点击复制，浏览器中打开」，复制成功以行内 ✓ 反馈。
- 复制成功不再向主栏提示区（已配对设备下方）写「连接地址已复制」；失败仍照常提示。
- 验证：桌面冒烟点击 `#address` 后主进程剪贴板内容包含 `http://`，且 `#notice` 不出现「已复制」。

## 2026-10-26 自定义提示词与实体按键录制

- 提示词分两层：`config/prompts.json` 内置只读种子 + userData `prompts.json` 自定义提示词（新增/编辑/删除，名称 60、说明 200、内容 8000 字符上限，`custom-xxxxxxxx` 前缀）。自定义提示词进入手机选择器、快捷键绑定与流式系统提示词；删除被快捷键引用的提示词会明确报错。
- 快捷键绑定支持录制物理按键：桌面点录制框后直接按键，`src/shared/accelerator.ts` 转换为 Electron accelerator（必须带修饰键，Esc 取消），与手动输入等价；快捷键管理器改为由调用方注入可用提示词集合，自定义提示词可直接绑定。
- 验证：单元测试 20 项（新增 accelerator 转换/规范化 3 项、prompt-store 增删改校验 2 项、自定义提示词经 sendCapture 作为系统消息）；Chromium 与 WebKit 共 28 项浏览器流程（新增：自定义提示词在手机端可选并作为系统提示词发送）；桌面冒烟在真实 Electron 中模拟按下 Ctrl+Alt+J，录制框得到 `Control+Alt+J`，并留存 `artifacts/desktop-prompts.png`、`artifacts/desktop-hotkey-recorder.png`。

## 2026-10-25 快捷键截图追加到手机当前对话

- 手机端把「当前打开的对话」通过 `POST /api/current-conversation` 上报（打开 / 新建 / 删除 / 发送后自动触发）；ChatService 记录该对话，快捷键 `sendCapture` 优先把截图问答追加进去，手机未打开任何对话时才新建。
- 手机端 5 秒轮询在空闲时同时刷新当前对话的消息，追加的截图问答无需手动重开对话即可看到；桌面窗口提示区分「发送到手机当前对话 / 为新对话」。
- 验证：单元测试 15 项（新增 sendCapture 追加 / 新建回退 / 非法对话 ID、网关上报路由校验）；Chromium 与 WebKit 共 26 项浏览器流程（新增：快捷键追加当前对话、轮询刷新、无“电脑发来新对话”提示）；`npm run check` 与桌面冒烟通过。

## 2026-10-25 文档与打包收尾

- README / AGENTS / 架构说明 / 使用指南按新架构全面更新：移除 Open WebUI 与 Python 相关内容（安装不再需要 setup 与 uv），补全内置聊天层、快捷键、目录与命令说明。
- `npm run package:mac` 产出无 Python 的 `AskShot.app`（397MB，adhoc 签名）；实际启动打包产物验证：网关就绪（端口写入 network.json）、聊天服务与快捷键配置初始化（chat.db、hotkeys.json 生成）。

## 2026-10-25 提示词全量与全局快捷键

- 提示词种子补齐参考项目全部条目（含「代码题」「行测题」，共 9 条），手机端提示词选择器与聊天系统消息直读该配置。
- 桌面端新增「快捷键截图」：Electron `globalShortcut` 注册全局快捷键（默认 Ctrl+Alt+X → ACM 困难题、Ctrl+Alt+V → 图形推理），按下即截屏并按绑定提示词自动发送到「手机最近使用的模型」（服务端 settings 同步）；手机端 5 秒轮询新对话，空闲时自动打开、阅读中提示跳转。快捷键可在桌面窗口增删改，带格式校验、重复检测与注册冲突提示。
- 验证：单元测试 13 项（含快捷键校验/持久化/注册失败记录）；Chromium 与 WebKit 共 22 项浏览器流程（新增：行测题系统消息、快捷键新对话提醒跳转、默认模型同步）；桌面冒烟确认默认快捷键注册成功（2 条、无冲突）、9 条提示词可用；原生截屏仍因终端权限按预期提示。

## 2026-10-25 自建聊天层替换 Open WebUI（移除 Python）

- 聊天运行层改为 `src/main/chat/`（Node 内置 `node:sqlite` 存储会话与消息、JSON 文件存模型连接、Vercel AI SDK v7 流式转发，支持 Chat Completions 与 Responses 两种协议、多轮图片上下文、停止生成保留部分回答）。Open WebUI、Python 运行层（`runtime/`、`.runtime` 约 594MB）、requirements、网关代理与聊天页注入扩展全部移除；手机聊天页为 React 实现（`src/phone/src/chat/`），含历史抽屉、模型选择、截图/框选/附件编号与撤销、提示词选择器与暂停/断连横幅。
- `npm run check`、`npm test`（10 项，含模型连接存储与旧密钥只读导入）、Chromium 与 WebKit 共 20 项浏览器流程全部通过：配对、流式 Markdown/公式/代码、连续截图顺序、框选裁剪、附件删除撤销、停止、模型切换、历史与删除、提示词系统消息、暂停与权限横幅、等待页恢复。
- 桌面冒烟：App 启动、网关与聊天服务就绪、暂停恢复与关闭到托盘正常；本次终端仍无 macOS 录屏权限，原生截屏按预期提示。
- 已知限制：Open WebUI 时期的聊天记录（`userData/open-webui/` 数据库）不迁移；测试用例间清理配对设备以避开 8 台上限。

## 2026-10-25 electron-vite 目录重构

- 源码迁移到 electron-vite 规范目录：`src/main`（主进程）、`src/preload`（CJS 输出 `out/preload/index.cjs`）、`src/renderer`（桌面窗口）、`src/phone`（手机页面与聊天扩展）、`src/shared`；图标与静态资源移入 `resources/`。
- 构建从自写 esbuild 脚本改为 electron-vite + Vite：主进程与 preload 打包进 `out/`，手机页面输出到 `out/phone` 并由网关在 `/snap/assets` 提供；单元测试仍由 Node 直接执行 `src/main/*.ts`。
- `npm run check`、`npm test`（10 项）、Chromium 与 WebKit 共 22 项浏览器流程全部通过；`npm run test:desktop` 实际启动 App，运行层就绪、暂停恢复与关闭到托盘正常。本次运行终端未获 macOS 录屏授权，原生截屏按预期返回权限提示，未验证实际画面。
- 冒烟脚本会剔除继承的 `ELECTRON_RUN_AS_NODE` 环境变量，避免在 Electron 宿主环境中以纯 Node 模式启动导致误报。

## 2026-10-24 自定义端点与模型名

- `npm run check` 通过：类型检查、浏览器构建、模型目录与产品开关。
- `npm test` 10 项通过；新增 4 项离线测试覆盖自定义连接识别、移除后的地址/密钥/索引重排以及地址、密钥、名称、模型名和协议校验。
- Chromium、WebKit 共 22 项浏览器流程在同一次完整运行中全部通过。新增用例通过手机页面创建包含两个模型名的自定义服务，在原生模型选择器中选中并发送，确认模拟端点收到填写的模型名；随后编辑模型列表，确认旧模型配置被删除；最后移除服务，确认连接和模型配置都清理完成。
- 使用新的 Runtime 实例复用同一数据目录启动，确认自定义服务、Responses 协议设置和模型配置在重启后恢复。
- `npm run package:mac` 生成 `build/dist/AskShot-darwin-arm64/AskShot.app`，`codesign --verify --deep --strict` 通过；用独立数据目录启动打包应用，Open WebUI 运行层就绪，屏幕权限为 granted，并生成手机连接地址。
- 测试使用本地模拟端点，外部模型调用为 0 次；本轮没有重复实体手机、Windows 与 Electron 原生截屏验收。

## 2026-10-23 TypeScript 与 ES module 重构

源码从 CommonJS 全部改为 ESM TypeScript。Node / Electron 直接执行 `.ts`；`web/` 与 `desktop/ui/app.ts` 由 esbuild 生成浏览器脚本。preload 改为 ESM 并关闭窗口 sandbox，contextIsolation、nodeIntegration: false、CSP、导航拦截与窄 IPC 校验保持不变。

- `npm run check` 通过：`tsc --noEmit`、浏览器构建、模型目录与产品开关校验。
- `npm test` 通过 6 项配对与网关测试。
- Chromium、WebKit 各 10 项浏览器流程在同一次完整运行中全部通过。
- macOS 隔离 Electron 检查通过：启动、暂停 / 恢复、原生截屏 2560 × 1665、关闭到托盘；见 `artifacts/native-check.json`。
- `npm run package:mac` 生成 adhoc macOS 应用；用独立数据目录启动，Electron 主进程与 preload 的 `.ts` 入口实际运行到聊天层就绪，退出正常。
- 外部模型调用仍为 0 次；本轮没有重复实体手机与 Windows 真机验收。

## 2026-10-22 提交前检查

`npm run check`、6 项 Node 测试和 `git diff --check` 再次通过。同步修正使用指南中的旧入口名称与图片布局说明。本次未重复浏览器和原生桌面验收，相关证据仍对应下述日期。

## 2026-10-19 Things 方向视觉重构

从 Things 官方界面拆解内容分区、操作层级和按需展开方式，重排手机截图工作区与桌面连接窗口。设计依据见 `design-brief.md`。

`npm run check`、6 项 Node 测试通过。Chromium / WebKit **20 项完整回归在同一次运行全部通过**；随后只调整了未连接模型时的引导与原生选择器布局，两种引擎的附件整理、首次配置共 4 项针对性复查通过。新增验证包括 390 × 460 短视口、VisualViewport 单独变小时发送按钮仍可达、图片区域独立滚动和上游品牌可见。

macOS 隔离 Electron 的启动、暂停 / 恢复、原生截屏（2560 × 1655）、关闭到托盘再次通过。对用户实际数据窗口也进行了可见界面检查，观察到已有 Android 配对；这不代表该手机完成了本版真机操作。最后将桌面主内容设为独立滚动，侧栏和底部操作保留固定位置，并重新通过桌面检查。

首次完整运行有 17 项通过、3 项失败：两项是新增品牌断言同时匹配到了 Svelte 隐藏的播报节点，已收窄到实际工作区；另一项是 WebKit 在主动刷新旧文档时报告模型列表 fetch 中断，trace 中对应列表响应为 200。失败证据保留在 `.test-data/design-first-run/`。曾尝试等待全站 networkidle，但长连接使该检查超时，随后终止该次运行，改为仅等待模型列表请求结束；页面错误断言仍保留，没有忽略错误以获得通过。

短视口和 VisualViewport 事件验证属于浏览器集成检查，尚不是实体手机软键盘验收。外部模型调用仍为 0；Windows、签名与打包范围未变化。

## 2026-10-17 界面清晰度回归

源码检查和 6 项 Node 测试通过。Chromium / WebKit 的 18 项完整浏览器回归通过；随后调整窄屏图标宽度和设置表单，并在两种引擎中各复查 1 项窄屏流程，均通过。新增等待页后，两种引擎各 1 项暂停、启动失败和恢复流程通过，Node 网关检查也再次通过。当前共 20 个浏览器用例有通过记录，新增等待页没有重新跑其余完整套件。

最初的 Chromium 回归为 8 项通过、1 项超时：测试试图普通点击带有 `aria-disabled="true"` 的链接，被 Playwright 的可操作性检查阻止。改为真实强制点击，专门检查页面是否阻止跳转；后续完整 18 项运行通过。该次失败 trace 保存在本地 `.test-data/ui-clarity-first-run/`，未归为产品成功。

macOS 隔离开发版完成窗口启动、暂停 / 恢复手机访问、原生截屏及关闭到托盘检查；本轮截图尺寸仍为 2560 × 1655。之后对用户当前前台窗口的额外检查遇到 Mac 锁屏，未继续操作，也不将其计为人工前台验收。

## 2026-10-16 附件整理回归

连续截图与附件整理改动后，源码检查和 6 项 Node 测试通过。局域网浏览器全套共 16 项：WebKit 8 项通过，Chromium 7 项通过；剩余的“手机选图、附件上限与已保存草稿恢复”在刷新时遇到 `net::ERR_NETWORK_CHANGED`，扩展与多个上游页面资源加载失败。该失败的 trace 保留在本地 `.test-data/network-interruption/trace.zip`。

随后仅重测这一个 Chromium 用例，结果通过。16 个用例均有通过记录；本次并非同一次全套运行全部通过。没有因此扩大外部模型调用范围。

## 测试边界

浏览器测试使用固定数学题截图和本地模拟模型。所有外部模型调用均为 **0 次**，没有用真实账户消耗额度。模型目录来自官方能力说明；实际 API 账户和每家云服务的返回效果没有验收。

触屏视口与 WebKit 引擎测试不是实体 iPhone / Android 测试。Windows 没有真机启动、屏幕权限或托盘运行证据；依赖解析不能代替 Windows 验收。双显示器选择通过模拟屏幕验证，本机原生截图只验收了当前主屏幕。

原生草稿保存有 500 毫秒防抖，草稿恢复检查等待其实际保存完成，不声称正在上传或尚未保存的输入能在立即刷新后恢复。

浏览器主动刷新时可能取消上游正在进行的列表请求；历史检查等完整回答结束后再刷新，不把刷新中途产生的网络取消当作模型停止的证据。停止验收单独检查模拟模型的连接关闭。

## 复现

```sh
npm ci
npm run setup
npm run check
npm test
npx playwright install chromium webkit
npm run test:ui
npm run test:desktop
```

局域网检查可设置 `SNAP_TEST_HOST` 为本机 IPv4 再执行浏览器测试。桌面测试使用临时数据目录并清空模型密钥环境变量；不会修改实际 App 数据。

截图 `artifacts/desktop.png` 与 `desktop-paused.png` 来自隔离的实际 Electron 窗口；`phone-empty.png`、`phone.png`、`phone-short.png`、`phone-labels.png`、`phone-narrow.png`、`phone-permission.png`、`models.png`、`model-sheet-narrow.png`、`crop.png`、`answer.png`、`image-preview.png`、`sidebar.png`、`paused-page.png` 来自本地模拟环境，只展示界面，不证明模型解题准确性。
