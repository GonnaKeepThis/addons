/**
 * The hidden offscreen document (Chrome only): a page the service worker
 * opens for what it cannot do itself. It decodes videos, reads the words on
 * pictures in a Web Worker, and runs the browser's own model where the
 * service worker does not have it.
 */

export interface ChromeOffscreen {
  hasDocument?: () => Promise<boolean>;
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
}

const OFFSCREEN_URL = "/offscreen.html";

let opening: Promise<void> | undefined;

/** Opens the offscreen document once. False where there is none (Firefox runs its background as a page). */
export async function ensureOffscreen(): Promise<boolean> {
  const offscreen = (globalThis as { chrome?: { offscreen?: ChromeOffscreen } }).chrome?.offscreen;
  if (!offscreen) return false;
  opening ??= (async () => {
    if (await offscreen.hasDocument?.()) return;
    await offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["BLOBS", "WORKERS"],
      justification: "Decode kept videos into still frames, read the words on kept pictures, and tag them with the browser's own model, all on this device.",
    });
  })().finally(() => (opening = undefined));
  await opening;
  return true;
}
