import { EnrichmentError, type Frame, KEY_WAIT_MS } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { MockProvider } from "./providers/mock";
import { enqueueEnrichment, MemoryJobStore, nextDueAt, resumeWaiting, runQueue } from "./queue";
import { OUTPUT, savedCapture } from "./test-helpers";

const frames = async (): Promise<Frame[]> => [{ mimeType: "image/png", data: "AAAA" }];

function clock(start = "2026-11-27T11:00:00.000Z") {
  let t = Date.parse(start);
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

describe("enrichment queue", () => {
  it("a problem of the whole connection waits, one call a run, and no job uses up its tries", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const t = clock();
    const ids = [];
    for (const seed of ["a", "b", "c", "d", "e", "f"]) ids.push((await savedCapture(storage, seed)).id);
    // A shared connection says busy (its service-wide ceiling): an hour's wait, every job would hear the same.
    const busy = new MockProvider(() => {
      throw new EnrichmentError("[ai-busy] busy", { retryable: true, retryAfterMs: 3_600_000, connectionWide: true });
    });
    for (const id of ids) await enqueueEnrichment(jobs, id, { now: t.now() });
    for (let hour = 0; hour < 12; hour++) {
      const report = await runQueue({ jobs, storage, provider: busy, toFrames: frames, now: t.now });
      expect(report.failed).toBe(0);
      t.advance(3_600_000);
    }
    // Twelve hours of refusals: one call an hour, never a storm, and every job still queued with its tries untouched.
    expect(busy.calls.length).toBeLessThanOrEqual(12);
    for (const job of jobs.jobs.values()) expect(job).toMatchObject({ status: "queued", attempts: 0 });
    // A fault of one picture still counts as its try.
    const broken = new MockProvider(() => {
      throw new EnrichmentError("bad answer", { retryable: true });
    });
    await runQueue({ jobs, storage, provider: broken, toFrames: frames, now: t.now });
    expect([...jobs.jobs.values()].some((j) => j.attempts === 1)).toBe(true);
  });

  it("enriches once, writes only ai fields and skips repeat work", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(() => OUTPUT);

    await enqueueEnrichment(jobs, capture.id);
    await enqueueEnrichment(jobs, capture.id);
    expect(jobs.jobs.size).toBe(1);

    const report = await runQueue({ jobs, storage, provider, toFrames: frames });
    expect(report.enriched).toBe(1);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context.postTitle).toBe("My code compiled first try");
    const saved = await storage.getCapture(capture.id);
    expect(saved?.ai).toMatchObject({ provider: "mock", model: "mock-1", intents: ["sarcasm", "unimpressed"] });
    expect(saved?.user).toEqual(capture.user);
    expect(jobs.jobs.size).toBe(0);

    // Same prompt and model already applied: no second call unless forced.
    await enqueueEnrichment(jobs, capture.id);
    expect((await runQueue({ jobs, storage, provider, toFrames: frames })).skipped).toBe(1);
    await enqueueEnrichment(jobs, capture.id, { force: true });
    expect((await runQueue({ jobs, storage, provider, toFrames: frames })).enriched).toBe(1);
    expect(provider.calls).toHaveLength(2);
  });

  it("holds a new keep back for its replies, and asking for it reads it now", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(() => OUTPUT);
    const t = clock();

    const job = await enqueueEnrichment(jobs, capture.id, { now: t.now(), waitForReplies: 3_600_000 });
    expect(job.waitingForReplies).toBe(true);
    expect((await runQueue({ jobs, storage, provider, toFrames: frames, now: t.now })).enriched).toBe(0);
    expect((await nextDueAt(jobs))?.toISOString()).toBe("2026-11-27T12:00:00.000Z");

    // Enqueued again without asking: still waits. Asked for: due now, no longer waiting.
    expect((await enqueueEnrichment(jobs, capture.id, { now: t.now() })).waitingForReplies).toBe(true);
    const asked = await enqueueEnrichment(jobs, capture.id, { now: t.now(), force: true });
    expect(asked.waitingForReplies).toBeUndefined();
    expect(asked.notBefore).toBe(t.now().toISOString());
    expect((await runQueue({ jobs, storage, provider, toFrames: frames, now: t.now })).enriched).toBe(1);
  });

  it("tags with a refreshed conversation, saves it, and passes other sightings along", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    await storage.putCapture({
      ...capture,
      sightings: [{ source: capture.source, context: { postTitle: "Ceaușescu la vânătoare", replies: [] }, seenAt: capture.createdAt }],
    });
    const provider = new MockProvider(() => OUTPUT);
    await enqueueEnrichment(jobs, capture.id);
    await runQueue({
      jobs,
      storage,
      provider,
      toFrames: frames,
      refresh: async (c) => ({ context: { ...c.context, replies: ["Nea Nicu"] } }),
    });
    expect(provider.calls[0]?.context.replies).toEqual(["Nea Nicu"]);
    expect(provider.calls[0]?.elsewhere?.[0]?.postTitle).toBe("Ceaușescu la vânătoare");
    expect((await storage.getCapture(capture.id))?.context.replies).toEqual(["Nea Nicu"]);
  });

  it("keeps tags the user typed while the model was running", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(async () => {
      const current = await storage.getCapture(capture.id);
      await storage.putCapture({ ...current!, user: { ...current!.user, tags: ["mine"] } });
      return OUTPUT;
    });
    await enqueueEnrichment(jobs, capture.id);
    await runQueue({ jobs, storage, provider, toFrames: frames });
    const saved = await storage.getCapture(capture.id);
    expect(saved?.user.tags).toEqual(["mine"]);
    expect(saved?.ai?.intents.length).toBeGreaterThan(0);
  });

  it("backs off on retryable errors, honours retry-after, and stops the run", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const a = await savedCapture(storage, "a");
    const b = await savedCapture(storage, "b");
    const c = clock();
    let fail = true;
    const provider = new MockProvider(() => {
      if (fail) throw new EnrichmentError("rate limited", { retryable: true, retryAfterMs: 5_000 });
      return OUTPUT;
    });
    await enqueueEnrichment(jobs, a.id, { now: c.now() });
    c.advance(1);
    await enqueueEnrichment(jobs, b.id, { now: c.now() });

    const first = await runQueue({ jobs, storage, provider, toFrames: frames, now: c.now });
    expect(first).toMatchObject({ retried: 1, enriched: 0 });
    expect(provider.calls).toHaveLength(1); // stopped after the rate limit
    expect((await jobs.get(a.id))?.attempts).toBe(1);
    expect((await nextDueAt(jobs))?.getTime()).toBe(c.now().getTime()); // b is due now

    fail = false;
    c.advance(5_000);
    const second = await runQueue({ jobs, storage, provider, toFrames: frames, now: c.now });
    expect(second.enriched).toBe(2);
    expect(await nextDueAt(jobs)).toBeUndefined();
  });

  it("fails permanently on a bad key and can be re-queued", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(() => {
      throw new EnrichmentError("bad key", { retryable: false });
    });
    await enqueueEnrichment(jobs, capture.id);
    expect((await runQueue({ jobs, storage, provider, toFrames: frames })).failed).toBe(1);
    expect(await jobs.get(capture.id)).toMatchObject({ status: "failed", lastError: "bad key" });
    expect(await nextDueAt(jobs)).toBeUndefined();
    expect((await enqueueEnrichment(jobs, capture.id)).status).toBe("queued");
  });

  it("waits on a rejected key without failing anything, and wakes when the settings change", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const a = await savedCapture(storage);
    let calls = 0;
    const provider = new MockProvider(() => {
      calls++;
      throw new EnrichmentError("the API key was rejected", { retryable: true, connectionWide: true, retryAfterMs: KEY_WAIT_MS });
    });
    const b = await savedCapture(storage, "b");
    const c = await savedCapture(storage, "c");
    for (const x of [a, b, c]) await enqueueEnrichment(jobs, x.id);
    for (let i = 0; i < 3; i++) await runQueue({ jobs, storage, provider, toFrames: frames });
    // One call for the whole queue: every job then waits hours, tries untouched, nothing marked failed.
    expect(calls).toBe(1);
    for (const x of [a, b, c]) expect(await jobs.get(x.id)).toMatchObject({ status: "queued", attempts: 0, waitingForConnection: true });
    expect(await nextDueAt(jobs)).toEqual(expect.any(Date));
    expect((await nextDueAt(jobs))!.getTime()).toBeGreaterThan(Date.now() + KEY_WAIT_MS - 60_000);
    expect(await resumeWaiting(jobs)).toBe(3);
    const fixed = new MockProvider(() => OUTPUT);
    expect((await runQueue({ jobs, storage, provider: fixed, toFrames: frames })).enriched).toBe(3);
  });

  it("a pause of one place holds only that place's jobs; the rest are tagged meanwhile", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const r = await savedCapture(storage, "r");
    const o = await savedCapture(storage, "o");
    await enqueueEnrichment(jobs, r.id, { now: new Date(Date.now() - 2) });
    await enqueueEnrichment(jobs, o.id, { now: new Date(Date.now() - 1) });
    const provider = new MockProvider(() => OUTPUT);
    const report = await runQueue({
      jobs,
      storage,
      provider,
      toFrames: frames,
      refresh: async (c) => {
        if (c.id === r.id) throw new EnrichmentError("Reddit asked for a pause", { retryable: true, placeWide: true, retryAfterMs: 30 * 60_000 });
        return undefined;
      },
    });
    expect(report).toMatchObject({ enriched: 1, retried: 1 });
    expect(await jobs.get(o.id)).toBeUndefined();
    const held = await jobs.get(r.id);
    expect(held).toMatchObject({ status: "queued", attempts: 0 });
    expect(held?.waitingForConnection).toBeUndefined();
  });

  it("gives up on an item that keeps killing the worker", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const c = clock();
    await enqueueEnrichment(jobs, capture.id, { now: c.now() });
    // Simulate five suspensions mid-job: claim, never finish, lease expires.
    for (let i = 0; i < 5; i++) {
      await jobs.claimNext(c.now(), 1_000);
      c.advance(1_001);
    }
    const report = await runQueue({ jobs, storage, provider: new MockProvider(() => OUTPUT), toFrames: frames, now: c.now });
    expect(report.failed).toBe(1);
    expect((await jobs.get(capture.id))?.status).toBe("failed");
  });

  it("drops jobs whose capture was deleted", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    await enqueueEnrichment(jobs, "gone");
    await runQueue({ jobs, storage, provider: new MockProvider(() => OUTPUT), toFrames: frames });
    expect(jobs.jobs.size).toBe(0);
  });

  it("runs end to end on the IndexedDB store", async () => {
    const storage = new LocalStorageProvider({ name: "q", indexedDB: new IDBFactory(), IDBKeyRange });
    const capture = await savedCapture(storage);
    await enqueueEnrichment(storage.jobs, capture.id);
    let tokens = 0;
    const report = await runQueue({
      jobs: storage.jobs,
      storage,
      provider: new MockProvider(() => OUTPUT),
      toFrames: frames,
      onUsage: (u) => void (tokens += u.inputTokens),
    });
    expect(report.enriched).toBe(1);
    expect(tokens).toBe(1000);
    expect((await storage.getCapture(capture.id))?.ai?.meme?.name).toBe("Hide the Pain Harold");
    expect(await storage.jobs.list()).toEqual([]);
  });
});

