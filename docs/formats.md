# File formats

Your library is yours: both formats below are plain JSON next to plain
media files, documented here so other tools can read them and so they can
outlive this extension. They are a public contract: a change that would
break a reader bumps a version number, and the extension keeps reading
every older version.

## The record (capture), schema 18

One saved item. The source of truth is `packages/core/src/capture.ts`
(Zod); this is a summary.

| Field | What it holds |
| --- | --- |
| `schemaVersion` | `18`. Older records are migrated on read (`packages/core/src/migrate.ts`). A reader that meets a newer version must leave the record alone, not drop or rewrite it. |
| `id` | Random, stable. |
| `contentHash` | SHA-256 of the file bytes, lowercase hex. Names the file. Two records may share one file. |
| `perceptualHash` | Optional 64-bit dHash, hex. Groups variants of one picture. Derived; can be recomputed. |
| `pictureText` | Optional (schema 14). The words written on the picture, read on the device with no AI and no key: `text` (lines, at most 2000 characters; empty when nothing was found) and `reader` (which reader and version read it; a newer reader reads everything again). A search word source only, never shown. Derived; can be recomputed. |
| `createdAt`, `updatedAt` | ISO 8601. |
| `media` | `mimeType`, `byteSize`, optional `width`, `height`, `durationMs`, `animated`, and (schema 4) `stored`: `"file"` when the library keeps the file, `"link"` when only the record is kept and the original is fetched from `source.originalMediaUrl` and checked against `contentHash`; optional `sourceGoneAt` when that source was found gone or changed. Link-only items have no file in exports or buckets. |
| `source` | `site` (`"reddit"`, `"bluesky"`, `"web"` for the right-click menu on any page with the page's host as `community`, `"import"` for files imported from disk with a `file:///<path as picked>` permalink and the folder as `community`), `permalink`, `originalMediaUrl`, optional `author` and `community`, `nsfw`, and optional `closed` (schema 17): the site says only invited people can see that place, such as a private Reddit community. |
| `context` | Text, kept because threads get deleted: optional `postTitle`, `caption` (words posted with the media), `mediaText` (alt text or GIF title), `parentText` (what it replied to), `replies` (a few), `score`; since schema 15 also `above` (comments further up than `parentText`, nearest first, at most two), `postText` (the post's own text when the media sits in a comment) and `flair` (the post's community label). |
| `sightings` | Other places the same file was kept from: `{source, context, seenAt}`, newest last, at most 20. |
| `user` | `tags`, `favourite`, optional `notes`, and optional `notForAi` (schema 17, present only when `true`): the person's mark that no AI outside the device is ever sent this item. Only ever written by the user. |
| `ai` | Optional. Model output (`intents`, `tags`, `description`, `imageText`, `meme`) plus `provider`, `model`, `promptVersion`, `enrichedAt`. Safe to discard and regenerate. |
| `usage` | `count`, optional `lastUsedAt`, and `recent`: the last 20 uses as `{at, site?, replyTo?, query?}`; `query` (schema 16, at most 100 characters) is what the person typed to find it before that pick. `replyTo` and `query` are search word sources, never shown. |
| `made` | Optional (schema 6). A GIF cut in Make: `fromId` (the library item it came from), `recipe` (times, frame rate, size, crop and, since schema 7, `cropKeys` for a moving crop, captions, stickers, and `format`: `"gif"`, `"video"`, or since schema 9 `"image"` for an edited still; since schema 10, `erase` areas where text was taken off the picture and a caption `x` and `color` for text kept where it was; since schema 11, `areas` blurred or pixelated), `madeAt`. |
| `edited` | Optional (schema 8). A picture made by an AI image action: `fromIds` (library items sent, in order: picture 1, 2...), `names` (what the user called them in the prompt), `mode` (`"each"` or `"together"`), `marks` (areas referred to: `input`, `letter`, `x`, `y`, `w`, `h` as shares), `action`, `fields` (what the user typed), optional `template` (prompt with references), `prompt` (as sent), `provider`, `model`, `params`, optional `costUsd`, `editedAt`. |
| `clock` | Optional (schema 12). When each mergeable field was last edited: optional `favourite`, `notes`, `ai`, `made`, `edited`, `file` (`contentHash` with `media`), `source`, `context`, `perceptualHash`, `pictureText` (schema 14), each an ISO time. A hybrid logical clock: an edit's time is its wall time, but at least 1 ms after every time the record already carries, so an edit made after seeing another always orders after it whatever the clocks say. A missing entry means `updatedAt`. A writer that edits a field should set its entry the same way; one that does not just loses the field-level precision. Since schema 13 also `tags`: when the person's own tags last changed. Tags still merge as a set; this time only decides, on a device with no base for the record, whether a person changed it after a delete elsewhere (see the merge table). |
| `added` | Optional (schema 18). Only in a shared shelf's copy of a record: who put it there (`by`, their id on the shelf's server, which the shelf's people list names) and when (`at`, ISO). The first add wins: a merge keeps the earlier one and never drops it. Personal libraries, exports of them and public copies never carry it; keeping a shelf's item in one's own library leaves it out. |

Thumbnails are derived data and are in neither format.

## Export: a zip (`gonnakeepthis-library`, version 1)

    library.json
    files/<sha256>.<ext>      gif, png, jpg, webp, avif, mp4, webm, or bin

`library.json` is `{ "format": "gonnakeepthis-library", "version": 1,
"exportedAt": <ISO>, "captures": [<record>...] }`. Unzipped it is a folder
anyone can browse. Import merges into the library with the sync rules below, without a base
(tags union, other fields by their later edit), and verifies each file
against its hash.

Files are stored, not compressed (pictures and videos already are), in UTF-8
names, with `library.json` last; ZIP64 past 4 GB or 65,535 files. Export
writes the zip around references to the stored files and import reads it
one file at a time (packages/library zip-write.ts, zip-read.ts), so neither
holds the library in memory: `pnpm perf:export` checks it at 5,000 pictures
and 200 MB of video. Import reads zips written by any tool, deflated or not.

### Packs

A pack is an export made to be shared: the same zip, with a `pack` block
in `library.json` (`name`, optional `description`, `author`, `license`)
and records stripped of everything personal (notes, favourite, use history,
other sightings). Source, tags and AI labels stay. On import, items are
matched by file hash, not id: a file already in the library only gains the
pack's tags; a new one gets a fresh id. Every item gets the tag
`pack: <name>`, so the set can be found or removed together. Older
versions ignore the block and import a pack as a plain export.

### Folder copy

Folder (lib/folder-mirror.ts) writes every picture as a plain file
(readable by anyone, no app needed) and, beside them, the same
`library.json` an export holds. It is rewritten when the records change: at
once when pictures were written or removed in that pass, otherwise at most
every 10 minutes (each write is a download, and Firefox shows its panel).
Importing the folder (pick or drop it) finds `library.json` and brings the
whole library back: files are matched to records by hash, not by name, so
renamed files still count. A record whose file is missing comes back as a
link when it has a web source, otherwise it is reported and skipped. Files
in the folder that no record names import as plain pictures.

## Sync: a bucket prefix (`gonnakeepthis-sync`, version 1)

    <prefix>manifest.json
    <prefix>files/<sha256>    no extension; Content-Type is set

`manifest.json` is `{ "format": "gonnakeepthis-sync", "version": 1,
"libraryId": <random>, "updatedAt": <ISO>, "seq": <n>, "captures": [<record>...],
"tombstones": { <id>: <deletedAt ISO> }, "deletedBy": { <id>: <device id> } }`.

`deletedBy` (optional) names the device (its id in `roster.json`) that
deleted each tombstoned record, so other devices can say "deleted on
<device>". Informational only; entries go when their tombstone does, and an
older version that rewrites the manifest drops it.

`seq` (optional, integer) goes up by one on every write, never below the
highest any writer saw. A device refuses a manifest whose `seq` is lower than
one it already saw (an old copy served again). Writers that don't know it
may leave it out; readers then accept the manifest.

A device that would delete many records at once because another device
deleted them (50, or 10 and a fifth of its library) holds those deletes back
and asks; whatever sync does delete is kept in a local trash for 30 days.

Rules for any writer that wants to coexist with the extension:

- Write files before the manifest that points at them.
- Write the manifest conditionally (`If-Match` on the ETag you read, or
  `If-None-Match: *` to create it), and re-read and merge on 412.
- Keep records you cannot read verbatim; never drop them.
- A deletion is a tombstone, not just a missing record; tombstones are
  dropped after 90 days.
- Do not delete a file younger than 7 days that nothing points at: another
  browser may be about to write the manifest that does.

Each browser keeps its own copy of what it last agreed with the bucket
(the sync base, never uploaded) for three-way merges, plus the manifest's
ETag, so an unchanged library costs one HEAD request per sync.

Two copies of one record merge field by field (`packages/core/src/merge.ts`),
so no browser's edit is lost to another's and any number of browsers converge
whatever order they sync in:

| Field | Merge |
| --- | --- |
| `user.favourite`, `ai`, `made`, `edited`, the file (`contentHash` + `media`), `source`, `context`, `perceptualHash`, `pictureText` | Last writer wins by its `clock` entry; equal times: the larger value (canonical JSON). Without entries: the side that changed it since the base, else the later `updatedAt`. |
| `user.notes` | As above, but when both sides changed it since the base, the later text comes first and the other's follows it after a blank line (once, if one contains the other). A note cleared on one side and rewritten on the other keeps the text. |
| `user.tags` | Set, three-way: added on either side stays, removed on either side goes. Without a base: union. |
| `usage.count` | Each side's uses since the base add up. Without a base: the higher. |
| `usage.recent`, `sightings` | Union, newest 20. `usage.lastUsedAt`: the later. |
| `made`, `edited`, `pictureText` | Never dropped once either side has them. |
| `media.stored` | `"file"` if either side keeps the merged file. A better original (`media.originalFoundAt`) wins over the first file. |
| `createdAt` / `updatedAt` | Earlier / later. |
| the record itself | Deleted on one side and edited by a person on the other (tags, favourite, notes, an edit to the picture): the edit wins and the record comes back. What a machine changed meanwhile (AI output, words read off the picture, use counts, sightings, context, a better original) never brings a deleted record back. Without a base (a device that never synced the record), the person's edit must be later than the tombstone, by `clock` (`tags`, `favourite`, `notes`, `made`, `edited`). |

## Settings that follow you (`gonnakeepthis-settings`, version 1)

`<prefix>settings.json`, next to `manifest.json` in the personal sync prefix only (never a shared shelf), through the same store, so it is encrypted when the library is. Older versions never read it.

```json
{ "format": "gonnakeepthis-settings", "version": 1,
  "entries": {
    "saving.store": { "v": "link", "at": "2026-12-03T10:00:00.000Z", "by": "Firefox on Mac" },
    "overlay.hidden.bluesky": { "v": true, "at": "..." },
    "shortcut.open-picker@firefox/mac": { "v": "Ctrl+Shift+Space", "at": "..." },
    "secret.ai.gemini": { "at": "...", "gone": true }
  } }
```

- One entry per setting the user changed; defaults are never written. `at` is a hybrid logical clock stamp like the record clock. `gone` means removed (or back to its default) everywhere; gone entries never expire.
- Merge per entry: the later `at` wins; exact ties go to the larger canonical value, then the larger `by`. No base is needed and every order converges.
- `id@<family>/<computer>` entries are scoped: family `firefox` or `chromium`, computer `mac` or `other` (Windows, Linux, ChromeOS). Only browsers in that scope apply them.
- `secret.*` entries (API keys) are only ever written when the library is end-to-end encrypted; a sync against a plain library removes any it finds.
- `1970-01-01T00:00:00.000Z` marks a value from before settings sync on that browser: any real change beats it, and two different such values are left for the user to pick.
- Entries a version cannot read are carried through unchanged. What maps to which id: apps/extension/lib/settings-sync.ts.

## Encrypted sync (`gonnakeepthis-keys`, version 1)

Optional, chosen when a remote library is created (`packages/sync/src/vault.ts`).

    <prefix>keys.json         plain JSON: the master key, wrapped
    <prefix>manifest.json     encrypted
    <prefix>files/<96 hex>    encrypted; the name is the SHA-256, encrypted

`keys.json` is `{ "format": "gonnakeepthis-keys", "version": 1, "kdf": {
"name": "PBKDF2-SHA256", "iterations": 600000, "salt": <base64> },
"wrapped": { "iv": <base64>, "key": <base64> } }`: a random 256-bit master
key, AES-256-GCM encrypted under the passphrase-derived key. An optional
`"recovery": { "iv", "key" }` holds the same master key encrypted under
HKDF-SHA256(recovery code, info `gonnakeepthis recovery vault v1`), where the
code is upper-cased with everything but A-Z and 0-9 removed. Readers that
don't know it ignore it; rewrapping under a new passphrase keeps it.

From the master key, HKDF-SHA256 (empty salt) derives the content key
(info `gonnakeepthis content v1`, AES-256-GCM) and the name key (info
`gonnakeepthis names v1`, AES-256-CBC).

- Object body: ASCII `GKE1`, a 12-byte random IV, then AES-GCM ciphertext
  with the object's plaintext key (for example
  `gonnakeepthis/manifest.json`) as additional authenticated data.
