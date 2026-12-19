# M1 Reddit findings

New Reddit (www.reddit.com) builds each post and each comment as a light-DOM custom element, and a reply sits inside its parent comment. The adapter can therefore find any media by walking up to the nearest `shreddit-comment` or `shreddit-post`. Images are plain `<img>`. GIFs and videos are `<shreddit-player>` elements that keep their `<video>` in a shadow root. That shadow root is why the Keep button never appeared on GIFs before this change.

These findings come from five threads (r/funny, r/pics, r/interestingasfuck, two in r/gifs), opened logged out in Chrome for Testing with the extension loaded (`pnpm live`), on 2026-11-27. The recorded pages are in `packages/adapter-reddit/fixtures/recorded/`.

## What changed in the adapter

The live test of the Keep flow found three failures. All three are fixed, and each fix has a test against the recorded fixtures.

1. The Keep button was invisible everywhere. Reddit's stylesheet hides every custom element that is not registered (`:not(:defined) { visibility: hidden }`, in a cross-origin sheet). The button's host, `<gonnakeepthis-save>`, is never registered, and page styles on a host beat the `:host` rule inside it. The host now sets `all: initial` and `visibility: visible` inline with `!important` (`apps/extension/lib/save-button.ts`).
2. GIFs got no button. The pointer event's target is the `<video>` inside the shadow root of `shreddit-player`, and `closest()` stops at a shadow root, so no owner comment was found. `ownerOf` and `candidateFor` now walk across shadow roots, and anything inside a player stands for the player (`packages/adapter-reddit/src/dom.ts`).
3. Comment images saved a 403 page, or failed. Previews are named `preview.redd.it/<title-slug>-v0-<id>.<ext>`, and the old code kept the slug, which i.redd.it rejects with 403. `previewToOriginal` now keeps only the id: `i.redd.it/<id>.<ext>`.

The adapter also reads the context from the page now (`contextFromDom`). Logged out, every `.json` URL answers 403 (see C), so without this fallback a save had no post title, parent or replies at all. The thread JSON still wins when it loads.

After the fixes, Keep saved all five test cases live, and the library page showed each one with its full-size file:

| Case | Saved file | Size |
| --- | --- | --- |
| Image post | `i.redd.it/<id>.jpeg`, image/jpeg | 468×468 (the original is that small) |
| Comment image | `i.redd.it/<id>.jpeg`, image/jpeg | 860×483 |
| Image reply nested in a comment | `i.redd.it/<id>.jpeg`, image/jpeg | 1282×1341 |
| Reddit-hosted GIF post | `i.redd.it/<id>.gif`, image/gif, 8.2 MB | 800×400 |
| Giphy comment | `external-preview.redd.it/<hash>.gif?…&s=…`, image/gif | 354×200 |

## A. Media in the DOM

A post is `shreddit-post`. Its attributes carry what the adapter needs: `id` (`t3_…`), `permalink`, `post-title`, `post-type` (`image`, `gif`, `video`, `text`…), `content-href` (for image and GIF posts, the original file on i.redd.it), `score`, `author` and `subreddit-prefixed-name`. The media sits under `[slot=post-media-container]`:

- An image post has `img#post-image` (a preview.redd.it URL) and a second copy marked `role="presentation"` as a blurred backdrop. The lightbox copy (`.lightboxed-content zoomable-img img`) already points at i.redd.it, but it is hidden and loads lazily. The adapter takes `#post-image` and saves `content-href`.
- A GIF post has `shreddit-player` with `src` set to a preview MP4 (`preview.redd.it/<id>.gif?width=800&format=mp4&s=…`), a `<source>` child, and a poster `img[slot=poster]`.
- The post media is unmounted when it scrolls out of view: `shreddit-media-lightbox-listener` then holds only a `<div>` with a fixed height. A capture must read the element while it is on screen, which hovering already guarantees.

A comment is `shreddit-comment`. Its attributes are `thingid` (`t1_…`), `postid`, `parentid` (on replies only), `depth`, `permalink` (`/r/<sub>/comments/<post>/comment/<id>/`), `score`, `author`, and `content-type`. The `content-type` attribute says what the comment holds before any child is read: `text`, `image`, `giphy` or `video`. The comment's own text is in `#<thingid>-comment-rtjson-content`, which excludes its replies. A reply is nested inside its parent comment's `details`, with `slot="children-<parent thingid>-<n>"` and `parentid` set.

