# Notes for AMO reviewers

Paste into "Notes to Reviewer" on upload. Upload `gonnakeepthis-<version>-sources.zip` as the source code.

> **What it does.** Adds a Keep button to images, GIFs and videos on reddit.com. Kept items (file plus the visible post title and nearby comment text) are stored in the extension's IndexedDB and shown in the toolbar popup and on the library page.
>
> **How to test.** Open any Reddit thread with images or GIFs, e.g. a post in r/funny or r/gifs, press the Keep button on a picture. Then click the toolbar button: a popup lists and searches what was kept, and its box icon opens the full library. In any text box, press Alt+Shift+K (Control+Shift+K on macOS) to open the picker: type to search, Enter sends the picture (puts it into the reply box where the site allows it, otherwise copies it to the clipboard) (activeTab injects the picker into that tab only; clipboardWrite copies). Right-click any picture on any page and choose "Keep this" (activeTab injects a small script into that tab to read the page title and show a confirmation). AI tagging and bucket sync are optional and off by default; both need the reviewer's own key or bucket, so they can be left off. Discord and Bluesky are off by default too: turning one on under Sites asks for that site's access (its pages and the hosts its files come from) and registers a content script at runtime that shows the same Keep button as on Reddit; Bluesky posts are read from Bluesky's public API without cookies. Slack, WhatsApp Web, Telegram Web, X and GitHub are off by default: turning one on under Picker asks for that site's access and registers a small content script that only lets the picker shortcut work inside its text boxes on macOS when the shortcut is set to an Option combination.
>
> **Data.** `data_collection_permissions` declares `required: ["none"]` and `optional: ["websiteContent"]`. Website-content consent is requested (with the endpoint's host permission, in the same click) when the user enables AI tagging or bucket sync in the settings page, and both features check it before sending anything. There is no account and no developer's server: the extension sends nothing to the developer. Report a problem (Control Center, Help) shows the report in full and offers Copy report or Email it, which opens the user's own mail program with a new email to support; the user sends it, the extension does not. On uninstall, `runtime.setUninstallURL` opens a static page on gonnakeepthis.dev about restoring a library from a copy; nothing is added to its address. See `apps/extension/lib/permissions.ts`.
>
> **Build from source.** Requires Node 22 or later and pnpm 10.28 (`corepack enable` picks the pinned version from package.json).
>
> ```
> pnpm install --frozen-lockfile
> GONNAKEEPTHIS_STORE=1 pnpm build:firefox
> ```
>
> `GONNAKEEPTHIS_STORE=1` makes the store edition: the same code with the developer's own unfinished features switched off (`apps/extension/lib/parked.ts`).
>
> The output in `apps/extension/.output/public/installed/firefox-mv2/` is identical to the uploaded package. The code is bundled by Vite through WXT; nothing is obfuscated.
>
> **Files copied as they are.** `ocr/worker.min.js` (with its `worker.min.js.LICENSE.txt`), `ocr/tesseract-core-simd-lstm.wasm.js` and `ocr/eng.traineddata.gz` are copied byte for byte from the npm packages tesseract.js 5.1.1, tesseract.js-core 5.1.1 and @tesseract.js-data/eng 1.0.0 (`apps/extension/wxt.config.ts`, OCR_ASSETS): the on-device text reader. `THIRD-PARTY-NOTICES.txt` lists every third-party package in the build with its licence.
>
> **Permissions.** alarms: sync and queued AI tagging in the background, both off by default. contextMenus: "Keep this" on pictures. identity: "Sign in with OpenRouter" (launchWebAuthFlow) only. unlimitedStorage: the library holds media files in IndexedDB. clipboardWrite: the picker copies the picked picture. downloads (optional): asked for only when the user turns on Folder, which writes kept pictures as files under Downloads.
>
> **Linter warnings.** All come from third-party libraries:
> - `DANGEROUS_EVAL` (Function constructor): Zod 4 probes `Function("")` inside try/catch to decide whether it may JIT-compile validators. It never evaluates strings it was given; under the extension CSP the probe fails and Zod uses its interpreter.
> - `UNSAFE_VAR_ASSIGNMENT` (innerHTML): React DOM's support for `dangerouslySetInnerHTML`, which this extension's code never uses.
> - `DANGEROUS_EVAL` in background.js and `ocr/worker.min.js`: regenerator-runtime (bundled by tesseract.js) falls back to `Function("r", "regeneratorRuntime = r")` only when neither a plain assignment nor `globalThis` works; `globalThis` always exists in Firefox 140 and later, so it never runs. It evaluates no input.
> - `UNSAFE_VAR_ASSIGNMENT` in `ocr/worker.min.js`: not an assignment the linter found, but the linter's own rule failing to parse a function expression in the tesseract.js worker bundle ("Error in no-unsanitized: Unexpected callable"). The file is copied as it is from npm (see above); the worker has no DOM.
