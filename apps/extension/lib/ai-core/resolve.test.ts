import type { ExtraEditModels } from "@gonnakeepthis/ai";
import { describe, expect, it } from "vitest";
import { agreedKey, type Facts, factsFrom, type Known, type LocalState } from "./facts";
import { JOB_IDS, type JobId, JOBS } from "./jobs";
import { resolve, type Resolved } from "./resolve";

/** A connection a build's extras might bring ("extra"), with one picture model, for these tests. */
const THEIR_PICTURES: ExtraEditModels = {
  models: [{ provider: "extra", model: "their-model", label: "Their model", family: "gemini", maxInputs: 3, usdPerImage: 0, goodAt: "Edits", checked: true, allowance: true }],
  defaults: { ask: "their-model", translate: "their-model" },
};


const READY: LocalState = { state: "ready" };
const FAILED: LocalState = { state: "failed", why: "no graphics chip" };
const gemini = { tagger: { id: "gemini", label: "Gemini Flash", state: "ready" }, keyed: ["gemini"] } as const satisfies Partial<Known>;

/** Seven devices, one product. */
const DEVICES = {
  strong: factsFrom({ keyed: [], translator: true, local: { pictureModel: READY } }),
  strongGemini: factsFrom({ ...gemini, translator: true, local: { pictureModel: READY } }),
  noTranslator: factsFrom({ keyed: [], translator: false, local: { pictureModel: READY } }),
  old: factsFrom({ keyed: [], translator: false, local: { pictureModel: FAILED, textModel: READY } }),
  oldGemini: factsFrom({ ...gemini, translator: false, local: { pictureModel: FAILED, textModel: READY } }),
  ownServer: factsFrom({ tagger: { id: "local", label: "Ollama · llava", state: "ready" }, keyed: [], translator: true, local: { pictureModel: READY } }),
  work: factsFrom({ ...gemini, translator: true, local: { pictureModel: READY }, off: { ai: true } }),
} satisfies Record<string, Facts>;

const short = (r: Resolved) => (r.way ? r.way.engine : `no: ${r.none}`) + (r.ask ? ` (ask ${r.ask.engine})` : "");

/** The whole design as one table: job by device. */
const TABLE: Record<JobId, Record<keyof typeof DEVICES, string>> = {
  "read-words": { strong: "rules", strongGemini: "rules", noTranslator: "rules", old: "rules", oldGemini: "rules", ownServer: "rules", work: "rules" },
  "same-picture": { strong: "rules", strongGemini: "rules", noTranslator: "rules", old: "rules", oldGemini: "rules", ownServer: "rules", work: "rules" },
  "pool-score": { strong: "picture-model", strongGemini: "picture-model", noTranslator: "picture-model", old: "text-model", oldGemini: "text-model", ownServer: "picture-model", work: "rules" },
  "reply-memory": { strong: "picture-model", strongGemini: "picture-model", noTranslator: "picture-model", old: "text-model", oldGemini: "text-model", ownServer: "picture-model", work: "no: device-cannot" },
  "picture-numbers": { strong: "picture-model", strongGemini: "picture-model", noTranslator: "picture-model", old: "no: device-cannot", oldGemini: "no: device-cannot (ask gemini)", ownServer: "picture-model", work: "no: off-here" },
  "sentence-numbers": { strong: "picture-model", strongGemini: "picture-model", noTranslator: "picture-model", old: "text-model", oldGemini: "text-model (ask gemini)", ownServer: "picture-model", work: "no: off-here" },
  translate: { strong: "browser", strongGemini: "browser", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "gemini", ownServer: "browser", work: "browser" },
  describe: { strong: "no: needs-ai", strongGemini: "gemini", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "gemini", ownServer: "local", work: "no: off-here" },
  pick: { strong: "no: needs-ai", strongGemini: "no: ask-first (ask gemini)", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "no: ask-first (ask gemini)", ownServer: "local", work: "no: off-here" },
  plan: { strong: "no: needs-ai", strongGemini: "no: ask-first (ask gemini)", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "no: ask-first (ask gemini)", ownServer: "local", work: "no: off-here" },
  caption: { strong: "no: needs-ai", strongGemini: "no: ask-first (ask gemini)", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "no: ask-first (ask gemini)", ownServer: "local", work: "no: off-here" },
  "edit-picture": { strong: "no: needs-ai", strongGemini: "gemini", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "gemini", ownServer: "no: needs-ai", work: "no: off-here" },
  "cut-out": { strong: "no: needs-ai", strongGemini: "no: needs-ai", noTranslator: "no: needs-ai", old: "no: needs-ai", oldGemini: "no: needs-ai", ownServer: "no: needs-ai", work: "no: off-here" },
};

