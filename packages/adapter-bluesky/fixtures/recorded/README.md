# Recorded fixtures

Real bsky.app pages and public API responses, recorded logged out on
2026-11-27, then scrubbed.

| File | What it shows |
| --- | --- |
| `thread.html` | A thread page (`/profile/bsky.app/post/3mxu3hsnebc2v`): the focused post with one image (no link to itself; the page URL names it), and replies with images and KLIPY GIFs (`<video>` with WebM and MP4 sources on `k.gifs.bsky.app`). |
| `feed.html` | A feed (`feedItem-by-<handle>` items), each linking to its own post. |
| `thread-root.json` | `app.bsky.feed.getPostThread` for the focused post: an `images#view` embed and its direct replies. |
| `thread-reply-gif.json` | The same for one GIF reply: an `external#view` embed pointing at `static.klipy.com/ii/<id>/.../<name>.gif`, and its parent. |

The GIF original is the record's path on `k.gifs.bsky.app`, which serves
`image/gif`. Only the API reveals the file name; the page shows the WebM.

Scrubbing replaced handles other than `bsky.app` with `user1.bsky.social`...,
their DIDs with `did:plc:userNxxx...`, display names with `User N`, avatars
with a redacted path, and dropped scripts and styles. Post text is kept,
because the context tests read it. The recording scripts are not committed.
