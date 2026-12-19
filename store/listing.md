# Store listing copy

Same text for both stores unless a section says otherwise. Keep it in sync with `wxt.config.ts` (name, manifest description).

## Name

GonnaKeepThis

## Summary

Chrome uses the manifest `description` as the summary (132 characters max). AMO's summary allows 250; use the same line.

> A reaction GIF and meme picker for every reply box. Keep them from Reddit or any page, find them by the words on the picture.

## Description

> The perfect reaction exists. You saw it in a thread last month. Now you need it in the next ten seconds.
>
> PICK IT MID-SENTENCE
> In any reply box, press Alt+Shift+K (Control+Shift+K in Firefox on a Mac), or right-click the box and choose Open the picker; type a word and press Enter. The picture goes into the reply where the site takes it, and is copied, ready to paste, where it doesn't. GIFs still move when they land; where a site would flatten a GIF to one frame or refuse a big file, the picker says so before you press Enter and sends the next best thing (a short video, or a link).
>
> FOUND BY WHAT IT SAYS
> • The words on a picture are read on your device, so "this is fine" finds the dog in the burning room. No AI, no key, nothing sent.
> • Search also covers the post title, the community and the comments around it when you kept it, and the tags you add. Results appear as you type.
>
> KEEP THE GOOD ONES
> • A Keep button sits on images, GIFs and videos on Reddit, in posts and in comment replies, and, once you turn them on, on Discord and Bluesky.
> • One click keeps the original file (not a screenshot, not a blurry preview) and the conversation it came from, so you remember why it was funny.
> • On any other page, right-click a picture and choose Keep this.
> • Bring in a pile you already have: a folder, a zip, a Telegram Desktop export or a Discord downloads folder.
>
> YOURS, ON YOUR DEVICE
> • The library lives in your browser. No account, no sign-up.
> • Export it as a zip (a plain folder of files plus one JSON index) and import it anywhere.
> • NSFW pictures are blurred until you choose to show them.
>
> OPTIONAL, OFF UNTIL YOU TURN IT ON
> • Folder: every kept picture also lands as an ordinary file in a folder on your computer, ready to drag into any app.
> • Sync: your own S3-compatible storage (Cloudflare R2, Amazon S3, Backblaze B2, MinIO), encrypted with your passphrase if you like, keeps the library the same in all your browsers.
> • AI: bring your own key for Claude, Google Gemini, or anything OpenAI-compatible (OpenAI, OpenRouter, a local server such as Ollama). It tags what you keep so search finds it by what it means, and edits a picture you kept.
>
> PRIVACY
> No analytics, no tracking, no ads, and no GonnaKeepThis server. Nothing leaves your browser unless you turn on sync or AI, and then it goes straight to your own storage or the AI provider you chose, with your own key. Report a problem from the settings: you see the whole report and send it as your own email. Full policy: https://gonnakeepthis.dev/privacy
>
> GonnaKeepThis is not affiliated with or endorsed by Reddit, Discord, Bluesky, or any provider or service named here.

## Category

- Chrome: Social & Communication (fallback: Fun).
- AMO: Social & Communication, plus Photos, Music & Videos.

## Search words and tags

Neither store takes free keywords: Chrome ranks on the name, summary and description, and AMO's tags come from a fixed list in the Developer Hub (since 2021). So the words people search for live in the summary and the description: reaction GIF, meme, picker, Reddit, GIFs, reply. Keep them there when the text changes.

- AMO tags: pick from the Developer Hub's list whatever is nearest to social media, search and images.

## Support

- Homepage / support URL: https://gonnakeepthis.dev
- Support email: support@gonnakeepthis.dev

## Release notes

Paste the output of `pnpm store:notes`: the section of `CHANGELOG.md` for this release line. `pnpm store:ready` fails while that section is missing.