Comment media, by `content-type`:

- `image`: `figure.rte-media > a[href=preview] > img[alt="Comment Image"]`, with a signed preview.redd.it URL at width 860 and a srcset.
- `giphy`: `figure.rte-media > a[href=external-preview.redd.it/<hash>.gif?auto=webp&s=…] … shreddit-player[gif]`, which plays `external-preview.redd.it/<hash>.gif?width=<w>&format=mp4&s=…`.
- `video`: `shreddit-player` with an HLS playlist (`v.redd.it/link/<post>/asset/<id>/HLSPlaylist.m3u8`). The adapter skips it, because a stream of segments is not one file.

Shadow DOM matters only for players. `shreddit-player` keeps `<video>` and its controls (`shreddit-media-ui`) in an open shadow root, and the pointer event's target is that inner `<video>`. Posts, comments, images and links are all light DOM, so `querySelectorAll` finds everything else.

Comments load lazily. Scrolling to the bottom loads the next batch through a `faceplate-partial[loading=action]` with `src="/svc/shreddit/more-comments/<sub>/t3_<post>?…"`, and the new `shreddit-comment` elements are inserted into a `section` inside `shreddit-comment-tree` (about 10 per scroll). The Keep button needs no observer, because it uses delegated `pointerover` on the document. An observer for other features would watch `shreddit-comment-tree` with `childList` and `subtree`, and look for added `shreddit-comment` nodes.

Reddit also injects ads into the comment tree (`shreddit-comment-tree-ad`, `shreddit-comments-page-ad`) with preview.redd.it images and v.redd.it players. They sit outside any `shreddit-comment` or `shreddit-post`, so the owner check already skips them.

## B. Original files

The test fetched each file from the extension's service worker (where `handleSave` runs), with the default `Accept` header and no cookies. Logged out, the results were:

| URL | Result |
| --- | --- |
| `i.redd.it/<id>.jpeg` / `.gif` | 200, image/jpeg or image/gif, the original. |
| `i.redd.it/<slug>-v0-<id>.jpeg` | 403, text/html. |
| `preview.redd.it/…?width=…&s=<sig>` (as in the page) | 200, a resized copy (a JPEG, or an MP4 for `format=mp4`). |
| `preview.redd.it/<id>.jpeg` without `s=` | 403, text/html. Previews only work signed. |
| `external-preview.redd.it/<hash>.gif?auto=webp&s=<sig>` (Giphy link) | 200, image/gif. |
| `external-preview.redd.it/<hash>.gif` without `s=` | 403, text/html. |
| The same Giphy link with `Accept: text/html` | 200, text/html: a redirect to the viewer page `www.reddit.com/media?url=…`. |

So a preview.redd.it URL can be rewritten to i.redd.it by its id, but an external-preview URL cannot: it is kept exactly as the page has it, signature included. No referrer or cookie is needed for either host. The viewer page that a normal click opens is served only when the request asks for HTML, so the worker must never send `Accept: text/html`. `handleSave` already rejects an HTML response as a second guard.

A Giphy GIF saves as Reddit's proxied copy, and that copy may be smaller than Giphy's original. The live case was 354×200 and 657 KB. The page never shows the Giphy id: it is not in the DOM, the attributes or the inline scripts. Only the thread JSON (`media_metadata["giphy|<id>"]`) would give it, and logged out the JSON is blocked. `giphy.com` hosts are therefore not in `host_permissions`, because nothing fetches from them yet.

## C. Thread context

Logged out, every JSON route answers 403 with an HTML block page that says "You've been blocked by network security". This covers `<thread>.json`, `<comment permalink>.json?context=1`, `/r/<sub>/top.json` and `/api/info.json`. The page itself and `/svc/shreddit/comment/<thingid>` (an HTML fragment) still load.

So the adapter reads the context from the page first:

- the post title from `shreddit-post[post-title]`;
- the parent from the comment whose `thingid` equals the owner's `parentid`, or the post title for a top-level comment;
- the replies from `shreddit-comment[parentid=<owner thingid>]` (for a post, the `depth="0"` comments), the highest `score` first, up to five, and only those already loaded;
- the score and the author from the owner's attributes.

