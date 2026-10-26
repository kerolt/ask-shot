# Third-party components

## Upstream source

- **Snap-Solver** by Zippland — [github.com/Zippland/Snap-Solver](https://github.com/Zippland/Snap-Solver), [Apache-2.0](LICENSE). AskShot is a derivative work; the retained copyright notices, the attribution and the list of modifications are in [NOTICE](NOTICE).

## Bundled and development dependencies

- **Electron 44.8.0** — [MIT and bundled Chromium notices](https://github.com/electron/electron/blob/v44.8.0/LICENSE).
- **Cropper.js 1.6.2** — [MIT](https://github.com/fengyuanchen/cropperjs/blob/v1.6.2/LICENSE).
- **React 19**, **Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/openai-compatible`)**, **zod**, **react-markdown**, **remark/rehype plugins**, **KaTeX**, **highlight.js**, **lucide-react**, **Tailwind CSS** — MIT.
- **Express**, **node-qrcode** — their installed packages include MIT license notices.
- **Playwright** — [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE), development verification only.
- **electron-builder** — [MIT](https://github.com/electron-userland/electron-builder/blob/master/LICENSE), packaging only.

Node dependency versions are recorded in `package-lock.json`. Packages produced by `npm run package:mac`, `npm run package:win` or the release workflow (electron-builder) include `LICENSE`, `NOTICE` and this file; any further distribution must keep them together with the application.
