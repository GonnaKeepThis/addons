import type { Capture } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { describe, expect, it } from "vitest";
import { seedLibrary } from "../seed";
import { LibraryIndex } from "../search";
import { withTags, withUse } from "../edit";
import { addPick, emptyStats, readSituation, SuggestModel, summarize } from "./index";

const NOW = new Date("2026-11-27T10:00:00.000Z");
const render = async (_: unknown, i: number) =>
  new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i, i + 1, i + 2])], { type: "image/png" });

async function library() {
  const captures = await seedLibrary(new MemoryStorage(), render, undefined, NOW.getTime());
  const by = (title: string) => captures.find((c) => c.context.postTitle?.startsWith(title))!;
  return { captures, by };
}

const replace = (list: Capture[], c: Capture) => list.map((x) => (x.id === c.id ? c : x));
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 864e5);

describe("readSituation", () => {
  it("reads the kind of moment, not the reaction", () => {
    expect([...readSituation("prod is down again, the deploy crashed").keys()][0]).toBe("bad news");
    expect([...readSituation("Just bought my new mechanical keyboard, rate my setup").keys()][0]).toBe("brag");
    expect([...readSituation("I told you, called it last week").keys()][0]).toBe("prediction");
    expect(readSituation("the weather in Lisbon").size).toBe(0);
  });

  it("knows a few Romanian and German cues", () => {
    expect(readSituation("mersi frumos").has("thanks")).toBe(true);
    expect(readSituation("der Server ist wieder abgestürzt").has("bad news")).toBe(true);
  });
});

describe("SuggestModel", () => {
  it("puts what you used for this kind of moment first, even over a more used one", async () => {
    const { captures, by } = await library();
    // "smug" has never been used; give it two uses on bad news.
    let smug = by("Trains in Germany");
    smug = withUse(smug, daysAgo(3), { site: "reddit", replyTo: "our staging server crashed overnight" });
    smug = withUse(smug, daysAgo(1), { site: "reddit", replyTo: "the build is broken again" });
    const list = replace(captures, smug);

    const ranked = new SuggestModel(list, NOW).suggest("prod is down, nothing works");
    expect(ranked[0]!.capture.id).toBe(smug.id);
    expect(ranked[0]!.why).toMatch(/bad news/);
    expect(ranked[0]!.fromContext).toBe(true);
  });

  it("matches words from the comments you used it on", async () => {
    const { captures, by } = await library();
    let hmm = by("ELI5 how do magnets");
    hmm = withUse(hmm, daysAgo(2), { replyTo: "my landlord wants another deposit" });
    const ranked = new SuggestModel(replace(captures, hmm), NOW).suggest("landlord deposit drama again");
    expect(ranked[0]!.capture.id).toBe(hmm.id);
    expect(ranked[0]!.why).toMatch(/landlord|deposit/);
  });

  it("uses stances for items never used, through the situation table", async () => {
    const { captures, by } = await library();
    // No uses anywhere; one item tagged with a stance that fits bad news.
    const fresh = captures.map((c) => ({ ...c, usage: { count: 0, recent: [] } }));
    const target = withTags(by("Neighbour dispute"), ["this is fine"]);
    const ranked = new SuggestModel(replace(fresh, target), NOW).suggest("we lost all the data, the backup failed");
    expect(ranked[0]!.capture.id).toBe(target.id);
    expect(ranked[0]!.why).toBe("“this is fine” for bad news");
  });

  it("learns your own stance for a situation over the prior", async () => {
    const { captures, by } = await library();
    // You answer brags with "applause"-tagged items, not the prior's "unimpressed".
    let clap = withTags(by("What's the dumbest"), ["applause"]);
    for (let d = 1; d <= 6; d++) clap = withUse(clap, daysAgo(d), { replyTo: `just bought my new car number ${d}` });
    const meh = withTags(by("TIL octopuses"), ["unimpressed"]);
    const other = withTags(by("Proposal at"), ["applause"]);
    const list = replace(replace(replace(captures, clap), meh), other);
    const ranked = new SuggestModel(list, NOW).suggest("look at my new watch");
    const pos = (id: string) => ranked.findIndex((s) => s.capture.id === id);
    // The never-used applause item now beats the never-used unimpressed one.
    expect(pos(other.id)).toBeLessThan(pos(meh.id));
  });

  it("falls back to frecency when nothing in the comment is usable", async () => {
    const { captures } = await library();
    const model = new SuggestModel(captures, NOW);
    expect(model.read("zzzz qqqq").usable).toBe(false);
    const ranked = model.suggest("zzzz qqqq");
    const plain = new LibraryIndex(captures).search({ sort: "frecent", now: NOW });
    expect(ranked.map((s) => s.capture.id)).toEqual(plain.map((c) => c.id));
    expect(ranked.every((s) => !s.fromContext && s.why === "")).toBe(true);
  });

  it("weighs a use from long ago less than a recent one", async () => {
    const { captures, by } = await library();
    const old = withUse(by("TIL octopuses"), daysAgo(400), { replyTo: "I can't believe this is real" });
    const recent = withUse(by("ELI5 how do magnets"), daysAgo(2), { replyTo: "no way, this is insane" });
    const ranked = new SuggestModel(replace(replace(captures, old), recent), NOW).suggest("wtf, unbelievable");
    const pos = (id: string) => ranked.findIndex((s) => s.capture.id === id);
    expect(pos(recent.id)).toBeLessThan(pos(old.id));
  });
});

describe("suggestion stats", () => {
  it("keeps only ranks and summarises them as mean reciprocal rank", () => {
    let s = emptyStats();
    s = addPick(s, 1, 4, NOW);
    s = addPick(s, 2, 1, NOW);
    s = addPick(s, 0, 1, NOW); // ignored
    expect(s.picks).toBe(2);
    const sum = summarize(s);
    expect(sum.mrrSuggested).toBeCloseTo((1 + 0.5) / 2);
    expect(sum.mrrPlain).toBeCloseTo((0.25 + 1) / 2);
    expect(Object.keys(s).sort()).toEqual(["firstPlain", "firstSuggested", "picks", "rrPlain", "rrSuggested", "since", "topPlain", "topSuggested"]);
  });
});
