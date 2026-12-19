import { readFileSync } from "node:fs";
import { type Capture, saveDraft } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { describe, expect, it } from "vitest";
import { type Attempts, findOriginals } from "./originals";

/** A minimal two-frame GIF of the given size. */
function gifOf(width: number, height: number): Uint8Array {
  const le = (n: number) => [n & 0xff, n >> 8];
  const frame = [0x2c, 0, 0, 0, 0, ...le(width), ...le(height), 0x00, 0x02, 0x02, 0x44, 0x01, 0x00];
  return new Uint8Array([...Array.from("GIF89a", (c) => c.charCodeAt(0)), ...le(width), ...le(height), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...frame, ...frame, 0x3b]);
}

const PERMALINK = "https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/19t8gezodm5k5/";
const PROXY = "https://external-preview.redd.it/_F1A2fdFMWQp06BuoTKRn9meAR8ESACSwobFXYanfew.gif?auto=webp&s=cc3d";
const GIPHY = "https://i.giphy.com/VFZDuY0nePXry.gif";
const thread = readFileSync(new URL("../../../packages/adapter-reddit/fixtures/recorded/thread-giphy.json", import.meta.url), "utf8");

interface Fake {
  loggedIn: boolean;
  original: Uint8Array;
  calls: string[];
}

function fakeFetch(fake: Fake): typeof fetch {
  return (async (input: string | URL) => {
    const url = String(input);
    fake.calls.push(url);
    if (url.startsWith("https://www.reddit.com/")) return fake.loggedIn ? new Response(thread) : new Response("<html>blocked</html>", { status: 403 });
    if (url === GIPHY) return new Response(fake.original as BlobPart, { headers: { "content-type": "image/gif" } });
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

async function setup(stored: "file" | "link" = "file") {
  const storage = new MemoryStorage();
  const { capture } = await saveDraft(
    {
      file: new Blob([gifOf(240, 136) as BlobPart], { type: "image/gif" }),
      source: { site: "reddit", permalink: PERMALINK, originalMediaUrl: PROXY, nsfw: false },
      context: { replies: [] },
    },
    storage,
    { store: stored },
  );
  await storage.putCapture({ ...capture, perceptualHash: "00ff00ff00ff00ff", user: { tags: ["ceausescu"], favourite: false } });
  let attempts: Attempts = {};
  let clock = Date.parse("2026-12-02T12:00:00.000Z");
  const fake: Fake = { loggedIn: true, original: gifOf(480, 272), calls: [] };
  const deps = {
    storage,
    fetch: fakeFetch(fake),
    perceptualHash: async () => "00ff00ff00ff00fe",
    loadAttempts: async () => attempts,
    saveAttempts: async (a: Attempts) => {
      attempts = structuredClone(a);
    },
    now: () => new Date(clock),
  };
  return { storage, capture, deps, fake, attempts: () => attempts, advance: (ms: number) => (clock += ms) };
}

const DAY = 24 * 60 * 60 * 1000;

describe("findOriginals", () => {
  it("swaps Reddit's proxied copy of a Giphy GIF for Giphy's original", async () => {
    const { storage, capture, deps } = await setup();
    const report = await findOriginals(deps);
    expect(report).toMatchObject({ checked: 1, replaced: 1 });
    const after = (await storage.getCapture(capture.id)) as Capture;
    expect(after.source.originalMediaUrl).toBe(GIPHY);
    expect(after.media).toMatchObject({ width: 480, height: 272, animated: true });
    expect(after.user.tags).toEqual(["ceausescu"]);
    // Done: not looked at again.
    expect((await findOriginals(deps)).checked).toBe(0);
  });

  it("logged out, keeps the copy and tries again later, less often", async () => {
    const { storage, capture, deps, fake, attempts, advance } = await setup();
    fake.loggedIn = false;
    const first = await findOriginals(deps);
    expect(first.items[0]).toMatchObject({ status: "kept", why: expect.stringContaining("log in to Reddit") });
    expect(attempts()[capture.id]?.tries).toBe(1);
    // Not due again within a day.
    advance(DAY / 2);
    expect((await findOriginals(deps)).checked).toBe(0);
    // Logged in a day later: found.
    advance(DAY);
    fake.loggedIn = true;
    expect((await findOriginals(deps)).replaced).toBe(1);
    expect((await storage.getCapture(capture.id))!.source.originalMediaUrl).toBe(GIPHY);
    expect(attempts()[capture.id]).toBeUndefined();
  });

  it("while Reddit asked for a pause, stops and leaves the schedule alone", async () => {
    const { capture, deps, fake, attempts } = await setup();
    const paused = await findOriginals({ ...deps, paused: async () => ({ why: "refused" }) });
    expect(paused.checked).toBe(0);
    expect(fake.calls).toHaveLength(0);
    // A slow-down in the middle of an item: that item was not really tried.
    let pause: { why: string } | undefined;
    fake.loggedIn = false;
    const mid = await findOriginals({ ...deps, paused: async () => pause, fetch: async (i, init) => ((pause = { why: "slow-down" }), deps.fetch(i, init)) });
    expect(mid.replaced).toBe(0);
    expect(attempts()[capture.id]).toBeUndefined();
  });

  it("asked for one item, ignores the schedule", async () => {
    const { capture, deps, fake } = await setup();
    fake.loggedIn = false;
    await findOriginals(deps);
    fake.loggedIn = true;
    expect((await findOriginals(deps, { ids: [capture.id], force: true })).replaced).toBe(1);
  });

  it("refuses a smaller file and a different picture", async () => {
    const { storage, capture, deps, fake } = await setup();
    fake.original = gifOf(120, 68);
    expect((await findOriginals(deps)).items[0]).toMatchObject({ status: "kept", why: "the other file is smaller" });

    fake.original = gifOf(480, 272);
    const different = { ...deps, perceptualHash: async () => "ff00ff00ff00ff00" };
    expect((await findOriginals(different, { force: true })).items[0]).toMatchObject({ status: "kept", why: "the file found is a different picture" });
    expect((await storage.getCapture(capture.id))!.source.originalMediaUrl).toBe(PROXY);
  });

  it("upgrades a link-only item's address without storing a file", async () => {
    const { storage, capture, deps } = await setup("link");
    expect((await findOriginals(deps)).replaced).toBe(1);
    const after = (await storage.getCapture(capture.id))!;
    expect(after.media.stored).toBe("link");
    expect(after.source.originalMediaUrl).toBe(GIPHY);
    expect(storage.files.size).toBe(0);
  });

  it("leaves originals and imports alone", async () => {
    const { storage, capture, deps, fake } = await setup();
    await storage.putCapture({ ...capture, source: { ...capture.source, originalMediaUrl: "https://i.redd.it/abc.gif" } });
    expect((await findOriginals(deps)).checked).toBe(0);
    expect(fake.calls).toEqual([]);
  });
});