describe("keeps that are not for the provider", () => {
  it("ends the job quietly and sends nothing when the screen holds a keep back", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const a = await savedCapture(storage, "a");
    const b = await savedCapture(storage, "b");
    const provider = new MockProvider(() => OUTPUT);
    await enqueueEnrichment(jobs, a.id);
    await enqueueEnrichment(jobs, b.id);
    const done: string[] = [];
    const report = await runQueue({ jobs, storage, provider, toFrames: frames, screen: (c) => (c.id === a.id ? undefined : c), onJobDone: (id, how) => void done.push(`${id === a.id ? "a" : "b"}:${how}`) });
    expect(report).toMatchObject({ enriched: 1, held: 1, failed: 0 });
    expect(done.sort()).toEqual(["a:held", "b:enriched"]);
    expect(provider.calls).toHaveLength(1);
    expect(await jobs.list()).toEqual([]);
    expect((await storage.getCapture(a.id))?.ai).toBeUndefined();
  });

  it("sends only what the screen lets through, and stores the keep whole", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    await storage.putCapture({ ...capture, sightings: [{ source: capture.source, context: { postTitle: "from a chat", replies: [] }, seenAt: capture.createdAt }] });
    const provider = new MockProvider(() => OUTPUT);
    await enqueueEnrichment(jobs, capture.id);
    let refreshed = 0;
    await runQueue({
      jobs,
      storage,
      provider,
      toFrames: frames,
      // The picture alone: nothing of where it is from.
      screen: (c) => ({ ...c, source: { site: c.source.site, permalink: c.source.permalink, originalMediaUrl: c.source.originalMediaUrl, nsfw: false }, context: { replies: [] }, sightings: [] }),
      refresh: async () => (refreshed++, undefined),
    });
    expect(provider.calls[0]?.context).toEqual({ replies: [] });
    expect(provider.calls[0]?.elsewhere).toBeUndefined();
    expect(provider.calls[0]?.source).toEqual({ site: "reddit" });
    // Its thread is not read again when its words do not go along.
    expect(refreshed).toBe(0);
    const stored = await storage.getCapture(capture.id);
    expect(stored?.context.postTitle).toBe("My code compiled first try");
    expect(stored?.sightings).toHaveLength(1);
    expect(stored?.source.community).toBe("test");
  });

  it("asks again, and sends nothing, when a fresh reading finds the place closed", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(() => OUTPUT);
    await enqueueEnrichment(jobs, capture.id);
    const report = await runQueue({
      jobs,
      storage,
      provider,
      toFrames: frames,
      screen: (c) => (c.source.closed ? undefined : c),
      refresh: async () => ({ closed: true }),
    });
    expect(report).toMatchObject({ enriched: 0, held: 1 });
    expect(provider.calls).toHaveLength(0);
    expect((await storage.getCapture(capture.id))?.source.closed).toBe(true);
    expect(await jobs.list()).toEqual([]);
  });

  it("remembers a place found open, so it need not be asked again", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    await enqueueEnrichment(jobs, capture.id);
    await runQueue({ jobs, storage, provider: new MockProvider(() => OUTPUT), toFrames: frames, refresh: async (c) => ({ context: c.context, closed: false }) });
    expect((await storage.getCapture(capture.id))?.source.closed).toBe(false);
  });

  it("lets a refresh end the job with its own words", async () => {
    const storage = new MemoryStorage();
    const jobs = new MemoryJobStore();
    const capture = await savedCapture(storage);
    const provider = new MockProvider(() => OUTPUT);
    await enqueueEnrichment(jobs, capture.id);
    const report = await runQueue({
      jobs,
      storage,
      provider,
      toFrames: frames,
      refresh: async () => {
        throw new EnrichmentError("could not ask the site", { retryable: false });
      },
    });
    expect(report.failed).toBe(1);
    expect(provider.calls).toHaveLength(0);
    expect((await jobs.get(capture.id))?.lastError).toBe("could not ask the site");
  });

  it("marks a job the person pressed for, and a press clears a wait", async () => {
    const jobs = new MemoryJobStore();
    const waiting = await enqueueEnrichment(jobs, "x", { waitForReplies: 60_000 });
    expect(waiting.waitingForReplies).toBe(true);
    const pressed = await enqueueEnrichment(jobs, "x", { asked: true });
    expect(pressed).toMatchObject({ asked: true, force: false });
    expect(pressed.waitingForReplies).toBeUndefined();
    // A later bulk request does not take the press away.
    expect((await enqueueEnrichment(jobs, "x", { force: true })).asked).toBe(true);
    expect((await enqueueEnrichment(jobs, "y", { asked: true, waitForReplies: 60_000 })).waitingForReplies).toBeUndefined();
  });
});