describe("who does each job, on seven devices", () => {
  for (const job of JOB_IDS) {
    it(job, () => {
      const got = Object.fromEntries(Object.entries(DEVICES).map(([name, f]) => [name, short(resolve(job, f))]));
      expect(got).toEqual(TABLE[job]);
    });
  }
});

/** Many devices: every mix of models, translator, connections, switches, choices and stored yeses. */
function* everyDevice(): Generator<Facts> {
  const locals: LocalState[] = [{ state: "absent" }, READY, FAILED];
  const taggers: Known["tagger"][] = [
    undefined,
    gemini.tagger,
    { id: "anthropic", label: "Claude Haiku 5.5", state: "ready" },
    { id: "local", label: "Ollama", state: "ready" },
    { id: "gemini", label: "Gemini Flash", state: "needs-key" },
    { id: "extra", label: "Their AI", state: "ready" },
    { id: "extra", label: "Their AI", state: "needs-setup" },
  ];
  const keys: Known["keyed"][] = [[], ["gemini"], ["fal", "openrouter"], ["extra"], ["gemini", "extra"]];
  for (const pictureModel of locals)
    for (const textModel of locals)
      for (const translator of [false, true])
        for (const tagger of taggers)
          for (const keyed of keys)
            for (const ai of [false, true])
              for (const finding of ["auto", "device", "yours"] as const)
                for (const agreed of [[], [agreedKey("gemini", "lines"), agreedKey("gemini", "typed"), agreedKey("gemini", "pictures")]])
                  yield factsFrom({ tagger, keyed, extra: THEIR_PICTURES, translator, local: { pictureModel, textModel }, off: { ai }, finding, agreed });
}

describe("the rules hold on every device", () => {
  const all = [...everyDevice()];

  it("a job that stays on the device never reaches a connection", () => {
    for (const f of all)
      for (const job of JOB_IDS.filter((j) => JOBS[j].group === "device-only")) {
        const r = resolve(job, f);
        expect([r.way, ...r.then].every((w) => !w || w.on === "device")).toBe(true);
        expect(r.ask).toBeUndefined();
      }
  });

  it("out is asked: nothing goes to a connection by itself without a stored yes", () => {
    for (const f of all)
      for (const job of JOB_IDS.filter((j) => JOBS[j].asks === "once")) {
        const r = resolve(job, f);
        for (const w of [r.way, ...r.then]) if (w?.on === "yours" && !w.stays) expect(f.agreed).toContain(agreedKey(w.engine, JOBS[job].sends!));
      }
  });

  it("finding leaves the device only when the person chose that", () => {
    for (const f of all.filter((x) => x.choices.finding !== "yours"))
      for (const job of ["picture-numbers", "sentence-numbers"] as const) expect(resolve(job, f).way?.on ?? "device").toBe("device");
  });

  it("with AI off here nothing uses a connection or a model of ours", () => {
    for (const f of all.filter((x) => x.off.ai))
      for (const job of JOB_IDS) {
        const r = resolve(job, f);
        for (const w of [r.way, ...r.then]) expect(w === undefined || (w.on === "device" && (w.engine === "rules" || w.engine === "browser"))).toBe(true);
        expect(r.ask).toBeUndefined();
      }
  });

  it("down is silent: a choice this device cannot meet steps down and says so, without failing", () => {
    for (const f of all.filter((x) => x.choices.finding === "yours")) {
      const r = resolve("sentence-numbers", f);
      if (r.way?.on === "yours") continue;
      expect(r.unmet).toBe(true);
      const same = resolve("sentence-numbers", { ...f, choices: { ...f.choices, finding: "auto" } });
      expect(r.way).toEqual(same.way);
    }
  });

  it("a connection that is not ready here is never used and never offered", () => {
    for (const f of all)
      for (const job of JOB_IDS) {
        const r = resolve(job, f);
        const notReady = new Set(f.connections.filter((c) => c.state !== "ready").map((c) => c.id));
        for (const w of [r.way, ...r.then]) if (w?.on === "yours") expect(notReady.has(w.engine)).toBe(false);
        if (r.ask) expect(notReady.has(r.ask.engine)).toBe(false);
      }
  });

  it("with nothing at all, what needs no model still works", () => {
    const bare = factsFrom({ keyed: [], translator: false });
    expect(resolve("read-words", bare).way).toEqual({ on: "device", engine: "rules" });
    expect(resolve("same-picture", bare).way).toEqual({ on: "device", engine: "rules" });
    expect(resolve("pool-score", bare).way).toEqual({ on: "device", engine: "rules" });
  });
});