If the thread JSON loads, its values replace these. The JSON parsing (`thread.ts`: `media_metadata`, Giphy entries, `replies`) is still built on the documented listing shape and is not verified against a real response.

## D. Composer

Not verified in M1, because the reply box only opens for a logged-in account. It was verified later; see "Logged-in verification" below.

## What is not verified

1. The thread JSON shape, and where comment media metadata and Giphy ids live in it. This needs a logged-in session.
2. A Reddit-hosted GIF inside a comment. None of the five threads had one: every animated comment was Giphy. The code maps such a player's preview MP4 to `i.redd.it/<id>.gif`, as it does for GIF posts.
3. Giphy originals at full size, which needs the Giphy id from the JSON.
4. Galleries and NSFW posts. `nsfw` stays `false` unless the JSON loads.
5. The composer (D).

## Recommendations

1. Keep the page as the primary source and the JSON as an upgrade. The page alone gave the full-size file for every Reddit-hosted image and GIF, and gave usable context, with no request beyond the file itself.
2. When a logged-in session is available, record one thread JSON with a comment image and a Giphy comment. Then check `thread.ts` against it, and decide whether to fetch Giphy originals (that would add `*.giphy.com` to `host_permissions`).
3. Treat `content-type` on `shreddit-comment` as the cheap first filter for a future observer or a "save all reactions in this thread" feature.

## Live verification 2

A second live run on 2026-11-27 checked the features added since M1 (the renamed GonnaKeepThis build with the sticker-shop UI, the quick picker, opt-in Bluesky and the Firefox consent prompt). Everything ran logged out, in Chrome for Testing 153 (`pnpm live`) and in Firefox 161.

### What passed

- Reddit Keep. On real threads the button appears at the top right of the media, plays confetti, and saves the full-size file with its context. The four cases were a post image (the 3064×4080 original), a Reddit-hosted GIF post, a Giphy comment and a comment image. The page console shows only Reddit's own noise: the blocked `.json` request (403, expected logged out) and Google sign-in messages.
- Quick picker on Reddit. It renders with its logo and styles. Reddit's CSP blocks nothing, because no `securitypolicyviolation` event fires and the console shows no CSP error. Searching, Enter on an animated item (Download, Copy link; Copy still was removed later), and Enter on a still all work, and the picker then closes. Logged out there is no reply box, so it sits in its fallback place: centred, 15% from the top.
- Bluesky. Turning it on registers the content script (`site-bluesky`). Keep on a real bsky.app post saves the original from `cdn.bsky.app/img/feed_fullsize/...@jpeg` (1200×1600), with the post text, the image's alt text and the replies. Turning it off unregisters the script, and new bsky.app tabs get no button.
- Firefox 161 (temporary add-on). Keep saves on a real Reddit thread, and the library lists the item. Before any answer, the extension holds no `data_collection` consent. A prompt left unanswered grants nothing, and the AI settings are not saved. With the prompt answered yes, Firefox grants `websiteContent` and the provider's origin, and the settings are saved. The provider pointed at localhost, so nothing left the machine.

### What was fixed

1. Bluesky was not opt-in at all. WXT adds the `matches` of a runtime-registered content script to the required host permissions, so every install granted `https://bsky.app/*` in both browsers. Turning Bluesky off then failed with "You cannot remove required permissions". The manifest hook in `wxt.config.ts` now removes opt-in site origins from the required lists, and `tools/e2e/bluesky.ts` asserts that the built manifest does not require bsky.app.
2. The live browser ran a stale service worker. Chrome keeps an unpacked extension's worker script in the profile and reuses it while the version is unchanged. After the rename, every Keep click failed with "Cannot read properties of undefined (reading 'ok')": the old worker only knew the old message names, so it answered nothing. `tools/live/browser.ts` now deletes the profile's `Service Worker` folder before each launch. Logins are not affected. Store installs are not affected either, because every upload bumps the version.
3. The picker e2e test failed on macOS. It selected the search text with `Control+A`, which does nothing on a Mac. It now uses `ControlOrMeta+A`.

### What is still not verified

