import { CAPTURE_SCHEMA_VERSION, type Capture, type CaptureSource } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { aboutCost, aiFact, aiLine, inShow, notReadHere, readsLine, showEntries, showLabel } from "./reads-words";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const src = (site: string, permalink: string, more: Partial<CaptureSource> = {}): CaptureSource => ({ site, permalink, originalMediaUrl: "https://i.example/x.png", nsfw: false, ...more });
const REDDIT = src("reddit", "https://www.reddit.com/r/memes/comments/abc/x/", { community: "memes" });
const CHAT = src("web", "https://web.whatsapp.com/", { community: "web.whatsapp.com" });
const FORUM = src("web", "https://forum.example/t/1", { community: "forum.example" });
const FILE = src("import", "file:///Pictures/a.png", { community: "Pictures" });
let n = 0;
const keep = (source: CaptureSource, more: Partial<Capture> = {}): Capture => ({
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: `k${++n}`,
  contentHash: "a".repeat(64),
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  media: { mimeType: "image/png", byteSize: 1, stored: "file" } as Capture["media"],
  source,
  context: { replies: [] },
  sightings: [],
  user: { tags: [], favourite: false },
  usage: { count: 0, recent: [] },
  ...more,
});
const read = (provider: string): Capture["ai"] => ({ intents: [], tags: [], provider, model: "m", promptVersion: "1", enrichedAt: "2026-12-03T10:00:00.000Z" });
const marked = { user: { tags: [], favourite: false, notForAi: true }, clock: { notForAi: "2026-12-09T08:00:00.000Z" } } satisfies Partial<Capture>;
const AI = { name: "Gemini Flash", reads: ["reddit"] };

describe("the picture card's AI row", () => {
  it("is not there without an AI", () => {
    expect(aiFact(keep(REDDIT, { ai: read("gemini") }), undefined, NOW)).toBeUndefined();
    expect(aiLine(keep(REDDIT, marked), undefined, NOW)).toBeUndefined();
  });

  it("says who read it, or why nobody did", () => {
    expect(aiFact(keep(REDDIT, { ai: read("gemini") }), AI, NOW)).toMatch(/^Gemini read it · (3 Dec|Dec 3)$/);
    expect(aiFact(keep(REDDIT, { ai: read("anthropic") }), AI, NOW)).toMatch(/^Claude read it/);
    expect(aiFact(keep(REDDIT), AI, NOW)).toBe("not read yet");
    expect(aiFact(keep(CHAT), AI, NOW)).toBe("not read · chats are off");
    expect(aiFact(keep(FILE), AI, NOW)).toBe("not read · your files are off");
    expect(aiFact(keep(FORUM), AI, NOW)).toBe("not read · forum.example is off");
    expect(aiFact(keep({ ...REDDIT, closed: true }), AI, NOW)).toBe("not read · from a private place");
    // The mark says more than an earlier reading.
    expect(aiFact(keep(REDDIT, marked), AI, NOW)).toBe("not for AI · you marked it");
    expect(aiFact(keep(REDDIT, { ...marked, ai: read("gemini") }), AI, NOW)).toMatch(/^not for AI · Gemini read it (3 Dec|Dec 3)$/);
    expect(aiLine(keep(REDDIT, { ...marked, ai: read("gemini") }), AI, NOW)?.text).toMatch(/Nothing about it is sent\. Gemini read it on (3 Dec|Dec 3), before that\.$/);
  });
});

describe("the AI panel's line", () => {
  it("is a sentence for each state", () => {
    expect(aiLine(keep(REDDIT, { ai: read("gemini") }), AI, NOW)?.text).toMatch(/^Read by Gemini on (3 Dec|Dec 3)\.$/);
    expect(aiLine(keep(CHAT), AI, NOW)?.text).toBe("Not read. It is from a chat, and chats are off.");
    expect(aiLine(keep(FILE), AI, NOW)?.text).toBe("Not read. It is one of your files, and your files are off.");
    expect(aiLine(keep(FORUM), AI, NOW)?.text).toBe("Not read. It is from forum.example, and that source is off.");
    expect(aiLine(keep(REDDIT), { ...AI, reads: [] }, NOW)?.text).toBe("Not read. It is from Reddit, and Reddit is off.");
    expect(aiLine(keep(REDDIT, marked), AI, NOW)?.text).toMatch(/^You marked it not for AI on (9 Dec|Dec 9)\. Nothing about it is sent\.$/);
    expect(aiLine(keep(REDDIT), AI, NOW)?.text).toBe("Not read yet.");
    expect(aiLine(keep({ ...REDDIT, closed: true }), AI, NOW)?.text).toBe("Not read. It is from a place only invited people can see.");
  });
});

describe("the reading list in one line", () => {
  it("names what is read and counts what is not", () => {
    const rows = (on: number, off: number) => [...Array.from({ length: on }, (_, i) => ({ name: ["Reddit", "Bluesky", "a.example", "b.example"][i]!, on: true })), ...Array.from({ length: off }, () => ({ name: "x", on: false }))];
    expect(readsLine(rows(1, 5))).toBe("Reads keeps from Reddit · 5 sources off");
    expect(readsLine(rows(2, 1))).toBe("Reads keeps from Reddit and Bluesky · 1 source off");
    expect(readsLine(rows(4, 0))).toBe("Reads keeps from Reddit, Bluesky and 2 more");
    expect(readsLine(rows(0, 3))).toBe("Reads no keeps by itself · 3 sources off");
  });

  it("says a cost the way people say it", () => {
    expect(aboutCost(0.02)).toBe("about 2 cents");
    expect(aboutCost(0.011)).toBe("about 1 cent");
    expect(aboutCost(1.6)).toBe("about $1.60");
    expect(aboutCost(0.001)).toBe("under a cent");
    expect(aboutCost(undefined)).toBeUndefined();
  });
});

describe("the library's Show entries", () => {
  const a = keep(REDDIT, { ai: read("gemini") });
  const b = keep(REDDIT, marked);
  const c = keep(CHAT);
  const d = keep(REDDIT);
  const waiting = new Set([d.id, b.id]);

  it("offers only what there is something for", () => {
    expect(showEntries([a, b, c, d], waiting).map(showLabel)).toEqual(["Not for AI", "Waiting to be read", "Not read by AI", "Read by Gemini"]);
    expect(showEntries([a], new Set())).toEqual(["read:gemini"]);
    expect(showEntries([], new Set())).toEqual([]);
  });

  it("puts each keep where it belongs", () => {
    const of = (show: Parameters<typeof inShow>[1]) => [a, b, c, d].filter((k) => inShow(k, show, waiting));
    expect(of("marked")).toEqual([b]);
    // A marked keep is not waiting, whatever the queue still holds.
    expect(of("waiting")).toEqual([d]);
    expect(of("unread")).toEqual([c, d]);
    expect(of("read:gemini")).toEqual([a]);
  });
});

describe("the toolbar window's line", () => {
  it("names who does not read how many keeps from where", () => {
    expect(notReadHere("Gemini", 30, { id: "site:forum.example", name: "forum.example" })).toBe("Gemini doesn't read your 30 keeps from forum.example.");
    expect(notReadHere("Claude", 1, { id: "chats", name: "Chats" })).toBe("Claude doesn't read your one keep from chats.");
  });
});
