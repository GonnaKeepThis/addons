# GonnaKeepThis

A reaction GIF and meme picker for every reply box, in Chrome and Firefox.

![Keep a GIF from a thread, find it mid-sentence, send it](store/film/demo.gif)

- **Pick it mid-sentence.** In any reply box press Alt+Shift+K (Control+Shift+K in Firefox on a Mac), type a word, press Enter. The picture goes into the reply where the site takes it and is copied, ready to paste, where it doesn't. GIFs still move when they land.
- **Found by what it says.** The words on a picture are read on your device, so search finds it by its caption, by the post and comments it came from, and by your tags.
- **Keep the good ones.** A Keep button on pictures, GIFs and videos on Reddit (and on Discord and Bluesky once you turn them on); right-click Keep this anywhere else. Bring in a pile you already have: a folder, a zip, a Telegram Desktop export, a Discord downloads folder.
- **Yours.** The library lives in the browser. No account, no server, no analytics. Export it as a zip, copy it into a folder, or sync it through storage of your own. AI is optional and uses your own key.

| | | |
| --- | --- | --- |
| ![Keep](store/screenshots/1-keep.png) | ![Find](store/screenshots/2-find.png) | ![Send](store/screenshots/3-send.png) |

Install: the Chrome Web Store and Firefox Add-ons listings are coming; until then, build it from source (below). More at [gonnakeepthis.dev](https://gonnakeepthis.dev). What changed: [CHANGELOG.md](CHANGELOG.md). Privacy: [store/privacy-policy.md](store/privacy-policy.md).

## Build from source

Requires Node 22 or later and pnpm (`corepack enable` picks the version pinned in `package.json`).

```sh
pnpm install
pnpm build            # Chrome: load apps/extension/.output/public/chrome-mv3 as an unpacked extension
pnpm build:firefox    # Firefox: load apps/extension/.output/public/firefox-mv2 from about:debugging
```

`GONNAKEEPTHIS_STORE=1` in front of either builds exactly what the stores get.

## Contributing, security, licence

Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? [SECURITY.md](SECURITY.md), not a public issue.

GonnaKeepThis is free software under the GNU Affero General Public License, version 3 ([LICENSE](LICENSE)). Third-party code in a build is listed in its `THIRD-PARTY-NOTICES.txt`. GonnaKeepThis is not affiliated with or endorsed by Reddit, Discord, Bluesky or any service it works with.

# For developers

## Layout

| Path | What it is |
| --- | --- |
| `packages/core` | Capture schema and the adapter, AI and storage interfaces. Knows no site, vendor or backend. |
| `packages/adapter-reddit` | Reddit site adapter (skeleton). |
| `packages/adapter-web` | The fallback adapter for any page: page title, alt text, caption and linked original. Used by the right-click "Keep this". |
| `packages/storage-local` | Default storage provider: capture records and media files in the extension's IndexedDB. |
| `packages/storage-s3` | S3-compatible object store (AWS, R2, B2, MinIO, …): SigV4 on WebCrypto, no SDK. Connection probe and provider presets. |
| `packages/sync` | Remote library layout, three-way sync between the local store and any object store, and a remote `StorageProvider`. |
| `packages/ai` | AI enrichment: the tagging prompt, Anthropic / OpenAI-compatible / Chrome built-in providers, the durable job queue and the prompt eval harness (`eval/`). |
| `packages/library` | Library logic with no UI: search index, tag edits, delete, export/import, bulk import of files and zips, demo data. |
| `apps/extension` | The WXT extension shell for Chrome and Firefox. The toolbar button opens a search popup; the library page, a sidebar and "gk" in the address bar open from there. |

## Development

```sh
pnpm install
pnpm dev            # Chrome with the extension loaded and hot reload
pnpm quick          # seconds: unit tests and typecheck for what changed (--e2e adds the affected browser checks)
pnpm land           # pnpm check + the browser checks this branch touches; run before merging to main
pnpm full           # pnpm check + every browser check + real Firefox (on a Mac) + library speed; daily
pnpm check          # typecheck, tests and both extension builds
pnpm build          # Chrome build in apps/extension/.output/public
pnpm build:firefox
pnpm package        # check, then store zips for Chrome and Firefox plus the AMO sources zip, checked and rebuilt from sources (see store/)
pnpm store:ready    # package, and fail on anything left before submitting (licence, placeholders, version)
pnpm daily:chrome   # the store edition for Chrome, to live with on a release line (docs/release.md)
pnpm live [url]     # Chrome for Testing with the built extension and a persistent profile (~/.gonnakeepthis-profile)
```

Releases come from a release line (`release/<major>.<minor>`), which holds still while main moves: `docs/release.md`.

In a dev build (`pnpm dev`) the library page has an "Add demo items" button that seeds fake captures.

## Saving from anywhere

Right-click any picture, video or link to a picture and choose **Keep this**. The click grants `activeTab`, so the worker injects a small script into that frame only: it reads the page title, the alt text and the caption around the picture (through the site's adapter on Reddit and Bluesky, `adapter-web` elsewhere) and shows the result in a corner sticker. The worker downloads the file without cookies; if the site refuses (CORS, 403), the page fetches it with its own cookies; if that fails too, the next **Keep this** on that host asks for access to it. On pages scripts cannot run in, the toolbar badge shows the result.

## Bulk import

The library's import button (or dropping files on the library) takes pictures, GIFs, videos, folders and zips: a phone's camera-roll export, a Discord favourites download, a Telegram Desktop export (its `result.json` turns message text into captions), or a GonnaKeepThis backup or template pack. Files are stored like saves, so copies collapse into one item and look-alikes are grouped as variants afterwards. Folder names become tags (generic ones like `Downloads` or `2024` are left out) and words in file names become searchable. New items are queued for AI tagging when "tag new saves automatically" is on; otherwise the summary offers it. HEIC photos are refused with a note, since browsers cannot show them.

## Library export format

Export writes one zip that unzips to a plain folder:

```
library.json            { format: "gonnakeepthis-library", version: 1, exportedAt, captures: [...] }
files/<sha256>.<ext>    the media files, named by content hash
```

Import accepts the same zip. Items already in the library are merged, not replaced: tags are unioned, other fields take the most recent edit, and the use count keeps the higher value. Files are checked against their hash.

## Remote storage and sync

The Control Center's Sync row takes an S3-compatible bucket of the user's own (encryption optional, with a passphrase). The local library stays the primary copy; sync reconciles it with the remote every few minutes and on demand. A build's extras may bring other places to sync to (`apps/extension/lib/extras`); the layout is the same in all of them; with encryption every object is sealed in the browser and file names are encrypted (`docs/formats.md`).

```
<prefix>manifest.json      { format: "gonnakeepthis-sync", version: 1, libraryId, captures: [...], tombstones: { id: deletedAt } }
<prefix>files/<sha256>     media files, named by content hash
```

Each browser keeps the state it last agreed with the bucket (IndexedDB `gonnakeepthis-sync`) and merges three-way against it: a field changed on one side takes that side's value, a field changed on both takes the later edit, tags added or removed on either side stick, use counts add up. Deletes travel as tombstones (kept 90 days). The manifest is written with `If-Match` on its ETag, so concurrent syncs retry instead of overwriting each other. Remote files no record points at are removed after 7 days.

Keys live in `browser.storage.local` only. Host access to the endpoint is requested at runtime, which also lets the extension skip bucket CORS rules in Chrome and Firefox.

## AI tagging

Off by default. In the Control Center's AI sheet the user picks a provider and brings their
own key: Anthropic (Claude Sonnet 5.5 by default), Google Gemini, anything that speaks the
OpenAI chat-completions dialect (OpenRouter, OpenAI, a local Ollama), or
Chrome's built-in on-device model where available. Keys live in
`browser.storage.local`, and travel to the user's other browsers only inside an
end-to-end encrypted library (never through a plain bucket). The provider's origin is
requested as an optional host permission when the settings are applied. Calls go
straight from the browser to the provider; no GonnaKeepThis server is involved.

For each item the model gets the image (resized; animations sampled into three
frames) and the thread it was posted in, and returns usage intents from a fixed
vocabulary ("when would I post this"), search tags, a description, the text in
the image and a meme name. Output goes only into `capture.ai`, with the
provider, model and prompt version that wrote it.

A meme name links to its KnowYourMeme page when the bundled index knows it,
and to a KnowYourMeme search otherwise. The index (`packages/ai/src/kym-data.json`,
about 3,600 pages) is Wikidata's CC0 mapping of items to KnowYourMeme slugs
(property P13484); KnowYourMeme itself is never contacted. Rebuild it with
`pnpm kym:build`.

Jobs are queued in IndexedDB (one per capture, leased while running) and
drained by the background worker on startup, on an alarm, after a save when
"tag new saves automatically" is on, and from the library's Tag button.

AI picture edits (Make: change or remove text, an instruction in the user's own
words) send the picture, or one frame of an animation, and the instruction to the
picture provider the user chose (Gemini, OpenRouter or fal), with their own key
(`packages/ai/src/edit/`). Reading the text in a picture runs on the device
(tesseract, shipped in the extension).

A build's extras may bring one more AI connection (`apps/extension/lib/extras`,
`ExtraAi`). Its choice lives in keys of its own, never in the AI record, and a keep
marked not for AI never goes to it, not even on a press. See `docs/ai-jobs.md`.

Prompt changes are measured with `pnpm --filter @gonnakeepthis/ai eval`; see
`packages/ai/eval/README.md`.

## What leaves the device

Nothing, until the user turns something on: their own bucket, an AI provider with their own key, or a site the extension fetches a kept picture from. A report of a problem goes only when the person sends it from their own mail. `store/privacy-policy.md` (the published policy, for the free store release) says exactly what goes where and what the encryption covers. Keep it true when a feature changes what it sends.
