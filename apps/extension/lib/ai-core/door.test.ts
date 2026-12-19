import type { ExtraEditModels } from "@gonnakeepthis/ai";
import { CAPTURE_SCHEMA_VERSION, type Capture } from "@gonnakeepthis/core";
import { describe, expect, it, vi } from "vitest";
import { CannotTake, door, EstimateFirst, HeldBack, NoWayError } from "./door";
import { agreedKey, factsFrom } from "./facts";
import { JOB_IDS, JOBS, type Sends } from "./jobs";
import type { Entry } from "./ledger";
import { resolve } from "./resolve";


/** A connection a build's extras might bring ("extra"), with one picture model, for these tests. */
const THEIR_PICTURES: ExtraEditModels = {
  models: [{ provider: "extra", model: "their-model", label: "Their model", family: "gemini", maxInputs: 3, usdPerImage: 0, goodAt: "Edits", checked: true, allowance: true }],
  defaults: { ask: "their-model", translate: "their-model" },
};

const withGemini = factsFrom({ tagger: { id: "gemini", label: "Gemini Flash", state: "ready" }, keyed: ["gemini"], translator: true, agreed: [agreedKey("gemini", "lines")] });

describe("the one door", () => {
  it("runs the job on the way resolve names, and notes it", async () => {
    const notes: Entry[] = [];
    const run = door({ facts: () => withGemini, note: (e) => void notes.push(e) });
    const got = await run("translate", { browser: async ({ input }: { input: string }) => input.toUpperCase() }, "salut");
    expect(got).toEqual({ output: "SALUT", way: { on: "device", engine: "browser" } });
    expect(notes).toMatchObject([{ job: "translate", engine: "browser", ok: true }]);
  });

  it("an input the first engine cannot take goes to the next way; that is not a failure", async () => {
    const notes: Entry[] = [];
    const run = door({ facts: () => withGemini, note: (e) => void notes.push(e) });
    const got = await run<string, string>(
      "translate",
      {
        browser: async () => {
          throw new CannotTake("no such language here");
        },
        gemini: async () => "from gemini",
      },
      "x",
      { usd: () => 0.001 },
    );
    expect(got.output).toBe("from gemini");
    expect(got.way).toMatchObject({ on: "yours", engine: "gemini", sends: "text" });
    expect(notes).toMatchObject([{ engine: "gemini", ok: true, usd: 0.001 }]);
  });

  it("when no way can take it, the last reason is what the person reads", async () => {
    const run = door({ facts: () => factsFrom({ keyed: [], translator: true }) });
    await expect(
      run("translate", { browser: async () => Promise.reject(new CannotTake("your browser cannot translate from xx to Romanian")) }, "x"),
    ).rejects.toThrow("your browser cannot translate from xx to Romanian");
  });

  it("no way at all is said as such, and no engine is called", async () => {
    const engine = vi.fn();
    const run = door({ facts: () => factsFrom({ keyed: [], translator: false }) });
    await expect(run("translate", { browser: engine, yours: engine }, "x")).rejects.toBeInstanceOf(NoWayError);
    expect(engine).not.toHaveBeenCalled();
  });

  it("nothing new leaves unasked: without the stored yes the connection is not called", async () => {
    const engine = vi.fn();
    const unasked = factsFrom({ tagger: { id: "gemini", label: "Gemini Flash", state: "ready" }, keyed: ["gemini"], translator: true });
    await expect(door({ facts: () => unasked })("pick", { yours: engine }, "q")).rejects.toMatchObject({ why: "ask-first" });
    expect(engine).not.toHaveBeenCalled();
  });

  it("other people's words are scrubbed on the way to a paid connection, and only there", async () => {
    const seen: string[] = [];
    const engines = { yours: async ({ input }: { input: { thread: string } }) => void seen.push(input.thread) };
    const scrubbed = (i: { thread: string }, scrub: (t: string | undefined) => string) => ({ thread: scrub(i.thread) });
    await door({ facts: () => withGemini })("pick", engines, { thread: "u/someone said hi to @friend" }, { scrubbed });
    const own = factsFrom({ tagger: { id: "local", label: "Ollama", state: "ready" }, keyed: [], translator: false });
    await door({ facts: () => own })("pick", engines, { thread: "u/someone said hi to @friend" }, { scrubbed });
    expect(seen).toEqual(["[user] said hi to [user]", "u/someone said hi to @friend"]);
  });

  it("a paid connection never works through a pile unasked", async () => {
    const engine = vi.fn(async () => "ok");
    const run = door({ facts: () => withGemini });
    await expect(run("describe", { yours: engine }, "picture", { many: 3000 })).rejects.toBeInstanceOf(EstimateFirst);
    expect(engine).not.toHaveBeenCalled();
    await run("describe", { yours: engine }, "picture", { many: 3000, agreedToMany: true });
    await run("describe", { yours: engine }, "picture", { many: 3 });
    expect(engine).toHaveBeenCalledTimes(2);
  });

  it("a call that outlasts the job's limit is dropped, told to stop, and noted as failed", async () => {
    vi.useFakeTimers();
    try {
      const notes: Entry[] = [];
      let stopped = false;
      const run = door({ facts: () => withGemini, note: (e) => void notes.push(e), now: () => 0 });
      const pending = run("pick", { yours: ({ signal }) => new Promise<string>(() => signal.addEventListener("abort", () => (stopped = true))) }, "q");
      const failed = expect(pending).rejects.toThrow(/longer than 10 s/);
      await vi.advanceTimersByTimeAsync(10_001);
      await failed;
      expect(stopped).toBe(true);
      expect(notes).toMatchObject([{ job: "pick", ok: false }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

const keep = (more: Partial<Capture> = {}): Capture => ({
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: "k",
  contentHash: "a".repeat(64),
  createdAt: "2026-12-09T10:00:00.000Z",
  updatedAt: "2026-12-09T10:00:00.000Z",
  media: { mimeType: "image/png", byteSize: 1, stored: "file" } as Capture["media"],
  source: { site: "reddit", permalink: "https://www.reddit.com/r/memes/comments/abc/x/", originalMediaUrl: "https://i.redd.it/x.png", community: "memes", nsfw: false },
  context: { replies: [] },
  sightings: [],
  user: { tags: [], favourite: false },
  usage: { count: 0, recent: [] },
  ...more,
});
const MARKED = keep({ user: { tags: [], favourite: false, notForAi: true } });
const FROM_CHAT = keep({ source: { site: "web", permalink: "https://web.whatsapp.com/", originalMediaUrl: "https://i.example/x.png", community: "web.whatsapp.com", nsfw: false } });

describe("a keep that is held back", () => {
  const SENDS: Sends[] = ["text", "question", "lines", "pictures", "typed"];
  // Every connection here, every yes given, finding done by the connection: every job that can leave, would.
  const everything = (local: boolean) =>
    factsFrom({
      tagger: { id: "gemini", label: "Gemini Flash", state: "ready" },
      keyed: ["gemini", "fal"],
      translator: false,
      finding: "yours",
      agreed: SENDS.flatMap((s) => [agreedKey("gemini", s), agreedKey("fal", s)]),
      ...(local ? { local: { pictureModel: { state: "ready" as const }, textModel: { state: "ready" as const } } } : {}),
    });
  const leaving = JOB_IDS.filter((job) => {
    const way = resolve(job, everything(false)).way;
    return way?.on === "yours" && !way.stays;
  });

  it("covers every job that can leave this device", () => {
    expect(leaving.sort()).toEqual(JOB_IDS.filter((j) => JOBS[j].group !== "device-only").sort());
  });

  it.each(leaving)("%s: a marked keep leaves only on a press beside a line that says so", async (job) => {
    const engine = vi.fn(async () => "sent");
    const run = door({ facts: () => everything(false), reads: () => ["reddit"] });
    const going = run(job, { yours: engine }, "input", { keeps: [MARKED] });
    if (JOBS[job].asks === "click") {
      await going;
      expect(engine).toHaveBeenCalledTimes(1);
    } else {
      await expect(going).rejects.toMatchObject({ why: "marked" });
      await expect(run(job, { yours: engine }, "input", { keeps: [MARKED], asked: true })).rejects.toBeInstanceOf(HeldBack);
      expect(engine).not.toHaveBeenCalled();
    }
  });

  it.each(["edit-picture", "translate"] as const)("%s: the extras' connection never takes a marked keep, not even on a press; a key of your own still can", async (job) => {
    const facts = factsFrom({
      keyed: ["extra", "gemini"],
      extra: THEIR_PICTURES,
      translator: false,
      agreed: SENDS.flatMap((s) => [agreedKey("extra", s), agreedKey("gemini", s)]),
    });
    const extra = vi.fn(async () => "from their AI");
    const gemini = vi.fn(async () => "from your key");
    const run = door({ facts: () => facts, reads: () => ["reddit"] });
    const way = resolve(job, facts);
    // Only their AI here: the marked keep is held back, said as such.
    await expect(run(job, { extra }, "input", { keeps: [MARKED] })).rejects.toMatchObject({ why: "marked" });
    expect(extra).not.toHaveBeenCalled();
    // Unmarked, it goes.
    await run(job, { extra }, "input", { keeps: [keep()] });
    expect(extra).toHaveBeenCalledTimes(1);
    // A key of the person's own takes the marked keep on the press, as before.
    if ([way.way, ...way.then].some((w) => w?.engine === "gemini")) {
      const got = await run(job, { extra, gemini }, "input", { keeps: [MARKED] });
      expect(got.output).toBe("from your key");
      expect(extra).toHaveBeenCalledTimes(1);
    }
  });

  it.each(leaving.filter((j) => JOBS[j].asks !== "click"))("%s: a keep from a source that is off leaves only when pressed for", async (job) => {
    const engine = vi.fn(async () => "sent");
    const run = door({ facts: () => everything(false), reads: () => ["reddit"] });
    await expect(run(job, { yours: engine }, "input", { keeps: [keep(), FROM_CHAT] })).rejects.toMatchObject({ why: "off" });
    expect(engine).not.toHaveBeenCalled();
    await run(job, { yours: engine }, "input", { keeps: [FROM_CHAT], asked: true });
    await run(job, { yours: engine }, "input", { keeps: [keep()] });
    await door({ facts: () => everything(false), reads: () => ["reddit", "chats"] })(job, { yours: engine }, "input", { keeps: [FROM_CHAT] });
    expect(engine).toHaveBeenCalledTimes(3);
  });

  it("reads only Reddit when nobody says which sources are on", async () => {
    const engine = vi.fn(async () => "sent");
    const run = door({ facts: () => everything(false) });
    await expect(run("describe", { yours: engine }, "input", { keeps: [FROM_CHAT] })).rejects.toBeInstanceOf(HeldBack);
    await run("describe", { yours: engine }, "input", { keeps: [keep()] });
    expect(engine).toHaveBeenCalledTimes(1);
  });

  it("still gets done on this device: down is silent", async () => {
    const yours = vi.fn(async () => "sent");
    const here = vi.fn(async () => "on this device");
    const run = door({ facts: () => everything(true), reads: () => ["reddit"] });
    const got = await run("picture-numbers", { yours, "picture-model": here }, "input", { keeps: [MARKED] });
    expect(got).toMatchObject({ output: "on this device", way: { on: "device" } });
    expect(yours).not.toHaveBeenCalled();
  });

  it("is not asked about by a connection that stays on the person's own computer", async () => {
    const engine = vi.fn(async () => "read here");
    const own = factsFrom({ tagger: { id: "local", label: "Ollama · llava", state: "ready" }, keyed: [], translator: false });
    await door({ facts: () => own, reads: () => [] })("describe", { yours: engine }, "input", { keeps: [MARKED, FROM_CHAT] });
    expect(engine).toHaveBeenCalledTimes(1);
  });

  it("gives a connection on the person's own computer longer", async () => {
    vi.useFakeTimers();
    try {
      const own = factsFrom({ tagger: { id: "local", label: "Ollama · llava", state: "ready" }, keyed: [], translator: false });
      const pending = door({ facts: () => own, now: () => 0 })("describe", { yours: () => new Promise<string>(() => undefined) }, "input");
      const failed = expect(pending).rejects.toThrow(/longer than 300 s/);
      await vi.advanceTimersByTimeAsync(300_001);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });
});
