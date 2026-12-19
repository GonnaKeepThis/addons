// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { candidateFor, findMedia, gifTitle, originalsFor, placeFromTitle, proxiedOriginal, resolveCandidate } from "./dom";

const SIG = "ex=6760a1b2&is=675f5032&hm=abc123def";
const UPLOAD_PREVIEW = `https://media.discordapp.net/attachments/111/222/funny.png?${SIG}&=&format=webp&quality=lossless&width=550&height=413`;
const UPLOAD = `https://cdn.discordapp.com/attachments/111/222/funny.png?${SIG}`;
const TENOR_PROXY = "https://images-ext-1.discordapp.net/external/Zx9_sig/https/media.tenor.com/abcDEF12345AAAPo/cat-dance.mp4";

const message = (id: string, body: string, opts: { name?: string; text?: string; reply?: string } = {}) => `
<li id="chat-messages-900-${id}" class="messageListItem__5126c">
  <div role="article" data-list-item-id="chat-messages___chat-messages-900-${id}">
    ${opts.reply ? `<div id="message-reply-context-${id}"><div id="message-content-555">${opts.reply}</div><img src="https://media.discordapp.net/attachments/1/2/small.png?${SIG}" alt="Image"></div>` : ""}
    ${opts.name ? `<h3><span id="message-username-${id}"><span class="username_c19a55" data-text="${opts.name}">${opts.name}</span></span><img class="avatar" src="https://cdn.discordapp.com/avatars/7/abc.webp?size=80"></h3>` : ""}
    <div id="message-content-${id}">${opts.text ?? ""}<img class="emoji" src="https://cdn.discordapp.com/emojis/333.webp?size=48" alt=":lol:"></div>
    <div id="message-accessories-${id}">${body}</div>
  </div>
</li>`;

const page = () => {
  document.body.innerHTML = `<ol data-list-id="chat-messages">
    ${message("1", "", { name: "ana", text: "who broke prod again" })}
    ${message("2", "", { text: "not me" })}
    ${message("3", `<a href="${UPLOAD}" class="originalLink_af017a"></a><img src="${UPLOAD_PREVIEW}" alt="funny.png">`, { name: "bob" })}
    ${message("4", `<video class="embedVideo" src="${TENOR_PROXY}" loop autoplay muted></video>`, { name: "ana", text: "https://tenor.com/view/cat-dance-happy-gif-12345678" })}
    ${message("5", `<video src="https://cdn.discordapp.com/attachments/111/444/clip.mp4?${SIG}" poster="https://media.discordapp.net/attachments/111/444/clip.mp4?${SIG}&format=jpeg"></video>`, { name: "cy", text: "look at this", reply: "pics or it didn't happen" })}
    ${message("6", "", { name: "bob", text: "lmao" })}
  </ol>`;
};
const PAGE = { url: "https://discord.com/channels/42/900", title: "Discord | #general | ce's server" };

describe("discord originals", () => {
  it("maps an upload's resized copy to its file, keeping only the signature", () => {
    expect(originalsFor(UPLOAD_PREVIEW)).toEqual({ original: UPLOAD, fallbacks: [] });
  });
  it("reads what the proxy stands in front of", () => {
    expect(proxiedOriginal(TENOR_PROXY)).toBe("https://media.tenor.com/abcDEF12345AAAPo/cat-dance.mp4");
    expect(proxiedOriginal("https://images-ext-2.discordapp.net/external/s/%3Fv%3D2/https/i.example.com/a.png?width=10")).toBe("https://i.example.com/a.png?v=2");
  });
  it("tries a Tenor GIF's own file first, then its video, then the proxy", () => {
    const o = originalsFor(TENOR_PROXY);
    expect(o.original).toBe("https://media.tenor.com/abcDEF12345AAAAC/cat-dance.gif");
    expect(o.fallbacks).toEqual(["https://media.tenor.com/abcDEF12345AAAPo/cat-dance.mp4", TENOR_PROXY]);
  });
  it("names GIFs from their page's address", () => {
    expect(gifTitle("https://tenor.com/view/cat-dance-happy-gif-12345678")).toBe("cat dance happy");
    expect(gifTitle("https://giphy.com/gifs/reaction-mood-3o7TKSjRrfIPjeiVyM")).toBe("reaction mood");
  });
  it("reads server and channel from the tab title", () => {
    expect(placeFromTitle("Discord | #general | ce's server")).toEqual({ channel: "general", server: "ce's server" });
    expect(placeFromTitle("(3) Discord | #memes | Big Server")).toEqual({ channel: "memes", server: "Big Server" });
    expect(placeFromTitle("Discord | @someone")).toEqual({});
  });
});

