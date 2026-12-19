# Changes

What changed for the people using GonnaKeepThis, newest first. One section per
release line (`## 0.1`), one line per change, in the words the add-on itself
uses. The store release notes are the section as it is (`pnpm store:notes`),
and the website's page of changes is built from this file. Write a line here in the
same commit as the change it describes. A section is "unreleased" until the
line's first store upload; then the heading gets the date.

## 0.1 (unreleased)

The first public release.

- The picker: in any reply box press Alt+Shift+K (Control+Shift+K in Firefox on a Mac), or right-click the box and choose Open the picker; type a word, press Enter. The picture goes into the reply where the site takes it and is copied, ready to paste, where it doesn't.
- Where a site would flatten a GIF to one frame or refuse a big file, the picker says so before Enter and sends the next best thing: a short video, or a link.
- Search finds a picture by the words on it (read on your device), the post and the comments around it when you kept it, and your tags.
- Keep buttons on Reddit posts and comment replies, and on Discord and Bluesky once you turn them on. Right-click any picture on any other page and choose Keep this.
- The welcome page has a picture to keep and a reply box to send it in: the first keep and the first send happen right there. A picker with nothing in it yet offers the two ways in.
- Firefox on a Mac: the shortcuts use Control+Shift (⌃⇧K opens the picker), since Option+Shift types a character in a text box and Firefox never hears it. Set one back to Option and the welcome page and the picker say where it works.
- After an update to a new release line, the library says once what changed.
- Bring in a pile you already have: a folder, a zip, a Telegram Desktop export or a Discord downloads folder.
- Every removal can be undone for 30 days from Recently removed, including one made on another of your browsers.
- The library lives in your browser. Export it as a zip, copy every picture into a folder on your computer, or sync it through your own storage (R2, S3, B2, MinIO), encrypted if you like.
- AI with your own key (Claude, Gemini, anything OpenAI-compatible): tags what you keep and edits a picture you kept. Off until you turn it on.
- NSFW pictures are blurred until you show them; you can set or take off the mark on any picture.
- Free software, under the GNU Affero General Public License, version 3.