/** The extras' connection (lib/extra-ai.ts), as two more devices: it runs there, picked for tagging or not. */
describe("the extras' connection decides like any connection", () => {
  const theirs = { id: "extra", label: "Their AI", state: "ready" } as const;
  const THEIRS = {
    tags: factsFrom({ tagger: theirs, keyed: ["extra"], extra: THEIR_PICTURES, translator: false }),
    beside: factsFrom({ keyed: ["extra"], extra: THEIR_PICTURES, translator: false }),
    withGemini: factsFrom({ keyed: ["gemini", "extra"], extra: THEIR_PICTURES, translator: false }),
  } satisfies Record<string, Facts>;
  const COLUMN: Record<JobId, Record<keyof typeof THEIRS, string>> = {
    "read-words": { tags: "rules", beside: "rules", withGemini: "rules" },
    "same-picture": { tags: "rules", beside: "rules", withGemini: "rules" },
    "pool-score": { tags: "rules", beside: "rules", withGemini: "rules" },
    "reply-memory": { tags: "no: device-cannot", beside: "no: device-cannot", withGemini: "no: device-cannot" },
    "picture-numbers": { tags: "no: device-cannot", beside: "no: device-cannot", withGemini: "no: device-cannot (ask gemini)" },
    "sentence-numbers": { tags: "no: device-cannot", beside: "no: device-cannot", withGemini: "no: device-cannot (ask gemini)" },
    translate: { tags: "extra", beside: "extra", withGemini: "gemini" },
    // Tagging only where the person picked it: being there is not a yes.
    describe: { tags: "extra", beside: "no: needs-ai", withGemini: "no: needs-ai" },
    pick: { tags: "no: ask-first (ask extra)", beside: "no: ask-first (ask extra)", withGemini: "no: ask-first (ask gemini)" },
    plan: { tags: "no: ask-first (ask extra)", beside: "no: ask-first (ask extra)", withGemini: "no: ask-first (ask gemini)" },
    caption: { tags: "no: ask-first (ask extra)", beside: "no: ask-first (ask extra)", withGemini: "no: ask-first (ask gemini)" },
    // A key of the person's own comes first for pictures.
    "edit-picture": { tags: "extra", beside: "extra", withGemini: "gemini" },
    "cut-out": { tags: "no: needs-ai", beside: "no: needs-ai", withGemini: "no: needs-ai" },
  };
  for (const job of JOB_IDS)
    it(job, () => {
      expect(Object.fromEntries(Object.entries(THEIRS).map(([name, f]) => [name, short(resolve(job, f))]))).toEqual(COLUMN[job]);
    });

  it("it leaves the device, so what it would send by itself waits for a yes, and tagging's yes is the switch", () => {
    const way = resolve("describe", THEIRS.tags).way;
    expect(way).toMatchObject({ on: "yours", engine: "extra", stays: false, sends: "pictures" });
    expect(THEIRS.tags.agreed).toEqual([agreedKey("extra", "pictures")]);
    const asked = factsFrom({ tagger: theirs, keyed: ["extra"], extra: THEIR_PICTURES, translator: false, agreed: [agreedKey("extra", "lines")] });
    expect(resolve("pick", asked).way).toMatchObject({ engine: "extra", sends: "lines" });
  });
});

describe("choosing a connection for finding", () => {
  const f = factsFrom({ ...gemini, translator: true, local: { pictureModel: READY }, finding: "yours", agreed: [agreedKey("gemini", "typed")] });
  it("uses it once the person said yes to what it sends, with this device as the net", () => {
    const r = resolve("sentence-numbers", f);
    expect(r.way).toMatchObject({ on: "yours", engine: "gemini", sends: "typed" });
    expect(r.then).toEqual([{ on: "device", engine: "picture-model" }]);
  });
  it("a server of the person's own needs no yes and sends nothing", () => {
    const own = factsFrom({ tagger: { id: "local", label: "Ollama", state: "ready" }, keyed: [], translator: false });
    expect(resolve("pick", own).way).toEqual({ on: "yours", engine: "local", name: "Ollama", stays: true });
  });
});