describe("discord media", () => {
  it("offers uploads, GIF-picker videos and uploaded videos, never avatars, emoji or reply thumbnails", () => {
    page();
    const found = findMedia(document);
    expect(found.map((c) => [c.url, c.video ?? false])).toEqual([
      [UPLOAD_PREVIEW, false],
      [TENOR_PROXY, false],
      [`https://cdn.discordapp.com/attachments/111/444/clip.mp4?${SIG}`, true],
    ]);
  });

  it("keeps a picture with the conversation around it", () => {
    page();
    const c = candidateFor(document.querySelector(`img[src="${UPLOAD_PREVIEW}"]`)!)!;
    const r = resolveCandidate(c, PAGE);
    expect(r.source).toEqual({
      site: "discord",
      permalink: "https://discord.com/channels/42/900/3",
      originalMediaUrl: UPLOAD,
      author: "bob",
      community: "ce's server #general",
      nsfw: false,
      closed: true,
    });
    expect(r.context.parentText).toBe("not me");
    expect(r.context.above).toEqual(["who broke prod again"]);
    expect(r.context.caption).toBeUndefined();
    expect(r.context.mediaText).toBeUndefined();
    expect(r.context.replies).toEqual(["look at this", "lmao"]);
  });

  it("names a GIF from its link and takes the author from the group's first message", () => {
    page();
    const r = resolveCandidate(candidateFor(document.querySelector("video.embedVideo")!)!, PAGE);
    expect(r.context.mediaText).toBe("cat dance happy");
    expect(r.context.caption).toBeUndefined();
    expect(r.source.author).toBe("ana");
    expect(r.files).toHaveLength(2);
  });

  it("answers the replied-to message", () => {
    page();
    const video = document.querySelector('video[src*="clip.mp4"]')!;
    const r = resolveCandidate(candidateFor(video)!, PAGE);
    expect(r.context.parentText).toBe("pics or it didn't happen");
    expect(r.context.caption).toBe("look at this");
  });
});

describe("discord, as recorded on the live site (2026-12-10, shape only)", () => {
  it("keeps the upload behind a resized preview, skipping the blur placeholder and the avatar", () => {
    const jpg = "https://media.discordapp.net/attachments/158/159/reaction.jpg?ex=6b1bdd7a&is=6b1a8bfa&hm=HM&format=webp&width=289&height=384";
    document.body.innerHTML = `<ol>
    <li id="chat-messages-158-1001" class="messageListItem_SY_P2T"><div class="message_SY_P2T groupStart_SY_P2T" role="article" data-list-item-id="chat-messages___chat-messages-158-1001"><div class="contents_2i8Bfm"><img aria-hidden="true" class="avatar_2i8Bfm" alt=" " src="https://cdn.discordapp.com/avatars/1/a.webp?size=80"><h3><span id="message-username-1001" class="headerText_2i8Bfm"><span class="username_2i8Bfm" data-text="user1" role="button">user1</span></span></h3><div id="message-content-1001" class="markup_ku1OHH">first</div></div></div></li>
    <li id="chat-messages-158-1002" class="messageListItem_SY_P2T"><div class="message_SY_P2T" role="article"><div id="message-content-1002">TEXT</div><div id="message-accessories-1002"><div class="imageWrapper"><a tabindex="-1" aria-hidden="true" class="originalLink_W6wEGA" href="https://cdn.discordapp.com/attachments/158/159/reaction.jpg?ex=6b1bdd7a&is=6b1a8bfa&hm=HM&" data-role="img"></a><div class="clickableWrapper_W6wEGA" aria-label="Image" role="button"><div class="loadingOverlay_W6wEGA"><img class="lazyImg_idVBIj" alt="Image" src="${jpg}"><img class="imagePlaceholder_W6wEGA" alt="" src="data:image/png;base64,AAAA"></div></div></div></div></div></li>
    </ol>`;
    const found = findMedia(document);
    expect(found.map((c) => c.url)).toEqual([jpg]);
    const r = resolveCandidate(found[0]!, { url: "https://discord.com/channels/42/158", title: "Discord | #general | ce's server" });
    expect(r.source.originalMediaUrl).toBe("https://cdn.discordapp.com/attachments/158/159/reaction.jpg?ex=6b1bdd7a&is=6b1a8bfa&hm=HM");
    expect(r.source.author).toBe("user1");
    expect(r.source.permalink).toBe("https://discord.com/channels/42/158/1002");
    expect(r.context.caption).toBe("TEXT");
    expect(r.context.mediaText).toBeUndefined();
    expect(r.context.parentText).toBe("first");
    // The pointer lands on the empty link Discord lays over the picture.
    expect(candidateFor(document.querySelector("a.originalLink_W6wEGA")!)?.url).toBe(jpg);
    // The picture viewer: the same file, outside its message, finds its message.
    document.body.insertAdjacentHTML("beforeend", `<div role="dialog"><div class="wrap"><img src="https://media.discordapp.net/attachments/158/159/reaction.jpg?ex=6b1bdd7a&is=6b1a8bfa&hm=HM&format=webp&width=1200&height=1600"></div></div>`);
    const big = candidateFor(document.querySelector('[role="dialog"] img')!)!;
    const v = resolveCandidate(big, { url: "https://discord.com/channels/42/158", title: "Discord | #general | ce's server" });
    expect(v.source.permalink).toBe("https://discord.com/channels/42/158/1002");
    expect(v.source.author).toBe("user1");
  });
});