- File name: the 32-byte SHA-256 encrypted with AES-CBC under the name
  key, zero IV (deterministic, so identical files still share an object),
  written as 96 hex digits.
- Content-Type is always `application/octet-stream`.

The plaintext inside is exactly the unencrypted layout above.

## Shared shelves

A build's extras may open other libraries beside the personal one (shared
shelves, `lib/extras/types.ts`). Each is a remote library in the encrypted
sync layout above, under its own prefix; the extras' own documents describe
what they add there. Records on a shared shelf may carry `added` (see the
record table); readers ignore personal fields that arrive in such a record.

## Usage diary export (`gonnakeepthis-diary`, version 2)

Settings > Usage diary > Export writes one JSON file:
`{ format: "gonnakeepthis-diary", version, exportedAt, extension, installType, suggestStats, events }`.
`events` are oldest first; their shapes are the Zod schemas in
`packages/library/src/diary/events.ts` (`kind`: keep, picker-open, picker, pick,
library, problem, switch, lifecycle, snapshot, finder, arrived, editor). By
design they hold no comment text, no item ids and no addresses; search words
only when the user allowed it. Hosts are written without `www.`; an extension
page's host (its random install id) is written as `extension`.
The diary lives in its own IndexedDB database (`gonnakeepthis-diary`), apart
from the library: it is never synced and never part of the library zip.

