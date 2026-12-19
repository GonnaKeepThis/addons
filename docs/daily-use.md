# Living with it: daily install and the usage diary

## Commands

Run from the repo root.

| Command | What it does |
| --- | --- |
| `pnpm ff` | Firefox build, then prints the `manifest.json` path for about:debugging#/runtime/this-firefox > Load Temporary Add-on (copied to the clipboard on a Mac; Cmd+Shift+G in the file dialog to paste it). After the first load, rerun and press Reload there. Same as `pnpm load:firefox`. |
| `pnpm load:chrome` | Chrome build, then prints the folder for chrome://extensions > Load unpacked. After the first load, rerun and press the reload arrow. |
| `pnpm dev:firefox` / `pnpm dev:chrome` | Opens a fresh browser profile with the extension and rebuilds and reloads on every save. The profile is throwaway, so its library is too. |
| `pnpm build:firefox` / `pnpm build:chrome` | Build only, into `apps/extension/.output/public/` (see Editions below). |
| `pnpm zip:firefox` / `pnpm zip:chrome` | Store zip for one browser (Firefox also writes the AMO sources zip), path printed. No checks. |
| `pnpm test` / `pnpm test:watch` | Unit tests, once or on every save. |
| `pnpm e2e` | Every headless browser check, several at once, one line each (`pnpm e2e picker sync` for some, `pnpm e2e --area sync` for an area, `pnpm e2e:<name>` for one with its own output). Logs in `tools/e2e/out/logs/`. |
| `pnpm e2e:firefox` | The layout and keyboard checks of `e2e:lists` and `e2e:enter` in the Firefox from /Applications, headless, with a fresh profile (`FIREFOX_HEADLESS=0` to watch). Builds first. |
| `pnpm quick` / `pnpm land` / `pnpm full` | The test tiers, below. |
| `pnpm check` | Typecheck, tests and every build, no browser checks. Part of `land` and `full`. |
| `pnpm sign:firefox` | Signed unlisted Firefox build that stays installed (below). Takes minutes. |
| `pnpm package` | Release: `check`, both store zips, sources zip and the Firefox lint. |
| `pnpm release` | `full`, then `package` and `store:screenshots`. Before a store upload. |
| `pnpm clean` | Deletes `apps/extension/.output/`. |

## Test tiers

Each tier includes the one before. "What changed" means this branch since it left `origin/main`, plus anything not committed yet (`--base <ref>` to compare with something else).

| Tier | When | What | Takes |
| --- | --- | --- | --- |
| `pnpm quick` | While working, after each change | Unit tests related to the changed files (`vitest related`), typecheck of the touched packages and every package depending on them. `--e2e` also builds and runs the affected browser checks. | 5-10 s (a change in `packages/core` touches everything: ~30 s) |
| `pnpm land` | Before every fast-forward of `main` | `pnpm check` (typecheck, all unit tests, Chrome and Firefox builds), the extras checks (Editions, below), then the browser checks for the areas the branch touches, and the 5,000-picture speed check when the picker, the library page or storage changed. Warns when the branch doesn't contain `origin/main`. `--all` runs every browser check. | 1-3 min (+2 with the speed check) |
| `pnpm full` | Once a day, and as the last land of a feature | `pnpm check`, every browser check, the real-Firefox checks when Firefox is installed (a Mac), speed at 5,000 pictures and importing 1,000 files (both fail over budget). | ~7 min |
| `pnpm release` | Before a store upload | `full`, the store package and lint, store screenshots. Then by hand: one gentle live Reddit pass on a Mac. | ~5 min |

The workflow: feature branch, `pnpm quick` while working, rebase on `origin/main`, `pnpm land`, fast-forward `main`. Run `pnpm full` instead of `land` when the change is the last of a feature or touches shared code (`land` already runs every browser check then). Run `pnpm e2e:firefox` on a Mac for anything Firefox-sensitive in the UI.

Which browser checks a change runs comes from two places: each check's areas in `tools/e2e/suites.ts`, and the path rules in `tools/tiers/changes.ts`. A path no rule knows runs every check, so a new folder costs time until it gets a rule. A new browser check runs in no tier until it's listed in `suites.ts`.

`pnpm land` and `pnpm full` also typecheck and build once with `lib/extras/fixture.ts` in place of the extras (into a scratch folder, `.output/fixture/`), so a change to a hook shows at once; with `GONNAKEEPTHIS_EXTRAS` set they typecheck and build that edition too.

