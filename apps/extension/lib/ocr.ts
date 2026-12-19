import { type Ink, inkForReading } from "@gonnakeepthis/gifmaker";
import type { Worker } from "tesseract.js";
import { type Frame, plateFor, READING_INKS, tidyLines } from "./reading";

/** A line of text found on a picture. `box`: shares of the picture. */
export interface FoundText {
  text: string;
  box: { x: number; y: number; w: number; h: number };
  ink: Ink;
  /** How sure the reader was, 0..100. */
  confidence: number;
}

let reader: Promise<Worker> | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
/** The reader holds tens of MB; let it go when nothing has been read for a while. */
const IDLE_MS = 60_000;

/** Files copied into the build by wxt.config.ts (not in public/, so typed by hand). */
const asset = (path: string) => (browser.runtime.getURL as (p: string) => string)(path);

/**
 * The text reader, started on first use. Everything it needs ships with the
 * extension (ocr/ in the build): nothing is downloaded, nothing leaves the browser.
 */
function getReader(): Promise<Worker> {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const done = reader;
    reader = undefined;
    void done?.then((w) => w.terminate()).catch(() => undefined);
  }, IDLE_MS);
  reader ??= import("tesseract.js").then(({ createWorker }) =>
    createWorker("eng", 1, {
      workerPath: asset("/ocr/worker.min.js"),
      corePath: asset("/ocr/tesseract-core-simd-lstm.wasm.js"),
      langPath: asset("/ocr").replace(/\/$/, ""),
      gzip: true,
      workerBlobURL: false,
      cacheMethod: "none",
    }),
  );
  reader.catch(() => (reader = undefined));
  return reader;
}

/** Small pictures read better a little bigger. */
const upscaleFor = (height: number) => (height < 360 ? 2 : 1);

/**
 * Finds lines of meme lettering (light or dark) on a frame. Each ink is read
 * on its own, as black on white, which is what makes it reliable.
 */
export async function findText(frame: ImageData, signal?: AbortSignal): Promise<FoundText[]> {
  const worker = await getReader();
  const { width, height } = frame;
  const k = upscaleFor(height);
  const found: FoundText[] = [];
  for (const ink of ["light", "dark"] as const) {
    if (signal?.aborted) break;
    const flat = new OffscreenCanvas(width, height);
    flat.getContext("2d")!.putImageData(new ImageData(inkForReading(frame.data, ink) as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    const big = new OffscreenCanvas(width * k, height * k);
    const g = big.getContext("2d")!;
    g.imageSmoothingEnabled = k > 1;
    g.drawImage(flat, 0, 0, width * k, height * k);
    // tesseract takes a canvas-like image; an ImageBitmap-backed blob is the safest across browsers.
    const blob = await big.convertToBlob({ type: "image/png" });
    const { data } = await worker.recognize(blob);
    for (const line of data.lines) {
      const text = line.text.replace(/\s+/g, " ").trim();
      const { x0, y0, x1, y1 } = line.bbox;
      const box = { x: x0 / k / width, y: y0 / k / height, w: (x1 - x0) / k / width, h: (y1 - y0) / k / height };
      if (line.confidence < 60 || !/[\p{L}\p{N}]{2,}/u.test(text) || box.h * height < 8) continue;
      if (found.some((f) => overlap(f.box, box) > 0.3)) continue;
      found.push({ text, box, ink, confidence: line.confidence });
    }
  }
  return found.sort((a, b) => a.box.y - b.box.y);
}

function overlap(a: FoundText["box"], b: FoundText["box"]): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
}

/**
 * Reads the words on a picture for search: its frames (a still, or a few
 * from a GIF or video) read ink by ink, lettering only (lib/reading.ts).
 * Bump when the reading changes enough that everything should be read again.
 */
export const SEARCH_READER = "letters-1-eng";

export async function readWords(frames: readonly Frame[], signal?: AbortSignal): Promise<string> {
  const worker = await getReader();
  const lines: { text: string; confidence: number }[] = [];
  for (const frame of frames)
    for (const ink of READING_INKS) {
      if (signal?.aborted) return tidyLines(lines);
      const plate = plateFor(frame, ink);
      if (!plate) continue;
      const canvas = new OffscreenCanvas(plate.width, plate.height);
      canvas.getContext("2d")!.putImageData(new ImageData(plate.data as Uint8ClampedArray<ArrayBuffer>, plate.width, plate.height), 0, 0);
      const { data } = await worker.recognize(await canvas.convertToBlob({ type: "image/png" }));
      for (const line of data.lines) lines.push({ text: line.text, confidence: line.confidence });
    }
  return tidyLines(lines);
}