Added in version 2 (version 1 files stay readable; every addition is a new
kind or an optional field or enum value):

- `keep.via`: `maker` (a GIF, clip or picture made in the editor) and
  `ai-edit` (a picture an AI action made in the editor), besides `button`,
  `keyboard`, `menu`, `link-menu`, `import`, `drop`.
- `pick.from`: `popup` and `sidebar`, apart from `picker` (the in-page picker),
  `library` and `detail`.
- `finder`: the toolbar popup or the sidebar. `{ surface: popup|sidebar,
  phase: open|close, host? }`; a close adds `ms` (how long it was open),
  `searches`, `typed`, `words` (in the last search) and `picks`. The page holds
  a port open to the worker, which writes the close when the port drops.
- `arrived`: pictures that came from another device by sync, `{ by: "sync",
  count, removed? }`. Counts only. Keeps made on this device are `keep`
  events, so the two can be told apart.
- `editor`: `action: open` (`from`: item, again, web, file; `media`),
  `made` (`format`: gif, video, image; `features`: trim, captions, stickers,
  crop, moving-crop, erase, hide, speed, reverse, boomerang, once; `result`),
  `ai` (`tool`: erase-text, ask, fix-area, translate; `provider`: gemini, fal,
  openrouter, openai, browser, tagging; `result`: done or failed; `costUsd`;
  `ms`; `problem`). Never the prompt, the caption text or the picture.