1. Clicking the browser's own permission prompt. It is browser UI, which page automation cannot reach. In Chrome, Bluesky was therefore tested with a copy of the build that grants bsky.app up front (the method `pnpm e2e:bluesky` uses). The Allow and Deny buttons themselves, and the removal of the permission when Bluesky is turned off in the real build, still need one manual run.
2. A Bluesky GIF. GIFs there are Tenor embeds or videos, and the tested posts had none.
3. The picker anchored to a real reply box, and inserting into it. Both need a logged-in account (spike D).
4. Reading the clipboard back after a copy on a live page. The page cannot read the clipboard while the test window is in the background. The copy itself is covered by `pnpm e2e:picker`.
5. The sync consent on Firefox. It uses the same request as AI (`requestAccess` with `data_collection`), but only the AI path was clicked through.

The recorded fixtures were not refreshed. A fresh recording of the Giphy thread has the same media markup; the only differences come from replies that had not loaded yet.

## Live verification 3

A third live run on 2026-11-27 checked right-click "Keep this", link-only saving, bulk import and encrypted sync, logged out, in Chrome for Testing 153 and Firefox 161.

### What passed

- Keep this on Giphy, Tenor, Imgur and a Guardian front page, in Chrome and in Firefox. Each save landed in the library with the page title as context, the host as its place, and the alt text or caption where the page has one. The in-page toast says "Kept! It's in your library.", and a failed download says "Could not keep it" with the reason. Wikimedia Commons answered the first page load with 429 (too many requests), so it was left out rather than retried. Playwright cannot open the browser's context menu, so the test called the menu's click handler (`__gonnakeepthisKeepClick`) with the data Chrome passes. A copy of the build granted the page origins, as a real click does through activeTab, and left the media hosts ungranted.
- Link-only saving on Reddit (a post image, a comment image, a Giphy comment) and on Bluesky. Each item is stored as a link, with a thumbnail and no file. Using it from the picker or the library fetches the original and, with "keep the file of anything I use" on, keeps it (`stored` becomes `file`). Pointing an item at a dead i.redd.it URL and copying it marks the source gone and says so. Link-only was turned off again afterwards.
- Bulk import of a folder and of a zip of drawn test images. Subfolder names became tags (`happy`, `sad`).
- Encrypted sync against a local MinIO container, with no cloud account. With no remote configured, nothing is stored or sent. Browser A created the remote library and sent its items. The bucket holds an encrypted manifest (`GKE1` header), files under hashed names, and a `keys.json` wrapped with PBKDF2. Browser B was refused with a wrong passphrase ("Wrong passphrase for this encrypted library.") and received both items with the right one.

### What was fixed

1. Keep this saved previews instead of originals on reaction hosts. Giphy showed a 330×480 WebP rendition, Tenor its 220×231 "tiny" GIF (`AAAAM`), and Imgur a 435×772 thumbnail (`_d.webp?maxwidth=520`). The generic adapter (`knownOriginal` in `packages/adapter-web`) now maps them to the full files: `i.giphy.com/<id>.gif`, Tenor's `AAAAC` GIF, and Imgur's bare id with `.gif` (Imgur serves the original whatever extension is asked, and `.gif` keeps animations). If a mapped original cannot be downloaded, the clicked file is saved instead.
2. A link-only item whose source was found gone kept offering to fetch the file until the library was reopened. Marking the source gone does not change `updatedAt`, so the library's reload saw no change. The library now counts the gone mark in its change check and reloads after a failed copy or download.

### What is still not verified

1. The browser's own context menu and permission prompt. Both are browser UI, which automation cannot click. The access prompt on a second click is covered by `pnpm e2e:keep` against a local host that sends no CORS headers; none of the real hosts refused a download.
2. The page-fetch fallback ("in-page retry") on a real site. Every real host let the worker download directly.
3. The Guardian saved the 465-pixel crop the page shows. Its image service can serve larger sizes, but there is no mapping for it.
4. Imgur captions are noisy: the generic adapter picked up the gallery's menu text ("Options Menu… Copy Link Download").
5. Reddit's signed preview hosts (`preview.redd.it`, `external-preview.redd.it`) answer a dead link with 403 and an HTML page, which link-only reports as a failure, not as "gone". `i.redd.it` answers 404, which is reported as gone. An image from a deleted post was still served by `i.redd.it` hours later, so a deletion does not show at once.

