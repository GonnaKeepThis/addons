import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EvalFixture, formatReport, runEval } from "./eval";
import { MockProvider } from "./providers/mock";
import type { ModelOutput } from "./prompt";

const fixtures = EvalFixture.array().parse(
  JSON.parse(readFileSync(new URL("../eval/fixtures.json", import.meta.url), "utf8")),
);

const answer = (intents: string[], meme: string | null = null, tags: string[] = ["x"]): ModelOutput => ({
  intents,
  tags,
  description: "d",
  image_text: "",
  meme_name: meme,
  meme_confidence: meme ? 0.9 : 0,
});

describe("eval harness", () => {
  it("has valid, uniquely named fixtures whose intents are all in the vocabulary", async () => {
    const { INTENT_VOCABULARY } = await import("./prompt");
    const vocab = new Set<string>(INTENT_VOCABULARY);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const f of fixtures) {
      for (const i of [...f.expect.anyIntent, ...f.expect.forbiddenIntents]) expect(vocab, `${f.id}: ${i}`).toContain(i);
    }
  });

  it("scores a model that follows the expectations above one that does not", async () => {
    const good = new MockProvider((input) => {
      const f = fixtures.find((x) => JSON.stringify(x.context) === JSON.stringify(input.context))!;
      return answer(f.expect.anyIntent.slice(0, 1).length ? f.expect.anyIntent.slice(0, 1) : ["relatable"], null, f.expect.anyTag.length ? f.expect.anyTag : ["x"]);
    });
    const bad = new MockProvider((input) => {
      const f = fixtures.find((x) => JSON.stringify(x.context) === JSON.stringify(input.context))!;
      return answer(f.expect.forbiddenIntents.length ? f.expect.forbiddenIntents : ["bored"]);
    });
    const broken = new MockProvider(() => {
      throw new Error("model down");
    });

    const g = await runEval(fixtures, good);
    const b = await runEval(fixtures, bad);
    const x = await runEval(fixtures, broken);
    expect(g.summary.meanScore).toBe(1);
    expect(g.summary.intentHitRate).toBe(1);
    expect(b.summary.meanScore).toBeLessThan(0.5);
    expect(b.summary.forbiddenRate).toBeGreaterThan(0.5);
    expect(x.summary).toMatchObject({ errors: fixtures.length, meanScore: 0 });
    expect(formatReport(g, b)).toMatch(/mean score\s+100% \(was/);
  });

  it("applies image checks only when the image was available", async () => {
    const f = fixtures.find((x) => x.image)!;
    const provider = new MockProvider(() => answer(f.expect.anyIntent.slice(0, 1), "Something Else"));
    const without = await runEval([f], provider);
    expect(without.rows[0]?.score?.memeOk).toBeUndefined();
    const withImage = await runEval([f], provider, async () => ({ mimeType: "image/png", data: "AAAA" }));
    expect(withImage.rows[0]?.score?.memeOk).toBe(false);
    expect(provider.calls.at(-1)?.frames).toHaveLength(1);
  });
});
