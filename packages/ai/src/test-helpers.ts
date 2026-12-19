import { buildCapture, type Capture, type StorageProvider } from "@gonnakeepthis/core";
import type { ModelOutput } from "./prompt";

export const PNG_1PX = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

export async function savedCapture(storage: StorageProvider, seed = "a"): Promise<Capture> {
  const bytes = new Uint8Array([...PNG_1PX, ...new TextEncoder().encode(seed)]);
  const file = new Blob([bytes], { type: "image/png" });
  const capture = await buildCapture(
    {
      file,
      source: {
        site: "reddit",
        permalink: "https://www.reddit.com/r/test/comments/abc/x/",
        originalMediaUrl: `https://i.redd.it/${seed}.png`,
        community: "test",
        nsfw: false,
      },
      context: { postTitle: "My code compiled first try", parentText: "No way", replies: ["sure buddy"], score: 42 },
    },
    { now: () => new Date("2026-11-27T10:00:00.000Z") },
  );
  await storage.putFile(capture.contentHash, file);
  await storage.putCapture(capture);
  return capture;
}

export const OUTPUT: ModelOutput = {
  intents: ["Sarcasm", "unimpressed", "not-in-vocab"],
  tags: ["#Man", "smiling", "sarcasm", "office"],
  description: "A man smiling stiffly at the camera.",
  image_text: "",
  meme_name: "Hide the Pain Harold",
  meme_confidence: 92,
};
