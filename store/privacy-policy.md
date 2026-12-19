# GonnaKeepThis privacy policy

Last updated: 11 December 2026

GonnaKeepThis is a browser extension that keeps the reaction images, GIFs and memes you choose (from Reddit or any page), tags them and lets you find them again and drop them into a reply. This page says what data it handles, where that data goes and who can read it.

This policy covers GonnaKeepThis as it is in the Chrome Web Store and on Firefox Add-ons.

## The short version

- What you keep is stored in your browser. There is no account and no GonnaKeepThis server: the extension never sends anything to its developer.
- Data leaves your browser only when you turn on an optional feature, and then only to the place that feature needs: your own storage bucket, an AI provider with your own key, or the site a picture came from.
- No analytics, no advertising, no tracking, no selling of data. A problem report reaches the developer only as an email you send yourself.

## What the extension keeps on your device

When you keep something, the extension saves, in the browser's extension storage (IndexedDB) on this device:

- the image, GIF or video file;
- where it came from: the site, the community or subreddit, the page and file addresses and the poster's username;
- the public conversation around it: the post title, the words posted with it, the comment it replied to and a few replies;
- what you add or make: tags, favourites, notes, how often you used an item, and pictures you cut or edited;
- what AI tagging wrote, if you use it (tags, a description, the text in the picture, a guess at the meme's name);
- the words written on the picture, read by the extension itself on this device so search can find the picture by them. No AI is involved and nothing is sent anywhere to do it;
- for one day after you send an item from the picker, a note that it was sent on that page, so the picker does not offer it first there again. The page is kept only as a short one-way hash of its address, and the note is deleted after a day.

**Settings and keys.** Settings, including API keys and storage credentials, are kept in the browser's extension storage on this device. If you sync through your own bucket with a passphrase, your settings and API keys also travel, encrypted, with your library so your other browsers get them. With an unencrypted bucket, API keys never leave the device.

**Folder copy.** If you turn it on, the extension also saves every kept picture as an ordinary file in a folder under your Downloads. That folder is on your computer and is yours; the extension does not send it anywhere.

**Seen lately, if you turn it on.** It is off until you turn on "Remember what I scroll past" in the Control Center, under Keeping. While it is on, the extension remembers the reaction pictures and GIFs that were on your screen in Reddit threads and that you did not keep, so you can have a second look under your library. For each one it keeps the picture's address (not the picture), its place in the thread, the words around it, and what you did near it: how long it was on screen, whether you played it, opened it, voted on it or replied. It holds at most 300, none longer than 30 days. All of it stays in the browser's extension storage on this device: it is not synced, not exported, not sent to the developer or to anyone, and no AI outside this device reads it. Private windows are never recorded. The pictures themselves are loaded from Reddit again only when Seen lately shows them. Turning the switch off, or pressing "Forget them now", deletes what was remembered.

**Private windows.** You can keep and send pictures from a private window, but nothing about what you do there is recorded: not what you scroll past, not which pictures you send or how often.

**Problems this device noticed.** So a problem report can say what went wrong, the extension keeps a short list of its own errors on this device: the last 30, for 7 days at most. Each line says when, which part of the extension (for example sync or the folder copy), the common name of the site if it happened on one (such as "WhatsApp", never a page address) and a short error message with addresses, file paths, email addresses and keys taken out. It is not synced, not exported and never sent by itself.

Uninstalling the extension deletes everything it stored in the browser (not the folder copy, and not what is in your bucket). You can export your library as a zip file at any time. After an uninstall the browser opens a page on gonnakeepthis.dev that says how to bring a library back from a copy; it is a plain page, and nothing about you or the uninstall is sent or recorded.

## What leaves your browser, and when

All of these are off until you turn them on or act.

### Getting the picture you chose

When you press Keep, the extension downloads the file from the site that hosts it (for example i.redd.it, Giphy, Imgur or Tenor), without your cookies where it can. When it knows a bigger or original version of the same file exists, it fetches that one instead. Those sites see an ordinary request from your browser, as they would if you opened the picture.

### Your own storage bucket

If you connect an S3-compatible bucket (for example Cloudflare R2, Amazon S3, Backblaze B2 or MinIO), the extension copies your library (files and the records described above) to that bucket and keeps it in sync across your browsers. The bucket and its credentials are yours, and requests go straight from your browser to it; the developer is never in between. You can choose to encrypt everything with a passphrase before it leaves your browser; then the bucket holds only scrambled data and scrambled file names, and the passphrase is never stored or sent anywhere. Without a passphrase, whoever can read the bucket can read your library. The company that runs the bucket is your provider, under your agreement with them.

### AI, with your own key

AI is off by default and uses only a provider you choose, with your own key. Requests go straight from your browser to that provider; GonnaKeepThis is never in between and never sees the key. The provider's own terms and privacy policy apply to what it receives.

- **Tagging** sends the picture (resized, or a few frames of an animation) and the conversation captured with it: the site and community, post title, the words posted with it, its label or alt text, the comment it replied to, a few replies, other places the same file was posted, and its score. Usernames are not sent. Providers: Anthropic (Claude), Google Gemini, or anything that speaks the OpenAI chat format (such as OpenAI, OpenRouter, or a server you run yourself like Ollama). The same key can translate a caption, which sends that caption's text.
- **Editing pictures** (changing or removing text, asking for a change in your own words) sends the picture, or one frame of an animation, and your instruction to the provider you chose. The edited result comes back from that provider. Reading the text in a picture is done on your device.
- **Sign in with OpenRouter** opens OpenRouter's own sign-in window and hands the extension a key; nothing else is read.

### Reporting a problem

In the Control Center, under Help, you can write what went wrong. The extension puts together a report and shows you all of it; nothing is sent by the extension. You can copy it, or press "Email it", which opens your own mail program with the report written into a new email to support@gonnakeepthis.dev. It leaves only if you send that email yourself, from your own address, and you can change or delete anything in it first.

The report holds what you wrote, the extension's version, your browser and its version, your operating system's family (such as macOS), the result of Check everything (whether your library opens and how many pictures it holds, whether the folder copy, sync, AI tagging, shortcuts and Keep buttons are set up and working, with folder, bucket and storage names taken out) and the list of problems this device noticed, described above. It never holds your pictures, their titles or captions, page addresses, keys or passwords. An email you send is read to fix the problem and answer you, and used for nothing else.

### Consent in Firefox

Firefox asks for your consent before AI or sync can send anything. Turning a feature off stops all further sending.

### Using a picture

When you insert a picture into a reply box or copy it with the picker, it goes where you put it: the site you are replying on receives it when you post, as it would any picture you upload.

## How long

- On your device: until you delete an item, wipe a feature's data, or uninstall.
- A removed item, with its file, waits 30 days in Recently removed so you can put it back, then goes; that includes an item another of your browsers removed through sync. You can remove it for good sooner. A file no item points at any more waits the same 30 days before it is deleted.
- To keep a removed picture from coming back with the next import, the extension remembers a fingerprint of its file (a hash, not the picture), for up to the last 20,000 removals, until you uninstall.
- In your bucket: until you delete it; deleted items leave behind a small "deleted" marker for 90 days so other browsers learn about it, and files nothing points at are removed after 7 days.
- A problem report you emailed: in the support mailbox for as long as it takes to deal with the problem and answer you, then deleted.

## What the extension never does

- It does not sell your data, use it for advertising, or share it with anyone except the services that run the feature you turned on, as described above.
- It has no analytics, automatic crash reporting, advertising or tracking of any kind. A problem report is an email you write and send.
- It does not load or run code from the internet; everything the extension runs ships inside it.

## Limited Use

The use of information received by this extension complies with the Chrome Web Store User Data Policy, including the Limited Use requirements. Data is used only to provide the extension's single purpose: keeping, tagging, finding and using the reactions you saved. It is not used for advertising, not sold, not transferred except to the AI provider or storage bucket you chose, and not read by any person, except a problem report you chose to email.

## Permissions

- Access to reddit.com and redd.it: to show the Keep button on Reddit and save the full-size copy of what you keep.
- Storage, including unlimited storage: to keep your library, which holds media files, in your browser.
- Alarms: to run sync and queued AI tagging in the background.
- Active tab and scripting: to open the picker or "Keep this" in the tab you are using, only when you press the shortcut or use the right-click menu.
- Clipboard: to copy the picture you picked.
- Context menus: "Keep this" in the right-click menu.
- Identity: "Sign in with OpenRouter" only.
- Side panel (Chrome): to show the library's quick search beside the page.
- Offscreen documents (Chrome): to read frames from saved videos for matching copies and tagging.
- Optional downloads: only when you turn on the folder copy.
- Optional access to Discord and Bluesky: asked for only when you turn that site on under Sites, to show the Keep button there and save the original file of what you keep from that site's own servers. On Bluesky, the post around a kept picture is read from Bluesky's public API without your login; on Discord, only the page you are looking at is read. Nothing from these sites is sent anywhere else.
- Optional access to Slack, WhatsApp Web, Telegram Web, X and GitHub (Firefox): asked for only when you turn that site on, so the picker shortcut works inside its text boxes.
- Optional access to other sites: asked for only when you set up an AI provider or a storage bucket, or when a site refuses to hand over a picture you chose to keep, and only for that one address.

## Children

The extension is not aimed at children.

## Who runs it

GonnaKeepThis is a personal project, made by its developer, Florin (flo@florin.lol).

## Changes

If this policy changes, the new version will be published at the same address with a new date, and the extension's release notes will say so.

## Contact

Questions: support@gonnakeepthis.dev, answered within 30 days. The developer holds nothing about you except emails you sent; ask, and those are deleted.

GonnaKeepThis is not affiliated with or endorsed by Reddit, Inc., or any provider named here.