## Logged-in verification

On 2026-11-27 the checks that need an account ran in Chrome for Testing with a throwaway Reddit account, logged in by hand. Nothing was posted, voted, joined or changed. Every draft that received text or a picture was discarded through Cancel and Reddit's "Discard" confirmation, and checked empty afterwards.

### A. Thread JSON

Logged in, `<comment permalink>.json?raw_json=1&context=1` returns the listing from the content script. Three samples are recorded and scrubbed in `packages/adapter-reddit/fixtures/recorded/thread-*.json`: an image post with a comment image nested under a Giphy comment, a top-level Giphy comment, and a Reddit-hosted GIF in a reply. The scrubber (`scrubJson` in `tools/live/scrub.ts`) also empties the session's `modhash` and resets the viewer's fields (`likes`, `saved`, `clicked`, `visited`, `hidden`).

The JSON differs from what `thread.ts` assumed in two ways, and both are fixed:

1. `media_metadata[id].s.u` (and `s.gif` for stills) is a resized preview (`preview.redd.it/<id>.jpeg?width=860&format=pjpg`), not the original. Reddit-hosted media now resolve to `i.redd.it/<id>.<type>`, with the type taken from `m`. For GIFs, `s.gif` already is the `i.redd.it` file, and the MP4 stays as a fallback.
2. Every Giphy entry in the sampled threads (27 in r/pics, 20 in r/gifs) is `{"status": "invalid"}`, with no URLs at all. The key `giphy|<id>` is all Reddit gives, and it now resolves to `i.giphy.com/<id>.gif`.

Parent and reply texts now drop the media markup Reddit writes into comment bodies (`![gif](giphy|…)`, a bare preview link). A parent that is only a picture has no words, so `parentText` stays empty. That matches what the page path gives.

### B. Originals through the JSON

With the JSON loaded, the JSON wins over the page. Live, a Giphy comment saved `i.giphy.com/<id>.gif` at 480×268 instead of Reddit's proxied copy. A comment image saved `i.redd.it/<id>.jpeg`. A Reddit-hosted GIF inside a reply (r/gifs) saved `i.redd.it/<id>.gif` at 720×480, with its parent's words and its reply. No new host permission was needed: the worker could download from `i.giphy.com`.

### C. Reply box (spike D)

The reply box is a `shreddit-composer`. Its editor is a Lexical `div[slot=rte][contenteditable][data-lexical-editor]` in the light DOM, and the toolbar lives two shadow roots down (`shreddit-composer > reddit-rte`). The reply box under a comment has the same structure, inside that `shreddit-comment`.

What a community takes shows in the image button (`rte-toolbar-button-image`) and its file input:

| Community | Image button | Accepted files |
| --- | --- | --- |
| r/pics | shown | `image/jpeg, image/png, image/webp` |
| r/gifs | shown | `image/gif` |
| r/AskReddit | hidden, no input | none |

A paste event that carries a `File` puts the picture into the draft: Reddit uploads it and shows an `rte-image` with a media id. `insertIntoComposer` now does that when the file's type is in the accept list, and waits for the `rte-image`. In other cases the picker falls back as follows:

- A GIF where only stills are allowed opens the action menu (Download, Copy link; Copy still was removed later).
- A community without pictures gets the clipboard copy, and focus returns to the reply box.

Live, a PNG went into an r/pics draft, both under the post and under a comment. A GIF went into an r/gifs draft. Both test files were generated for the test, and no third-party picture was uploaded.

The picker anchors under the reply box, aligned to its left edge. With a full library it could not fit above or below the box in an 862-pixel window, and it covered the box. It now takes the roomier side and shrinks its grid to fit, down to one row.

### D. Keep and link-only, logged in

The logged-in page markup is the same for media. Keep saved a post image (1848×3295 original) and, in link-only mode, a comment image as a link to its 3024×4032 `i.redd.it` original. Link-only was switched off again.

### Still open

1. Insertion in Firefox. Reddit was only logged in in the Chrome profile, and Firefox content scripts dispatch events through Xray wrappers, which may hide the pasted file from the page.
2. Video comments and Reddit's own Giphy search button are not used by the picker.
3. The thread JSON is fetched for every save. Reddit has not rate-limited it at this pace, but a burst of saves has not been tried.
