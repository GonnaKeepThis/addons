import { describe, expect, it } from "vitest";
import { ASK, CHANGE_CAPTION, COMBINE, fillTemplate, findAction, missingFor, templateBlanks } from "./actions";
import { falEngine, geminiEngine, openRouterEngine } from "./engines";
import { EditError, errorForStatus, explainGoogleError } from "./types";

const PNG = { bytes: new Uint8Array([137, 80, 78, 71]), mimeType: "image/png" };
const OUT_B64 = btoa("out");

function fakeFetch(routes: Array<(url: string, init?: RequestInit) => Response | undefined>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, ...(init ? { init } : {}) });
    for (const r of routes) {
      const res = r(url, init);
      if (res) return res;
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("actions", () => {
  it("phrases a caption change per model family", () => {
    const kontext = CHANGE_CAPTION.prompt({ text: "ship it", oldText: "deploy friday" }, "kontext", 1);
    expect(kontext).toMatch(/^Replace the text "deploy friday" with "ship it"/);
    const gemini = CHANGE_CAPTION.prompt({ text: 'say "hi"' }, "gemini", 1);
    expect(gemini).toContain(`reads exactly "say 'hi'"`);
    expect(gemini).toContain("Keep everything else");
  });

  it("names the pictures when combining", () => {
    expect(COMBINE.prompt({ prompt: "Swap faces." }, "gemini", 3)).toContain("You get 3 pictures (first, second, third");
  });

  it("checks inputs and fields before running", () => {
    expect(missingFor(ASK, {}, 0)).toBe("Pick a picture first.");
    expect(missingFor(ASK, { prompt: "x" }, 5, 3)).toBe("This takes up to 3 pictures.");
    expect(missingFor(CHANGE_CAPTION, { text: " " }, 1)).toBe('Fill in "New caption".');
    expect(missingFor(CHANGE_CAPTION, { text: "ok" }, 1)).toBeUndefined();
  });

  it("runs saved actions from templates", () => {
    expect(templateBlanks("Make {{who}} a {{ style }} of {{who}}")).toEqual(["who", "style"]);
    expect(fillTemplate("Make {{who}} {{style}}", { who: " Bob ", style: "pixel art" })).toBe("Make Bob pixel art");
    const a = findAction("custom:v", [{ id: "v", label: "VHS", mode: "each", template: "Make it {{era}} VHS", inputs: { min: 1, max: 1 } }]);
    expect(a?.fields.map((f) => f.key)).toEqual(["era"]);
    expect(a?.prompt({ era: "80s" }, "generic", 1)).toBe("Make it 80s VHS");
  });
});

describe("Gemini engine", () => {
  it("sends pictures then the prompt and reads the picture back", async () => {
    const { f, calls } = fakeFetch([
      (url) =>
        url.includes(":generateContent")
          ? json({ candidates: [{ content: { parts: [{ text: "Here you go" }, { inlineData: { mimeType: "image/png", data: OUT_B64 } }] } }] })
          : undefined,
    ]);
    const out = await geminiEngine.edit({ prompt: "p", images: [PNG], aspectRatio: "16:9" }, { apiKey: "k", model: "gemini-x-image", fetch: f });
    expect(new TextDecoder().decode(out.images[0]!.bytes)).toBe("out");
    expect(out.text).toBe("Here you go");
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(body.contents[0].parts.at(-1)).toEqual({ text: "p" });
    expect(body.contents[0].parts[0].inline_data.mime_type).toBe("image/png");
    expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: "16:9" });
    expect((calls[0]!.init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
  });

  it("turns a picture-less safety stop into a refusal", async () => {
    const { f } = fakeFetch([() => json({ candidates: [{ finishReason: "IMAGE_SAFETY", content: { parts: [] } }] })]);
    await expect(geminiEngine.edit({ prompt: "p", images: [PNG] }, { apiKey: "k", model: "m", fetch: f })).rejects.toMatchObject({ kind: "refused" });
  });

  it("explains a rejected key", async () => {
    const { f } = fakeFetch([() => new Response("API key not valid", { status: 403 })]);
    const err = await geminiEngine.edit({ prompt: "p", images: [PNG] }, { apiKey: "bad", model: "m", fetch: f }).catch((e) => e);
    expect(err).toBeInstanceOf(EditError);
    expect(err.kind).toBe("key");
  });
});

describe("OpenRouter engine", () => {
  it("asks for image output and reads data URLs and the charged cost", async () => {
    const { f, calls } = fakeFetch([
      () => json({ choices: [{ message: { content: "", images: [{ image_url: { url: `data:image/png;base64,${OUT_B64}` } }] } }], usage: { cost: 0.039 } }),
    ]);
    const out = await openRouterEngine.edit({ prompt: "p", images: [PNG, PNG] }, { apiKey: "sk-or-x", model: "google/x-image", fetch: f });
    expect(out.costUsd).toBe(0.039);
    expect(out.images).toHaveLength(1);
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(body.modalities).toEqual(["image", "text"]);
    expect(body.messages[0].content).toHaveLength(3);
  });
});

describe("fal engine", () => {
  it("queues, waits and downloads the result", async () => {
    let polls = 0;
    const { f, calls } = fakeFetch([
      (url, init) =>
        init?.method === "POST"
          ? json({ request_id: "r1", status_url: "https://queue.fal.run/fal-ai/x/requests/r1/status", response_url: "https://queue.fal.run/fal-ai/x/requests/r1" })
          : undefined,
      (url) => (url.endsWith("/status") ? json(++polls < 2 ? { status: "IN_QUEUE", queue_position: 3 } : { status: "COMPLETED" }) : undefined),
      (url) => (url.endsWith("/requests/r1") ? json({ images: [{ url: "https://v3.fal.media/out.png" }] }) : undefined),
      (url) => (url === "https://v3.fal.media/out.png" ? new Response("out", { headers: { "content-type": "image/png" } }) : undefined),
    ]);
    const progress: string[] = [];
    const out = await falEngine(() => "image_urls", 0).edit(
      { prompt: "p", images: [PNG], params: { seed: 7 } },
      { apiKey: "fk", model: "fal-ai/x/edit", fetch: f, onProgress: (s) => progress.push(s) },
    );
    expect(new TextDecoder().decode(out.images[0]!.bytes)).toBe("out");
    expect(progress).toEqual(["queued"]);
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(calls[0]!.url).toBe("https://queue.fal.run/fal-ai/x/edit");
    expect(body.image_urls[0]).toMatch(/^data:image\/png;base64,/);
    expect(body.seed).toBe(7);
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Key fk");
  });
});

import { estimateEditUsd, falSchemaToParams, findModel, formatUsd, pickModel } from "./models";

describe("models", () => {
  it("picks the model per action from the keys the user has", () => {
    expect(pickModel("change-caption", ["gemini", "fal"])?.model).toBe("gemini-nano-banana-2.1");
    expect(pickModel("change-caption", ["gemini", "fal"], "fal")?.model).toBe("fal-ai/qwen-image-edit-2511");
    expect(pickModel("cut-out", ["gemini"])).toBeUndefined();
  });

  it("estimates cost before sending", () => {
    const nb = findModel("gemini", "gemini-nano-banana-2.1")!;
    expect(estimateEditUsd(nb, 3)).toBeCloseTo(0.04);
    expect(formatUsd(0.04)).toBe("4¢");
    expect(formatUsd(0.004)).toBe("under 1¢");
  });

  it("reads fal's OpenAPI input schema into options", () => {
    const doc = {
      paths: { "/fal-ai/x/edit": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/In" } } } } } } },
      components: {
        schemas: {
          In: {
            properties: {
              prompt: { type: "string" },
              image_urls: { type: "array" },
              seed: { anyOf: [{ type: "integer" }, { type: "null" }], title: "Seed" },
              guidance_scale: { type: "number", default: 4, minimum: 1, maximum: 20 },
              output_format: { enum: ["png", "jpeg"], default: "png" },
            },
          },
        },
      },
    };
    const { params, imageField } = falSchemaToParams(doc, "fal-ai/x/edit");
    expect(imageField).toBe("image_urls");
    expect(params.map((p) => p.key)).toEqual(["seed", "guidance_scale", "output_format"]);
    expect(params[1]).toMatchObject({ type: "number", default: 4, min: 1, max: 20 });
    expect(params[2]).toMatchObject({ type: "enum", choices: ["png", "jpeg"] });
  });
});

import { actionAvailability } from "./models";

describe("tool availability", () => {
  it("turns a tool on only when a configured provider can back it", () => {
    expect(actionAvailability("cut-out", ["gemini"])).toEqual({ ok: false, hint: "Needs a fal key in the Control Center, AI." });
    expect(actionAvailability("cut-out", ["fal"])).toMatchObject({ ok: true, model: { model: "bria/rmbg-3" } });
    expect(actionAvailability("custom:x", ["openrouter"])).toMatchObject({ ok: true });
    expect(actionAvailability("upscale", ["gemini", "fal"])).toEqual({ ok: false, hint: "No model for this yet." });
  });
});

describe("explainGoogleError", () => {
  const body = (message: string, reason?: string, status = "PERMISSION_DENIED") =>
    JSON.stringify({ error: { code: 403, message, status, details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] : [] } });
  it("says when Google suspended the key's project", () => {
    expect(explainGoogleError(403, body("Permission denied: Consumer 'projects/123' has been suspended.", "CONSUMER_SUSPENDED"))).toMatch(/suspended the Google Cloud project.*projects\/123/);
  });
  it("tells a bad key from a blocked one", () => {
    expect(explainGoogleError(400, body("API key not valid. Please pass a valid API key.", "API_KEY_INVALID", "INVALID_ARGUMENT"))).toMatch(/Copy it again/);
    expect(explainGoogleError(403, body("Requests to this API are blocked.", "API_KEY_SERVICE_BLOCKED"))).toMatch(/restricted/);
  });
  it("passes on anything else Google says, and nothing for non-Google bodies", () => {
    expect(explainGoogleError(500, body("Something odd", undefined, "INTERNAL"))).toBe("Google said: Something odd");
    expect(explainGoogleError(500, "<html>")).toBeUndefined();
  });
  it("is what a Gemini engine error says", () => {
    const e = errorForStatus(403, body("Consumer 'projects/9' has been suspended.", "CONSUMER_SUSPENDED"), "Gemini");
    expect(e.kind).toBe("key");
    expect(e.message).toMatch(/suspended/);
  });
});

describe("sharperModel", () => {
  it("steps up to Nano Banana Pro when a Gemini key is there, and not past it", async () => {
    const { sharperModel, findModel } = await import("./models");
    const fast = findModel("gemini", "gemini-nano-banana-2.1")!;
    expect(sharperModel(fast, ["gemini"])?.model).toBe("gemini-3-pro-image");
    expect(sharperModel(findModel("gemini", "gemini-3-pro-image")!, ["gemini"])).toBeUndefined();
    expect(sharperModel(findModel("fal", "fal-ai/flux-pro/kontext")!, ["fal"])).toBeUndefined();
    expect(sharperModel(findModel("fal", "fal-ai/flux-pro/kontext")!, ["fal", "gemini"])?.provider).toBe("gemini");
  });
});
