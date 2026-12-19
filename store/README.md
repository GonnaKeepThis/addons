# Store release kit

Everything needed to submit GonnaKeepThis to the Chrome Web Store and Firefox Add-ons (AMO). Nothing here submits anything.

| File | What it is |
| --- | --- |
| `listing.md` | Name, summary, description, categories, search words |
| `sites.json` | The sites the store edition offers, by browser, written by `pnpm store:sites` from `apps/extension/lib/sites.ts`. The store texts are checked against it and the website copies it |
| `../CHANGELOG.md` | What changed, per release line; the release notes are its section for the line (`pnpm store:notes`) |
| `privacy-policy.md` | The privacy policy for the store release; needs a public URL before submitting |
| `chrome-dashboard.md` | Single purpose, per-permission justifications, data-usage answers |
| `amo-reviewer-notes.md` | Notes to reviewer and build-from-source steps for AMO |
| `../apps/extension/ui/logo.svg` | Icon source (also used in the UI). `pnpm store:icons` renders the extension icons and the store icon |
| `assets/` | Store icon (128, with Chrome's padding) and promo tiles |
| `screenshots/` | 1280x800 screenshots, rendered by `pnpm store:screenshots` |
| `film/` | The 15-second listing film (MP4 for YouTube, looping GIF for the homepage), rendered by `pnpm store:demo` |

## Build the packages

```sh
pnpm package
```

Runs `pnpm check`, then writes to `apps/extension/.output/public/installed/`:

- `gonnakeepthis-<version>-chrome.zip`: upload to the Chrome Web Store
- `gonnakeepthis-<version>-firefox.zip`: upload to AMO
- `gonnakeepthis-<version>-sources.zip`: AMO's source-code upload

The zips are the public store edition (`GONNAKEEPTHIS_STORE=1`, no `GONNAKEEPTHIS_EXTRAS`; parked features stay off, see `apps/extension/lib/parked.ts`). Everything here describes only that edition: no account, no GonnaKeepThis server, AI and sync only with the person's own key or bucket, Report a problem as an email the person sends, and an uninstall page on gonnakeepthis.dev that is a static page recording nothing. `pnpm store:verify` checks that the zips are that edition (its `.edition` marker says `public-store`), that the Firefox id is the public one and Chrome has no `key`, Reddit-only access at install, a Chrome floor, the Firefox data declaration (`websiteContent` only), the listing's summary equal to the manifest description, a reason in `chrome-dashboard.md` for every permission and every optional site the Chrome build can ask for (and none it can't), notices of every third-party package under an allowed licence, store texts that never mention accounts, a server or paid plans and never say "we", and that no file in either build names a GonnaKeepThis service host or a route of its own (the AI providers' addresses are on the public list; the extension calls them with plain fetch). `pnpm package` runs it. The run finishes with `web-ext lint` on the Firefox build. Expect 0 errors and a few warnings from third-party code, explained in `amo-reviewer-notes.md`.

`pnpm package` also rebuilds the Firefox package from the sources zip the way an AMO reviewer does (`pnpm store:rebuild`) and fails unless it comes out byte for byte the same. Every build carries `THIRD-PARTY-NOTICES.txt` (the licence and notice files of every outside package in it, `apps/extension/notices.ts`), and `LICENSE.txt` once the repository has a LICENSE.

Both stores reject a version they have seen. Uploads come from a release line and count plainly (0.1.0, 0.1.1, ...): `pnpm release:version` writes the next one from the `v<version>` tags (docs/release.md); tag each upload. `pnpm store:ready` is `pnpm package` plus what only the person submitting can settle: the licence, the `[PLACEHOLDERS]` below, and a version no store has yet. It fails until those are done.

## Screenshots, promo tiles and the film

One script makes the whole listing from the store edition of the Chrome build, headless:

```sh
GONNAKEEPTHIS_STORE=1 GONNAKEEPTHIS_OPEN_ROOTS=1 pnpm build   # the store edition, with its page roots open so the script can press its buttons
pnpm store:screenshots   # the five screenshots and the two promo tiles
pnpm store:demo          # the same, plus the film (needs ffmpeg)
```

It plays a written script on made-up pages with drawn pictures (`tools/store/pictures.ts`, captions written for it, six of them animated) and invented names, so nothing in the listing is anyone else's. The extension is the real build doing the real thing: the Keep button on a comment thread (served under a reddit.com address so the content script runs, with no site's look), the picker in a team chat, the GIF landing in the conversation. Pointer and keys are drawn into the page, since a headless browser shows neither. Run it again after any change to what these screens show; if a button it presses moves, it stops with an error rather than filming the wrong thing.

Screenshots (1280x800, a headline band over the real screen, because Chrome shows them at 640x400):

1. `1-keep.png`: "Keep the good ones." The Keep sticker on a GIF in a reply, just kept.
2. `2-find.png`: "Find it mid-sentence." The picker in a chat, "friday" typed, the GIF just kept.
3. `3-send.png`: "Send it. It still moves." The GIF sent in the chat.
4. `4-library.png`: "Everything you kept, findable." The library.
5. `5-yours.png`: "Yours, on your computer." The Control Center with Folder on.

The first three are frames of the film, so stills and film always match. Upload them in this order to both stores. AMO takes a caption per screenshot: use each headline.

The film (`film/demo.mp4`, 1280x800, 15 s, no sound): keep, find, send, end card. Chrome takes video only as a YouTube link, shown first in the listing; AMO refuses animated images and has no video slot. `film/demo.gif` (800x500, loops) is the same film for the homepage and the README.

Promo tiles (Chrome only): `assets/promo-small-440x280.png` (required for prominent placement) and `assets/promo-marquee-1400x560.png`.

## Before the first submission

- [x] The policy names who runs it ("Who runs it").
- [x] The policy is public at https://gonnakeepthis.dev/privacy (the website copies `privacy-policy.md`, and its `pnpm upstream` fails when the copy is behind); the listing and the dashboard link it, and the homepage is https://gonnakeepthis.dev. Contact: support@gonnakeepthis.dev.
- [x] Chrome: developer account.
- [ ] Chrome: verified contact email.
- [ ] AMO: developer account, then upload the Firefox zip as "On this site" (listed), with the sources zip and reviewer notes. Desktop Firefox only: leave Firefox for Android unticked (the build declares no Android support, and `store:verify` fails if it returns).

The public Firefox add-on id (`apps/extension/gecko-ids.ts`) is permanent once uploaded or signed. It is a UUID so the name can still change. The first `pnpm sign:firefox` on a release line ties it to the Mozilla developer account that signs it.
