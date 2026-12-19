import { CAPTURE_SCHEMA_VERSION, type Capture, type CaptureSource } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { asSent, DEFAULT_READS, isClosed, judge, leavesDevice, pagesOf, sourceOf, sourceRows, unreadFrom } from "./reads";

const src = (site: string, permalink: string, more: Partial<CaptureSource> = {}): CaptureSource => ({ site, permalink, originalMediaUrl: "https://i.example/x.png", nsfw: false, ...more });
const REDDIT = src("reddit", "https://www.reddit.com/r/memes/comments/abc/x/", { community: "memes", author: "somebody" });
const FORUM = src("web", "https://forum.example/t/12", { community: "forum.example" });
const WHATSAPP = src("web", "https://web.whatsapp.com/", { community: "web.whatsapp.com" });
const FILE = src("import", "file:///Pictures/memes/a.png", { community: "memes" });

let n = 0;
const keep = (source: CaptureSource, more: Partial<Capture> = {}): Capture => ({
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: `k${++n}`,
  contentHash: "a".repeat(64),
  createdAt: "2026-12-09T10:00:00.000Z",
  updatedAt: "2026-12-09T10:00:00.000Z",
  media: { mimeType: "image/png", byteSize: 1, stored: "file" } as Capture["media"],
  source,
  context: { postTitle: `title at ${source.permalink}`, replies: ["a reply"] },
  sightings: [],
  user: { tags: [], favourite: false },
  usage: { count: 0, recent: [] },
  ...more,
});
const seenAt = (source: CaptureSource) => ({ source, context: { postTitle: `seen at ${source.permalink}`, replies: [] }, seenAt: "2026-12-09T11:00:00.000Z" });

describe("the row a place belongs to", () => {
  it.each([
    [REDDIT, "reddit", "Reddit"],
    [src("web", "https://old.reddit.com/r/memes/comments/abc/x/"), "reddit", "Reddit"],
    [src("bluesky", "https://bsky.app/profile/a/post/1"), "bluesky", "Bluesky"],
    [FORUM, "site:forum.example", "forum.example"],
    [src("web", "https://www.Forum.Example/t/1"), "site:forum.example", "forum.example"],
    [WHATSAPP, "chats", "Chats"],
    [src("web", "https://discord.com/channels/1/2"), "chats", "Chats"],
    [src("web", "https://app.slack.com/client/T1/C1"), "chats", "Chats"],
    [src("reddit", "https://chat.reddit.com/room/1"), "chats", "Chats"],
    [src("web", "https://mail.google.com/mail/u/0/"), "chats", "Chats"],
    [FILE, "files", "Your files"],
    [src("web", "file:///Users/me/Desktop/a.html"), "files", "Your files"],
  ])("%o", (source, id, name) => {
    expect(sourceOf(source)).toEqual({ id, name });
  });
});

describe("closed corners", () => {
  it.each([
    ["https://www.reddit.com/message/inbox/", true],
    ["https://www.reddit.com/chat/room/1", true],
    ["https://x.com/messages/12-34", true],
    ["https://www.instagram.com/direct/t/1/", true],
    ["https://bsky.app/messages/abc", true],
    ["https://www.reddit.com/r/messages/comments/abc/x/", false],
    ["https://x.com/someone/status/1", false],
    ["https://forum.example/messages/1", false],
  ])("%s", (permalink, closed) => {
    expect(isClosed(src("web", permalink))).toBe(closed);
  });

  it("takes the site's word that a community is private", () => {
    expect(isClosed({ ...REDDIT, closed: true })).toBe(true);
  });
});

describe("whether a keep is read", () => {
  const on = DEFAULT_READS;

  it("reads Reddit from the start and nothing else", () => {
    expect(judge(keep(REDDIT), on)).toEqual({ read: true });
    expect(judge(keep(FORUM), on)).toEqual({ read: false, why: "off", source: { id: "site:forum.example", name: "forum.example" } });
    expect(judge(keep(WHATSAPP), on)).toMatchObject({ read: false, why: "off", source: { id: "chats" } });
    expect(judge(keep(FILE), on)).toMatchObject({ read: false, why: "off", source: { id: "files" } });
  });

  it("reads a source once it is switched on, old keeps and new alike", () => {
    expect(judge(keep(FORUM), ["reddit", "site:forum.example"])).toEqual({ read: true });
    expect(judge(keep(REDDIT), [])).toMatchObject({ read: false, why: "off", source: { id: "reddit" } });
  });

  it("never reads a marked keep: not from a source that is on, not when pressed for", () => {
    const marked = keep(REDDIT, { user: { tags: [], favourite: false, notForAi: true } });
    expect(judge(marked, on)).toMatchObject({ read: false, why: "marked" });
    expect(judge(marked, on, { asked: true })).toMatchObject({ read: false, why: "marked" });
    expect(asSent(marked, on, { asked: true })).toBeUndefined();
  });

  it("reads one keep the person pressed for, whatever its source", () => {
    expect(judge(keep(WHATSAPP), on, { asked: true })).toEqual({ read: true });
    expect(judge(keep(FILE), [], { asked: true })).toEqual({ read: true });
  });

  it("does not read a closed corner by itself, even with its source on", () => {
    expect(judge(keep({ ...REDDIT, closed: true }), on)).toMatchObject({ read: false, why: "closed", source: { id: "reddit" } });
    expect(judge(keep(src("web", "https://x.com/messages/1", { community: "x.com" })), ["site:x.com"])).toMatchObject({ read: false, why: "closed" });
  });

  it("reads a keep seen in several places when one of them is on", () => {
    const k = keep(WHATSAPP, { sightings: [seenAt(REDDIT)] });
    expect(judge(k, on)).toEqual({ read: true });
    expect(judge(keep(REDDIT, { sightings: [seenAt(WHATSAPP)] }), on)).toEqual({ read: true });
    expect(judge(keep(WHATSAPP, { sightings: [seenAt(FORUM)] }), on)).toMatchObject({ read: false, why: "off" });
  });
});