Speed at scale (`tools/perf`): `pnpm perf:scale [N]` draws a library of N pictures (stills, GIFs, videos, no third-party memes) and times the picker on a page (worker awake and asleep), the popup and the library against budgets in `tools/perf/scale.ts`; the picker's promise is open and searchable in under 200 ms at 5,000. Machines differ, so a fixed yardstick of work is timed first and a slower machine than the one the budgets were set on gets budgets that much larger (printed as `budgets x 1.3`), never smaller. `--keep <dir>` seeds once and reuses it while tuning, `SCALE_EXTENSION=<dir>` measures another build for before/after. `pnpm perf:import [N]` times importing a drawn folder, the same folder again, and it as a zip; `pnpm perf:sync [N] [ms]` times a first sync against an in-memory bucket with a delay per request (no real bucket, no bandwidth).

Browser checks run side by side (one per core, 2 to 6; `-j N` to change), each in its own browser and profile, slowest first by the last run's times. Unit tests share workers between files (`isolate: false`); a test that passes alone but fails in the run is leaking state, so check with `pnpm exec vitest run --isolate`. Typecheck is incremental (`*.tsbuildinfo`, ignored by git), so the second run is much faster than the first.

## Firefox, installed for good

A temporary add-on (about:debugging > Load Temporary Add-on) is removed when
Firefox quits, and its library with it. For daily use, install a signed build:

1. Once: create an API key pair at https://addons.mozilla.org/developers/addon/api/key/
   (Mozilla developer account). Keep it out of the repo, e.g. in your shell profile
   as `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`.
2. `pnpm sign:firefox` builds, uploads as **unlisted** (not published, no
   listing) and downloads the signed file to `apps/extension/.output/public/signed/`.
   The public edition is signed from a release line only, as the store
   edition with the store's Firefox id (docs/release.md); a build with
   extras signs from anywhere, under its own ids.
3. Firefox > Add-ons and themes > gear menu > Install Add-on From File, pick the `.xpi`.

To update, run step 2 again and install the new file over the old one: same
add-on id, so the library, settings and diary stay. Each run gets its own
version, because AMO signs a version only once: the last store upload's
version (or `0.0.0` before the first) with the hours since 2026 as a fourth
part (`0.1.0.8500`). That sits above the upload and below the next one, so
store versions stay plain (`0.1.0`, `0.1.1`) and the store's copy installs
over a signed one (docs/release.md).

For quick test rounds `pnpm ff` is enough: a temporary add-on, no signing.
It has an id of its own (`dev-build@gonnakeepthis.dev`; only store zips and
`pnpm sign:firefox` carry the real one), so it runs beside an installed copy
with a library of its own: turn the installed one off in Add-ons while testing
to avoid two sets of buttons. The ids differ on purpose: removing a temporary
add-on (Firefox quitting does it) can erase the library of an installed copy
with the same id (Firefox 161, `tools/firefox/lifecycle.ts`).

A Firefox build refuses to overwrite a folder that holds another add-on id
(`wxt.config.ts`, `refuseIdSwitch`): Reload in about:debugging would swap in a
different add-on with an empty library, and the old one going away can erase
the library it had. Installed builds
(store zips, `pnpm sign:firefox`) are written to `apps/extension/.output/public/installed/`
so they never land in the folder `pnpm ff` loads. To switch ids on purpose:
sync or copy the library to its Folder first, build with
`GONNAKEEPTHIS_NEW_ID=1`, and use Load Temporary Add-on, not Reload.
A temporary add-on can keep its data across restarts if
about:config has `extensions.webextensions.keepStorageOnUninstall` and
`extensions.webextensions.keepUuidOnUninstall` set to true. The library page
shows a banner with a Back up button while the extension runs as a temporary
add-on in Firefox.

Uninstalling deletes everything. Library > Export makes a zip that Import (or
dropping it on the library) restores, tags and uses included.

## Editions and output folders

One source builds two editions. The public edition is this repository as it
is. A build with extras takes a folder named by `GONNAKEEPTHIS_EXTRAS`: its
`index.ts` stands in for `apps/extension/lib/extras/none.ts` (the `#gk-extras`
import), its `manifest.ts`, if any, gives Firefox ids and
more Firefox data permissions (`lib/extras/types.ts`), and its `style.css`,
if any, loads on each page right after the extras, before the page's own
styles (never in the background).

Each edition builds into folders of its own, so a browser that loaded one
never gets the other on a reload (Chrome's id for an unpacked add-on comes
from its folder, Firefox keeps a library per id):

