# Repository Guidelines

## Project structure

AskShot is an Electron desktop companion and a LAN phone web experience with a built-in chat layer. `src/main/index.ts` owns lifecycle and narrow IPC, `src/main/native.ts` owns screen capture, `src/main/pairing.ts` owns device credentials, `src/main/gateway.ts` authenticates phone traffic and serves the phone pages, and `src/main/chat/` is the in-process chat runtime: `service.ts` streams via the Vercel AI SDK, `store.ts` persists conversations in `node:sqlite`, `provider-store.ts` holds model connections, `providers.ts` resolves model IDs. `src/main/hotkeys.ts` owns global screenshot shortcuts.

`src/renderer/` is the desktop window (React). `src/phone/` holds the phone chat, pairing, provider setup and waiting pages (React). `src/shared/` holds cross-process types; `src/ui/` holds browser-only shared UI primitives and design tokens. Model catalog and prompt seeds live in `config/`, packaging assets in `resources/`. There is no Python runtime.

## Commands

- `npm ci`: install Node dependencies. Node 22.18+ is required; no other setup.
- `npm run dev`: build once, then launch Electron with rebuild-on-change.
- `npm start`: build `out/` and open the real desktop App.
- `npm run check`: `tsc --noEmit`, browser builds, catalog validation, and a runtime dependency audit (`scripts/check-package-deps.ts` fails when a non-optional peer dependency is missing from `dependencies`, because electron-builder does not pack peer deps).
- `npm test`: offline unit tests (pairing / gateway / provider store / hotkeys / chat storage); Node executes `src/**/*.ts` directly.
- `npx playwright install chromium webkit && npm run test:ui`: phone flows against a local mock model service.
- `npm run test:desktop`: isolated Electron launch, native capture, hotkey registration, close-to-tray check.
- `npm run package:mac`: electron-builder dmg + zip in `build/dist/`; macOS host only.
- `npm run package:win`: electron-builder NSIS installer + zip; Windows host only.
- `npm run package:dir`: unpacked app under `build/dist/` for quick local checks.
- `npm run test:packaged`: copy the packaged `.app` outside the repo and boot it with Playwright (macOS); the only check that proves the bundle's own `node_modules` are complete.
- `.github/workflows/release.yml`: on a `v*` tag, build both platforms and publish the installers as a GitHub Release. See `docs/releasing.md`.

## Implementation

Use small ESM TypeScript modules with explicit `.ts`/`.tsx` import specifiers in sources under `src/`, `scripts/` and `tests/`; Node executes them directly for unit tests. Main, preload and both browser surfaces are built by electron-vite/Vite into gitignored `out/`; the phone pages are served by the gateway from `out/phone` under `/snap/assets`. Never add `.cjs`, `.mjs`, `.cts` or `.mts` source files. The screenshot button appends an image to the current draft, never automatically submits and never replaces previous attachments; region selection is optional. Keep primary screens visual and concise; reveal configuration details only when requested. Chat streaming, history and model connections belong in `src/main/chat/` — do not reintroduce a second chat engine or a Python runtime.

Packaging is owned by `electron-builder.yml` (targets, `files` allowlist, asar, adhoc signing). It expects `out/` from `npm run build`; production dependencies are collected automatically, so do not reintroduce a hand-written stage directory or `npm ci --omit=dev` step. Keep `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` inside the packaged app.

Keep the model catalog `config/providers.json` curated and dated; protocol adapters must stay OpenAI-compatible (chat or responses). `config/prompts.json` is the read-only prompt seed surfaced in the phone prompt picker and hotkey bindings; user-defined prompts live in userData `prompts.json` (`src/main/chat/prompt-store.ts`) and are edited from the desktop window.

## Verification

External model requests must remain mocked by default. Distinguish unit checks, browser integration, actual native screenshot capture, physical-phone testing and Windows device testing. Native screen permission may need a user action; do not report a denied capture as success. Global-shortcut registration may conflict with other apps; report the registration errors instead of failing. Keep failed checks visible and avoid asserting untested provider accounts work.

## Configuration

Never commit real keys, runtime databases, pairing tokens or local settings. `.runtime/`, `.test-data/`, `.snapsolver/`, `config/*.local.json`, `out/` and test traces are ignored. Read old `.snapsolver/` configuration for migration without modifying it. New runtime data belongs in Electron userData. Do not dump environment variables, provider config responses or raw request bodies containing secrets.

## Licensing

AskShot is a derivative work of [Snap-Solver](https://github.com/Zippland/Snap-Solver) under Apache-2.0. Keep `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` consistent: retain the upstream copyright and attribution, record new modifications in `NOTICE`, and make sure packaging scripts copy all three files into the app bundle.

## Commits

Use concise Chinese imperative subjects. Never add `Co-Authored-By: Codex`. When pushing to ByteDance infrastructure use `zylanjian <zihanjian@bytedance.com>`. Describe user-visible behavior, relevant validation and remaining acceptance limits; include actual rendered screenshots for UI changes.
