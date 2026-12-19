# Chrome Web Store dashboard answers

Paste-ready text for the Privacy practices tab.

## Single purpose

> GonnaKeepThis saves reaction images, GIFs and memes the user picks (on Reddit, on sites the user turns on, or on any page from the right-click menu) into a personal library in the browser, and helps the user find them again and put them into a reply.

## Permission justifications

**storage**
> Keeps the user's library and settings (chosen AI provider and sync bucket) in extension storage on this device.

**unlimitedStorage**
> The library holds the image, GIF and video files the user saves. Reaction GIFs are often several megabytes each, so a real library outgrows the default quota. All of it stays in the browser's IndexedDB.

**alarms**
> Wakes the service worker to run queued background work: syncing the library with the user's own bucket on the interval they set, and retrying AI tagging jobs with backoff. Both are off unless the user turns them on.

**offscreen**
> The service worker has no DOM, so a hidden offscreen document decodes frames from saved videos and GIF-videos. The frames are used to group copies of the same meme (perceptual hash) and, if the user enabled AI tagging, to show the model a few frames.

**activeTab, scripting**
> The picker and "Keep this". When the user presses the picker's keyboard shortcut, or chooses "Keep this" in the right-click menu of a picture, the extension injects a script into the current tab only (activeTab): the picker opens next to the reply box the user is typing in, or "Keep this" reads the page title and the text around the picture and shows a confirmation. This works on any site without standing access to any site. Nothing is injected until the user acts. scripting also registers the Keep button's content script on Bluesky or Discord, and only after the user turns that site on and grants its access (see the optional host permissions below).

**contextMenus**
> Adds "Keep this" to the right-click menu of pictures and videos (and "Keep the linked picture" to links that point at a picture), so the user can keep a reaction from any page into their personal library.

**identity**
> "Sign in with OpenRouter" in the settings: opens OpenRouter's own sign-in window (launchWebAuthFlow, OAuth PKCE) so the user can connect their OpenRouter account without copying an API key. It is used only when the user clicks that button; no Google or browser account information is read.

**sidePanel**
> The library's quick search in the browser's side panel, opened from the toolbar popup or a keyboard shortcut, so the user can drag a reaction into the page they are replying on.

**downloads**
> Optional, not granted at install. Asked for only when the user turns on Folder in the settings: every picture they keep is then also written as an ordinary file into a folder inside their Downloads folder, so they can drag it into any app on their computer. Unkeeping a picture removes the file the extension wrote, and only that file.

**downloads.ui**
> Optional, asked for together with downloads when the user turns on Folder. It keeps the browser's download bubble quiet while the extension writes those copies, so keeping a picture does not pop up a download each time.

**clipboardWrite**
> The picker copies the picture the user picked (or its link) to the clipboard, so they can paste it into their reply.

**Host permissions: \*://\*.reddit.com/\*, \*://\*.redd.it/\***
> reddit.com: the content script adds a Keep button to media in posts and comments, and reads the post title and nearby comments the user sees, which are saved with the item. redd.it (i.redd.it, preview.redd.it, external-preview.redd.it, v.redd.it): fetches the full-size copy of the item the user chose to keep, so it can be saved to their personal library. No other site is accessed at install.

**Optional host permissions: https://\*/\*, http://localhost/\*, http://127.0.0.1/\***
> Not granted at install. When the user sets up an AI provider or an S3-compatible storage bucket, or when a site refuses to let the extension download a picture the user chose to keep, the extension asks for access to that single address (for example https://api.anthropic.com/* or https://<account>.r2.cloudflarestorage.com/*). The address is chosen by the user, so it cannot be listed in advance. localhost covers a model server or bucket the user runs on their own machine.

**Optional host permissions for sites the user turns on: https://bsky.app/\*, https://\*.bsky.app/\*, https://discord.com/\*, https://cdn.discordapp.com/\*, https://\*.discordapp.net/\***
> Not granted at install. Listed one by one, although https://\*/\* covers them, so the manifest says which sites the extension can be turned on for. Each is asked for only when the user turns that site on in the settings, to show the Keep button there and to fetch the full-size copy of what the user keeps from that site's own file hosts. Turning a site off gives its access back.

## Remote code

> No, I am not using remote code. All JavaScript ships in the package, including the WebAssembly text reader (tesseract.js, under ocr/) that reads the words on a kept picture on the device; that is why the extension pages' CSP allows 'wasm-unsafe-eval'. The extension calls the user's chosen AI or storage API over HTTPS and only reads JSON or file bytes from it.

## Data usage

Tick:

- [x] **Website content** (images and text from the pages the user saves from)

Leave everything else unticked, including **Personally identifiable information**, **Authentication information** and **User activity**. Reasoning, in case a reviewer asks: there is no account and no developer's server, so nothing is sent to the developer. Saved items stay in the browser. Website content leaves the device only when the user turns on AI or bucket sync, and only to the provider or bucket the user chose. A problem report (Control Center, Help) is shown in full and either copied or opened as a new email in the user's own mail program; the extension sends nothing, and the user sends the email themselves. The user's API key or bucket key is stored locally and sent only to its own service as authentication, or synced inside the user's encrypted bucket; it is not collected.

Certify all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

Privacy policy URL: https://gonnakeepthis.dev/privacy (the website copies `store/privacy-policy.md`; it includes the Limited Use statement).

Wording: describe the extension as a personal reaction library. Avoid "download" or "downloader" in the listing, the justifications and screenshots; Chrome's policy on enabling unauthorized download of copyrighted content keys on that framing.

## Store listing tab

- Copy: `store/listing.md`
- Store icon: `store/assets/store-icon-128.png`
- Screenshots (1280x800): `store/screenshots/*.png`
- Small promo tile (440x280): `store/assets/promo-small-440x280.png`
- Marquee (1400x560, optional): `store/assets/promo-marquee-1400x560.png`
- Mature content: no. NSFW items the user saves are blurred by default; the extension shows nothing the user did not choose to keep.
