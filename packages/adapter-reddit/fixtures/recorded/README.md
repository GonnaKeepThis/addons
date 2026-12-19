# Recorded fixtures

Scrubbed outerHTML of real new-Reddit pages, recorded logged out on
2026-11-27 with `pnpm live`. Each file holds one `shreddit-post` and a few
`shreddit-comment` subtrees, wrapped in `shreddit-app` and
`shreddit-comment-tree` so the nesting matches the page.

| File | What it shows |
| --- | --- |
| `post-image-funny.html` | An image post: `img#post-image` (preview), a blurred backdrop copy, and the original in `content-href`. |
| `post-gif-gifs.html` | A Reddit-hosted GIF post: `shreddit-player` playing a preview MP4, original GIF in `content-href`, one Giphy comment. |
| `comments-image-iaf.html` | A comment image (`figure.rte-media > a > img`) and a comment video (HLS `shreddit-player`). |
| `comments-giphy-pics.html` | Two Giphy comments (player inside a link to the full GIF) and an image reply nested in one of them. |

The thread JSON was recorded later, logged in (`<comment permalink>.json?raw_json=1&context=1`),
because logged out every `.json` URL answers 403 with an HTML block page:

| File | What it shows |
| --- | --- |
| `thread-image-reply.json` | The pie post (an image post) and a comment image nested under a Giphy comment. |
| `thread-giphy.json` | A top-level Giphy comment. Its `media_metadata` entry is `{"status": "invalid"}`: the key `giphy|<id>` is all Reddit gives. |
| `thread-reddit-gif.json` | A Reddit-hosted GIF in a reply (`AnimatedImage`), its parent and its own reply. |

Shadow roots are not part of outerHTML, so a player's `<video>` is missing
here; tests attach it when they need it.

Scrubbing (`tools/live/scrub.ts`) replaces usernames with user1, user2...,
account ids with `t2_redacted`, profile pictures with Reddit's default
avatar, and device and session ids in URLs with `redacted`, and drops all
scripts. Post and comment text is kept, because the context tests read it.

In the JSON, scrubbing also resets the fields that describe the logged-in
viewer (`likes`, `saved`, `clicked`, `visited`, `hidden`), empties the
session's `modhash`, and drops flair and moderation details.
