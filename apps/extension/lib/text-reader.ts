import { ensureOffscreen } from "./enrich";
import type { ReadTextRequest } from "./messages";
import { getStorage } from "./storage";

/** Pictures per batch: small, so a batch ends well inside a worker's lifetime. */
const BATCH = 20;
/** A breath between batches, so a big backfill never hogs the machine. */
const PAUSE_MS = 2_000;

/**
 * Reads the words on kept pictures in the background, batch after batch
 * until none is left (lib/read-text.ts). Chrome hands each batch to the
 * offscreen document; Firefox reads in its background page.
 */
export class TextReader {
  #running: Promise<void> | undefined;
  #again = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** Asks for a pass in `ms`; requests in between fold into one. */
  soon(ms = 3_000): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.run(), ms);
  }

  run(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#loop()
      .catch((error: unknown) => console.warn("GonnaKeepThis: reading the words on pictures stopped", error))
      .finally(() => {
        this.#running = undefined;
        if (this.#again) {
          this.#again = false;
          this.soon(PAUSE_MS);
        }
      });
    return this.#running;
  }

  /**
   * Reads what is waiting now instead of later, and resolves when done or
   * after `maxMs`, whichever comes first. For a step that compares this
   * device's records with the synced ones: a picture kept a moment ago gets its
   * words a few seconds later, which changes its record.
   */
  async finish(maxMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((r) => (timer = setTimeout(r, maxMs)));
    const now = async () => {
      // A pass already running may have listed the pictures before the newest one: then one more.
      for (let i = 0; i < 2; i++) {
        clearTimeout(this.#timer);
        this.#again = false;
        await this.run();
        if (!this.#again) return;
      }
    };
    await Promise.race([now(), late]);
    clearTimeout(timer);
  }

  async #loop(): Promise<void> {
    for (;;) {
      const read = await batch(BATCH);
      if (read < BATCH) return;
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
  }
}

async function batch(limit: number): Promise<number> {
  // Firefox: the background is a page, with workers of its own. (Chrome's
  // worker bundle leaves the reader out entirely.)
  if (import.meta.env.FIREFOX) return readHere(limit);
  if (!(await ensureOffscreen())) return 0;
  const request: ReadTextRequest = { type: "gonnakeepthis/read-text", limit };
  return ((await browser.runtime.sendMessage(request)) as number | undefined) ?? 0;
}

/** One batch in this context (the offscreen document, or Firefox's background page). */
export async function readHere(limit: number): Promise<number> {
  const [{ readMissingText }, { readWords, SEARCH_READER }] = await Promise.all([import("./read-text"), import("./ocr")]);
  return readMissingText(getStorage(), { read: (frames) => readWords(frames), reader: SEARCH_READER }, limit);
}