| | Public edition | With extras |
| --- | --- | --- |
| `pnpm build`, `pnpm ff`, `pnpm load:chrome` | `.output/public/chrome-mv3`, `.output/public/firefox-mv2` | `.output/chrome-mv3`, `.output/firefox-mv2` |
| Store zips, `pnpm sign:firefox` | `.output/public/installed/` | `.output/installed/` |
| Firefox id, test build | `dev-build@gonnakeepthis.dev` | from its `manifest.ts` |
| Firefox id, installed | `{799149b6-5549-4c54-af88-32c9d503afb9}` | from its `manifest.ts` |

(Paths under `apps/extension/`.) Beside each browser folder a marker,
`<folder>.edition`, says what was built there: `public`, `public-store` or
`extras`. Before building, Chrome and Firefox builds alike read it and refuse
to put one edition into a folder that holds the other. A folder with no marker,
or one with the older `own` or `store` in it, counts as `extras`.
`GONNAKEEPTHIS_NEW_EDITION=1` builds anyway, for a folder nothing has loaded.
`GONNAKEEPTHIS_OUT_DIR` puts a build in another folder altogether.

The tools that load or pack a build (browser checks, `pnpm ff`, speed checks,
`store:verify`, screenshots) find it in `tools/ext-dir.ts`: the public folders,
the folders with extras when `GONNAKEEPTHIS_EXTRAS` is set, or the folder
`GONNAKEEPTHIS_EXT_DIR` names (holding `chrome-mv3` and `firefox-mv2`).
`pnpm store:verify` fails unless both store builds are `public-store`, with
exactly the public Firefox id (`apps/extension/gecko-ids.ts`), no Chrome
`key`, `websiteContent` as the only optional Firefox data, and only listed
addresses and no route of their own in any built file
(`tools/lint/public-names.ts`). `GONNAKEEPTHIS_DENY=<file>` adds patterns
another repository keeps out, one regular expression per line.

## Your pictures as files

Settings > Folder writes every kept picture into `Downloads/GonnaKeepThis/`
as an ordinary file, and keeps doing it for each new keep. Drag a GIF from
Finder into WhatsApp or any other app and it arrives moving; the browser's
clipboard can only carry a still. "Show file" in a picture's detail view opens
Finder at its file.

The browser writes the files through its downloads feature, so:

- The folder has to be inside Downloads.
- The copies appear in the browser's downloads list. Unkeeping a picture
  deletes its file (after a few seconds, so Undo still works) only while that
  list still has the download; after clearing the download history, unkept
  pictures stay in the folder.
- Firefox opens its downloads panel for each new file. Set
  `browser.download.alwaysOpenPanel` to false in about:config to stop it.
  Chrome's download bubble is kept quiet.
- Deleted or moved a file yourself? "Write everything again" puts the whole
  library back.
- Pictures kept as a link only have no file to copy.

## The usage diary

Settings > Usage diary. On by default for developer installs (unpacked, or a
temporary add-on), off otherwise; the switch says which. A developer install
writes that default down. A signed Firefox build counts as a normal install
(and no longer shares storage with `pnpm ff` builds), so turn it on there once.

It records, on the device only: keeps (how, from which site, post or comment,
result; Make and AI edits included), pictures that arrived from another
device by sync (counts only), the toolbar popup and sidebar opened and closed,
the editor opened, what was made with which features, AI actions run (which,
by whom, cost, failures), picker sessions (how opened, reply box kind, whether it was ordered
for the reply, time to pick, how it ended, the pick's position), picks (action,
which fields the search words matched, suggested vs plain rank, the comment's
situation name, a description of the item without its id), library-page
finding and tidying, problems, switches flipped, installs and starts with the
library size (a lost library shows up as a shrink), and a daily snapshot of the
library's shape including how many pictures sit near one of the 100 seed meme
templates.

What it should answer after a few weeks:

- Does template matching matter? Snapshot `templateNear`/`templateClose` against
  `hashed`, and `item.template` on picks.
- Do reply suggestions beat plain order? `pick.suggestedRank` vs `plainRank`
  (also summarised in Settings > Quick picker).
- What gets kept, from where: `keep.site`, `keep.from`, `keep.community`.
- How things are found: picker sessions `typed` vs first screen, `pick.matched`,
  library searches vs browsing.
- Which features get used: `editor` events (`features` on `made`, `tool` on
  `ai`), `library` `ai-tag`, `switch` for sync and the folder copy, `finder`
  for the popup and sidebar against `picker` for the in-page picker.
- Where it gets in the way: `problem` events, picker sessions that end
  `escaped`/`clicked-away`, `insertFailed`, keep buttons switched off per site.

Export it from Settings as JSON; the format is in docs/formats.md.