- `library.action`: `ai-tag` (AI tagging asked for by hand; `value`: some,
  again, all; `count` queued).
- `switch.what`: `sync` (`value`: where to, such as r2 or a target a build's extras bring) and
  `folder-copy`.
- `lifecycle`: an event that repeats the last one (same kind, version, install
  type, browser and library size) within 10 minutes is not written again, so a
  developer build reloaded several times in a row is one `update`.

## Every version keeps opening (`packages/compat`)

Libraries saved by every version so far are kept in
`packages/compat/fixtures`: records of each schema version (cut from
`src/samples.ts` by that version's own schema, read from git), the
extension database as each of its layouts left it, an export and a pack
zip, a bucket a sync wrote (plain and end-to-end encrypted), the settings
file, and the extension's own stored settings (sync setup, AI keys, folder
copy) in each shape they had. `compat.test.ts` (and
`apps/extension/lib/compat-storage.test.ts`) open all of them with the
current build and fail if anything is dropped or changed on the way. They
run in every `pnpm test`, so in `pnpm land`.

The fixtures are history: never edit or delete one
(`fixtures.lock.json` holds their hashes). When a stored shape changes,
add the new field to `samples.ts`, add the version's commits to `ERAS` in
`make-fixtures.ts` once it is on main, and run
`pnpm --filter @gonnakeepthis/compat fixtures`, which only adds files. The
test fails while a schema or format version has no fixtures.

### When a newer library meets an older build

Two browsers on one library at different versions, or an older build loaded
again after a newer one. The rule is that the older build leaves what it
cannot read alone and never writes an older shape over it:

| What | The older build |
| --- | --- |
| A record of a newer schema, in its database | Lists it as unreadable, shows the rest, refuses to overwrite or edit it. |
| A record of a newer schema, in a bucket | Leaves it out of the merge and writes it back byte for byte on every sync; says how many it could not read. It sends and receives nothing for those until updated. |
| A newer sync format version | Refuses the manifest and stops syncing; nothing is written. |
| A new top-level manifest field | Drops it when it rewrites the manifest. So such a field must be optional and safe to lose, or come with a format version bump. |
| A setting it does not know, in `settings.json` | Carries it through unchanged. |
| The database at a higher layout version, with tables it does not know | Opens it (Dexie 4 adapts to the installed version). |
| Its own stored sync setup or folder copy, written by a newer build | Reads each value on its own: an unreadable value falls back alone, unknown fields are kept and written back, an unknown kind of storage turns sync off on that browser without losing keys or tokens. |
| A newer record in an export zip | Reports it and imports the rest. |

So update every browser on one library together; until then each shows its
own older copy of what the newer one changed.
