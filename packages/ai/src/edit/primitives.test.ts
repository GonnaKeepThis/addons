import { describe, expect, it } from "vitest";
import { ASK, CHANGE_CAPTION, UPSCALE } from "./actions";
import { geminiEngine, falEngine } from "./engines";
import { findModel } from "./models";
import { areaStrategy, describeBox, type Picture, planRuns, resolvePrompt } from "./primitives";

const img = (n: number) => ({ bytes: new Uint8Array([n]), mimeType: "image/png" });
const cat: Picture = { id: "c", image: img(1), name: "cat", caption: "I CAN HAS", tags: ["cat", "lol"], marks: [{ letter: "A", box: { x: 0.1, y: 0.2, w: 0.3, h: 0.3 } }] };
const boss: Picture = { id: "b", image: img(2), name: "boss", caption: "WHO DID THIS" };
const plain: Picture = { id: "p", image: img(3) };
const nb = findModel("gemini", "gemini-nano-banana-2.1")!;

describe("resolvePrompt", () => {
  it("turns @refs, names and areas into words the model understands", () => {
    const r = resolvePrompt("Put @boss's face on @1.A, keep @1", [cat, boss]);
    expect(r.prompt).toBe(`Put picture 2's face on ${describeBox(cat.marks![0]!.box)} of picture 1, keep picture 1`);
    expect(r.referenced).toEqual([0, 1]);
    expect(r.marks).toEqual([[0, "A"]]);
    expect(r.problems).toEqual([]);
  });

  it("fills a picture's own variables, by number or name", () => {
    expect(resolvePrompt("Was: {{2.caption}} / {{cat.tags}}", [cat, boss]).prompt).toBe("Was: WHO DID THIS / cat, lol");
    expect(resolvePrompt("Translate {{caption}}", [cat, boss], 1).prompt).toBe("Translate WHO DID THIS");
  });

  it("reports what points at nothing instead of guessing", () => {
    expect(resolvePrompt("{{caption}}", [cat, boss]).problems[0]).toMatch(/Say whose caption/);
    expect(resolvePrompt("@3 and @dog", [cat, boss]).problems).toEqual(['There is no picture "@3".', 'There is no picture "@dog".']);
    expect(resolvePrompt("@1.B", [cat]).problems[0]).toMatch(/has no area B/);
    expect(resolvePrompt("{{caption}}", [plain]).problems[0]).toMatch(/has no caption yet/);
  });

  it("leaves e-mail addresses and unknown blanks alone", () => {
    expect(resolvePrompt("mail a@b.c about {{mood}}", [cat]).prompt).toBe("mail a@b.c about {{mood}}");
  });
});

describe("planRuns", () => {
  it("each: one call per picture, variables from that picture", () => {
    const plan = planRuns(CHANGE_CAPTION, [cat, boss], { text: "ok" }, nb);
    expect(plan.runs.map((r) => r.fromIds)).toEqual([["c"], ["b"]]);
    expect(plan.runs[0]!.request.images).toHaveLength(1);
    expect(plan.runs[0]!.request.images[0]!.label).toBeUndefined();
  });

  it("together: one labelled call", () => {
    const plan = planRuns(ASK, [cat, boss], { prompt: "Swap @1 and @boss" }, nb);
    expect(plan.runs).toHaveLength(1);
    expect(plan.runs[0]!.request.images.map((i) => i.label)).toEqual(["Picture 1 (cat)", "Picture 2 (boss)"]);
    expect(plan.runs[0]!.request.prompt).toContain("Swap picture 1 and picture 2");
  });

  it("lets the free prompt run per picture instead", () => {
    const plan = planRuns(ASK, [cat, boss], { prompt: "Make it VHS, keep {{caption}}" }, nb, { mode: "each" });
    expect(plan.runs.map((r) => r.request.prompt)).toEqual(["Using the provided image: Make it VHS, keep I CAN HAS", "Using the provided image: Make it VHS, keep WHO DID THIS"]);
  });

  it("refuses more pictures than the model takes together", () => {
    expect(planRuns(ASK, [cat, boss], { prompt: "x" }, { ...nb, maxInputs: 1 }).problems[0]).toMatch(/up to 1 picture/);
  });

  it("sends no prompt for promptless actions", () => {
    expect(planRuns(UPSCALE, [cat], {}, nb).runs[0]!.request.prompt).toBe("");
  });

  it("chooses how an area reaches the model", () => {
    expect(areaStrategy({ maxInputs: 1, mask: true }, "each", 1)).toBe("mask");
    expect(areaStrategy({ maxInputs: 4 }, "each", 1)).toBe("crop-paste");
    expect(areaStrategy({ maxInputs: 4 }, "together", 1)).toBe("outline");
    expect(areaStrategy({ maxInputs: 4 }, "each", 0)).toBe("words");
  });
});

describe("labels on the wire", () => {
  it("Gemini gets each label right before its picture", async () => {
    let body: any;
    const f = (async (_u: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init!.body));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: btoa("x") } }] } }] }));
    }) as typeof fetch;
    const plan = planRuns(ASK, [cat, boss], { prompt: "@2 on @1" }, nb);
    await geminiEngine.edit(plan.runs[0]!.request, { apiKey: "k", model: "m", fetch: f });
    const parts = body.contents[0].parts;
    expect(parts.map((p: any) => p.text ?? "img")).toEqual(["Picture 1 (cat):", "img", "Picture 2 (boss):", "img", "Using the provided image: picture 2 on picture 1".replace("Using the provided image: ", "You get 2 pictures, in order. ")]);
  });

  it("fal gets a legend, since it takes a plain list", async () => {
    let body: any;
    const f = (async (u: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ request_id: "r" }));
      }
      if (String(u).endsWith("/status")) return new Response(JSON.stringify({ status: "COMPLETED" }));
      if (String(u).endsWith("/requests/r")) return new Response(JSON.stringify({ images: [{ url: "data:image/png;base64,eA==" }] }));
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const plan = planRuns(ASK, [cat, boss], { prompt: "@2 on @1" }, nb);
    await falEngine(() => "image_urls", 0).edit(plan.runs[0]!.request, { apiKey: "k", model: "fal-ai/x", fetch: f });
    expect(body.prompt).toMatch(/^Picture 1 \(cat\), Picture 2 \(boss\), in this order\. You get 2 pictures/);
  });
});

describe("resolution order", () => {
  it("never reads a picture's own text as a reference", () => {
    const tweet: Picture = { id: "t", image: img(4), caption: "lol @elonmusk @1" };
    const r = resolvePrompt("Keep {{caption}} on @1", [tweet]);
    expect(r.problems).toEqual([]);
    expect(r.prompt).toBe("Keep lol @elonmusk @1 on picture 1");
  });
});
