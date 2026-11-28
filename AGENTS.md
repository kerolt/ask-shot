# Repository Guidelines

## Current implementation

AskShot is a **Wails v3 desktop app (single Go process + WebView)** with a LAN phone web experience. `main.go` is the only entry point and must not import Wails. `internal/shell/` is the only package allowed to import `github.com/wailsapp/wails/v3`; the core packages (`internal/{chat,gateway,device,capture,config,hotkeys,contracts,msg,obs}`) must stay framework-free and must not import `internal/shell`.

- `internal/gateway/` owns the LAN HTTP/SSE server, pairing/device cookies, pause policy, static phone pages and the production route table.
- `internal/chat/` owns SQLite conversations, provider/prompt stores, OpenAI-compatible streaming (chat + responses) and active-stream cancellation.
- `internal/capture/` owns macOS ScreenCaptureKit (purego) and Windows GDI capture plus encoding/self-checks.
- `internal/config/` owns userData and port resolution from `SNAP_DATA_DIR` / `SNAP_PORT`.
- `desktop/` is the Wails desktop window (React). `web/` is the phone UI served by the gateway from `web/dist`; both must stay self-contained and must not import each other's sources.

## Commands

- `npm ci`: install Node dependencies. Node 22.18+; no other setup.
- `make dev`: build `desktop/dist` + `web/dist` + Wails bindings, then `wails3 dev` with `CGO_ENABLED=0 -tags purego`.
- `make build`: frontend + vendor + bindings + `go test -race` + `build/bin/AskShot`.
- `make check`: bindings + `desktop`/`web`/root `tsc` + `scripts/check.ts` (catalog, product scope, single version source, no Electron/migration leftovers, isolated test routes, package assets/licenses) + `go vet` + `go test -race`. Windows: `make check RACE=`.
- `make test`: `go test -race -count=1 ./...` (no cached results).
- `make doctor`: headless 11-item self-check; works from source or a packaged binary.
- `make package-dir` / `make package-mac` / `make package-win`: staged artifact, macOS `.app` + dmg + zip, Windows NSIS + zip. Version authority is `build/config.yml`.
- `go test -race ./...`, `GOOS=darwin CGO_ENABLED=0 go build -tags purego ./...`, `GOOS=windows CGO_ENABLED=0 go build -tags purego ./...`.

Run Node tests with `env -u DEEPSEEK_API_KEY` so a developer shell cannot satisfy a provider key.

## Implementation

Use small ESM TypeScript modules with explicit `.ts`/`.tsx` import specifiers in sources under `scripts/`, `desktop/` and `web/`. Never add `.cjs`, `.mjs`, `.cts` or `.mts` source files. Both browser surfaces are built by Vite into gitignored `dist/` directories and embedded with `//go:embed all:dist`. The gateway serves `web/dist` under `/snap/assets`; do not reintroduce a second chat engine, a Node gateway or a Python runtime.

The screenshot button appends an image to the current draft, never automatically submits and never replaces previous attachments; region selection is optional. Keep primary screens visual and concise; reveal configuration details only when requested. Images must never cross the desktop bridge — only status strings.

Packaging is owned by the root `Makefile` + `scripts/release` (staging, zip, license/version verification) and `build/`: `build/config.yml` (metadata, single version), `build/darwin/` (Info.plist, icons, dmg assets), `build/windows/` (ico, info.json, permonitorv2 manifest, NSIS `project.nsi`). `LICENSE` and `NOTICE` must be inside `.app/Contents/Resources`, the Windows zip folder and the NSIS installer.

Keep the model catalog `config/providers.json` curated and dated; protocol adapters must stay OpenAI-compatible (chat or responses). `config/prompts.json` is the read-only prompt seed surfaced in the phone prompt picker and hotkey bindings; user-defined prompts live in userData `prompts.json` (`internal/chat/prompt_store.go`) and are edited from the desktop window.

## Verification

External model requests must remain mocked by default; Go tests use `httptest` on loopback only. There is no test server and no browser E2E harness, so keep the distinction between Go unit checks, actual native screenshot capture, physical-phone testing and Windows device testing explicit. Native screen permission may need a user action; do not report a denied capture as success. Global-shortcut registration may conflict with other apps; report the registration errors instead of failing. Keep failed checks visible and avoid asserting untested provider accounts work.

Do not reintroduce a test-only gateway, mock upstream, or test routes into the production gateway. Windows packaging and TCC behavior on a freshly signed bundle are CI/real-device acceptance items; state them as unverified when only cross-compiled locally.

Verification runs through `make check`, `make test`, `scripts/release verify` and `--doctor`; there are no startup self-test scripts. A packaged artifact's manual launch is recorded in `docs/verification.md`.

## Configuration

Never commit real keys, runtime databases, pairing tokens or local settings. `.runtime/`, `.test-data/`, `config/*.local.json`, `desktop/dist/`, `web/dist/`, `build/bin/`, `build/dist/`, `*.syso` and test traces are ignored. Runtime data belongs in userData. Do not dump environment variables, provider config responses or raw request bodies containing secrets.

Runtime environment names are `SNAP_DATA_DIR` and `SNAP_PORT`; userData layout (`chat/chat.db`, `providers/providers.json`, `prompts/prompts.json`, `devices.json`, `network.json`, `settings.json`, `hotkeys.json`) must not change. Nothing is imported from old installations or legacy directories.

## Licensing

AskShot is a derivative work of [Snap-Solver](https://github.com/Zippland/Snap-Solver) under Apache-2.0. Keep `LICENSE` and `NOTICE` consistent: retain the upstream copyright and attribution, record new modifications in `NOTICE`, and keep both files inside `.app`, the Windows zip folder and the NSIS installer.

## Commits

Use concise Chinese imperative subjects. Never add `Co-Authored-By: Codex`. When pushing to ByteDance infrastructure use `zylanjian <zihanjian@bytedance.com>`. Describe user-visible behavior, relevant validation and remaining acceptance limits; include actual rendered screenshots for UI changes.