describe("what goes with a keep that is read", () => {
  const on = DEFAULT_READS;
  const text = (c: Capture | undefined) => JSON.stringify([c?.source, c?.context, c?.sightings]);

  it("sends a keep from a switched-on place as it is", () => {
    const k = keep(REDDIT, { sightings: [seenAt(REDDIT)] });
    expect(asSent(k, on)).toBe(k);
  });

  it("leaves out the words of places that are off", () => {
    const k = keep(REDDIT, { sightings: [seenAt(WHATSAPP), seenAt(REDDIT), seenAt(FORUM)] });
    const sent = asSent(k, on)!;
    expect(sent.sightings).toHaveLength(1);
    expect(text(sent)).not.toMatch(/whatsapp|forum\.example/);
    expect(sent.context).toBe(k.context);
  });

  it("lets a switched-on place speak for a keep whose own place is off", () => {
    const k = keep(WHATSAPP, { sightings: [seenAt(REDDIT)] });
    const sent = asSent(k, on)!;
    expect(sent.source.site).toBe("reddit");
    expect(sent.context.postTitle).toBe(`seen at ${REDDIT.permalink}`);
    expect(sent.sightings).toEqual([]);
    expect(text(sent)).not.toMatch(/whatsapp/);
    // The file is still the one that was kept.
    expect(sent.source.originalMediaUrl).toBe(k.source.originalMediaUrl);
  });

  it("sends the picture alone when a keep from a place that is off is pressed for", () => {
    const k = keep(FILE, { sightings: [seenAt(WHATSAPP)] });
    const sent = asSent(k, on, { asked: true })!;
    expect(sent.context).toEqual({ replies: [] });
    expect(sent.sightings).toEqual([]);
    expect(sent.source.community).toBeUndefined();
    expect(sent.source.author).toBeUndefined();
    expect(asSent(k, on)).toBeUndefined();
  });

  it("keeps a closed place's words here even when the keep is pressed for", () => {
    const k = keep({ ...REDDIT, closed: true });
    const sent = asSent(k, on, { asked: true })!;
    expect(sent.context).toEqual({ replies: [] });
    expect(sent.source.community).toBeUndefined();
  });
});

describe("the reading list", () => {
  it("always has Reddit, chats and files, and a site once something was kept from it", () => {
    expect(sourceRows([], DEFAULT_READS)).toEqual([
      { id: "reddit", name: "Reddit", count: 0, on: true },
      { id: "chats", name: "Chats", count: 0, on: false },
      { id: "files", name: "Your files", count: 0, on: false },
    ]);
    const rows = sourceRows([keep(REDDIT), keep(REDDIT), keep(FORUM), keep(WHATSAPP), keep(src("web", "https://b.example/1")), keep(src("web", "https://b.example/2"))], ["reddit", "site:b.example"]);
    expect(rows.map((r) => `${r.name} ${r.count} ${r.on ? "on" : "off"}`)).toEqual(["Reddit 2 on", "Chats 1 off", "Your files 0 off", "b.example 2 on", "forum.example 1 off"]);
  });

  it("counts a marked keep for no source", () => {
    const rows = sourceRows([keep(REDDIT), keep(REDDIT, { user: { tags: [], favourite: false, notForAi: true } })], DEFAULT_READS);
    expect(rows[0]).toMatchObject({ id: "reddit", count: 1 });
  });

  it("says what switching a source on would read", () => {
    const all = [keep(FORUM), keep(FORUM, { user: { tags: [], favourite: false, notForAi: true } }), keep(FORUM, { ai: {} as Capture["ai"] }), keep(REDDIT)];
    expect(unreadFrom(all, "site:forum.example", (c) => !!c.ai)).toHaveLength(1);
  });
});

it("asks only an AI that is somewhere else", () => {
  expect(leavesDevice("gemini")).toBe(true);
  expect(leavesDevice("other")).toBe(true);
  expect(leavesDevice("local")).toBe(false);
  expect(leavesDevice("device")).toBe(false);
});

describe("the pages of the sources that are on", () => {
  it("names Reddit by default, a switched-on site by its one host, and nothing for files", () => {
    expect(pagesOf(DEFAULT_READS)).toEqual(["*://*.reddit.com/*"]);
    expect(pagesOf(["site:forum.example", "files"])).toEqual(["*://forum.example/*", "*://www.forum.example/*"]);
    expect(pagesOf(["chats"])).toContain("*://*.web.whatsapp.com/*");
    expect(pagesOf([])).toEqual([]);
    // Nothing that is not a host name becomes a pattern.
    expect(pagesOf(["site:*/*", "site:a b"])).toEqual([]);
  });
});
