# Repository Guidelines

## Project structure

Snap-Solver 2 is an Electron desktop companion and a LAN phone web experience. `src/main/index.ts` owns lifecycle and narrow IPC, `src/main/native.ts` owns screen capture, `src/main/pairing.ts` owns device credentials, and `src/main/gateway.ts` authenticates and proxies phone traffic. The unmodified Open WebUI 0.12.2 wheel runs on loopback through `runtime/launch.py`.

`src/renderer/` contains the connection window. `src/phone/` contains pairing, provider setup, and an additive screenshot attachment extension for the upstream chat UI. `src/shared/` holds cross-process types. Model catalog and prompt seeds live in `config/`, packaging assets in `resources/`. Do not rebuild a parallel chat state machine or provider SDK layer.

## Commands

- `npm ci && npm run setup`: install Node dependencies and isolated Python 3.12 runtime. Node 22.18+ is required.
- `npm run dev`: build once, then launch Electron with rebuild-on-change via electron-vite.
- `npm start`: build `out/` (electron-vite + phone pages) and open the real desktop App.
- `npm run check`: `tsc --noEmit`, browser build, and catalog validation.
- `npm test`: offline pairing / gateway tests (Node executes `src/main/*.ts` directly).
- `npx playwright install chromium webkit && npm run test:ui`: actual upstream UI against a local mock provider.
- `npm run test:desktop`: isolated Electron launch, native capture, close-to-tray check.

## Implementation

Use small ESM TypeScript modules with explicit `.ts` import specifiers in sources under `src/`, `scripts/` and `tests/`; Node executes them directly for unit tests. Main, preload and both browser surfaces (desktop window `src/renderer/`, phone pages `src/phone/`) are built by electron-vite/Vite into gitignored `out/`; the phone pages are served by the gateway from `out/phone` under `/snap/assets`. Never add `.cjs`, `.mjs`, `.cts` or `.mts` source files. The screenshot button appends an image to the current upstream composer, never automatically submits and never replaces previous attachments. Region selection is optional. Keep primary screens visual and concise; reveal configuration details only when requested.

Keep Open WebUI fixed at one explicitly tested version. `runtime/requirements-slim.txt` is the upstream dependency source; `runtime/requirements.lock` pins transitive packages with platform markers. Regenerate it deliberately after a dependency upgrade and rerun the browser integration checks.

## Verification

External model requests must remain mocked by default. Distinguish unit checks, browser integration, actual native screenshot capture, physical-phone testing and Windows device testing. Native screen permission may need a user action; do not report a denied capture as success. Keep failed checks visible and avoid asserting untested provider accounts work.

## Configuration

Never commit real keys, runtime databases, pairing tokens or local settings. `.runtime/`, `.test-data/`, `.snapsolver/`, `config/*.local.json` and test traces are ignored. Read old local configuration for migration without modifying it. New runtime data belongs in Electron userData. Do not dump environment variables, provider config responses or raw request bodies containing secrets.

## Commits

Use concise Chinese imperative subjects. Never add `Co-Authored-By: Codex`. When pushing to ByteDance infrastructure use `zylanjian <zihanjian@bytedance.com>`. Describe user-visible behavior, relevant validation and remaining acceptance limits; include actual rendered screenshots for UI changes.
