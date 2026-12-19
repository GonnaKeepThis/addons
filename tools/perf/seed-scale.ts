/**
 * Fills an extension page's library with a large made-up library: drawn
 * stills (JPEG and PNG, many shapes), drawn GIFs and drawn videos, each file
 * different (its own SHA-256), each with a stored thumbnail like a real keep
 * makes, and records from scale-records.ts. Nothing third-party: every
 * picture is coloured shapes and a number.
 *
 *   await seedScaleLibrary(page, 5000)   // page: any chrome-extension:// page
 */
import type { Page } from "playwright";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { CAPTURE_SCHEMA_VERSION } from "../../packages/core/src/capture";
import { scaleKind, scaleRecord } from "./scale-records";

const require = createRequire(join(resolve(import.meta.dirname, "../../packages/gifmaker"), "package.json"));
// gifenc comes with the GIF maker; its types live there (packages/gifmaker/src/gifenc.d.ts).
const { GIFEncoder } = require("gifenc") as {
  GIFEncoder(): { writeFrame(index: Uint8Array, w: number, h: number, o: { palette: number[][]; delay: number; repeat?: number }): void; finish(): void; bytes(): Uint8Array };
};

/** A few GIFs to vary from: a square crossing a coloured ground, 10 frames. */
function baseGifs(count: number): string[] {
  const sizes = [
    [320, 240],
    [240, 240],
    [400, 225],
    [220, 300],
  ] as const;
  return Array.from({ length: count }, (_, g) => {
    const [w, h] = sizes[g % sizes.length]!;
    const palette = [
      [(g * 53) % 256, (g * 97) % 256, (g * 151) % 256],
      [255, 255, 255],
      [20, 20, 20],
      [255, 92, 158],
    ];
    const enc = GIFEncoder();
    for (let f = 0; f < 10; f++) {
      const index = new Uint8Array(w * h);
      const x0 = Math.floor(((w - 60) * f) / 9);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const inSquare = x >= x0 && x < x0 + 60 && y >= h / 2 - 30 && y < h / 2 + 30;
          index[y * w + x] = inSquare ? 3 : (x + y + g) % 37 === 0 ? 2 : (x >> 4) % 2 === (y >> 4) % 2 ? 0 : 1;
        }
      enc.writeFrame(index, w, h, { palette, delay: 80, ...(f === 0 ? { repeat: 0 } : {}) });
    }
    enc.finish();
    return Buffer.from(enc.bytes()).toString("base64");
  });
}

export interface SeedResult {
  n: number;
  ms: number;
  bytes: number;
  kinds: Record<string, number>;
}

/** `blobThumbs`: thumbnails as Blobs, as builds before December 2026 stored them (to measure those). */
export async function seedScaleLibrary(page: Page, n: number, now = Date.now(), blobThumbs = false): Promise<SeedResult> {
  const start = Date.now();
  const gifs = baseGifs(16);
  const records = Array.from({ length: n }, (_, i) => ({ i, kind: scaleKind(i) }));
  // The records are made in Node and sent with their file's hash filled in by the page.
  const template = (i: number) => scaleRecord(i, n, now, CAPTURE_SCHEMA_VERSION, { contentHash: "", mimeType: "", byteSize: 0, width: 1, height: 1 });
  let bytes = 0;
  const kinds: Record<string, number> = {};
  const BATCH = 250;
  // Video bases are recorded once per page, then reused.
  await page.evaluate(recordVideos, 4);
  for (let at = 0; at < n; at += BATCH) {
    const slice = records.slice(at, at + BATCH).map((r) => ({ ...r, record: template(r.i) }));
    const done = await page.evaluate(writeBatch, { slice, gifs, blobThumbs });
    bytes += done;
    for (const r of slice) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  }
  return { n, ms: Date.now() - start, bytes, kinds };
}

/** Runs in the page: a few short drawn WebM videos, kept on globalThis for writeBatch. */
async function recordVideos(count: number) {
  const g = globalThis as unknown as { __scaleVideos?: Array<{ bytes: Uint8Array; w: number; h: number }> };
  if (g.__scaleVideos) return;
  g.__scaleVideos = await Promise.all(
    Array.from({ length: count }, async (_, v) => {
      const [w, h] = v % 2 ? [320, 180] : [240, 240];
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      const stream = canvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      let f = 0;
      const timer = setInterval(() => {
        ctx.fillStyle = `hsl(${v * 90} 60% 45%)`;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#fff";
        ctx.fillRect((f * 7) % w, h / 3, 40, 40);
        f++;
      }, 66);
      recorder.start();
      await new Promise((ok) => setTimeout(ok, 900));
      recorder.stop();
      await new Promise((ok) => (recorder.onstop = ok));
      clearInterval(timer);
      return { bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()), w, h };
    }),
  );
}

/** Runs in the page: draws, hashes and stores one batch; returns the bytes written. */
async function writeBatch({ slice, gifs, blobThumbs }: { slice: Array<{ i: number; kind: "still" | "gif" | "video"; record: Record<string, any> }>; gifs: string[]; blobThumbs: boolean }) {
  const g = globalThis as unknown as { __scaleVideos: Array<{ bytes: Uint8Array; w: number; h: number }>; __scaleGifs?: Uint8Array[] };
  g.__scaleGifs ??= gifs.map((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const shapes = [
    [800, 600],
    [600, 600],
    [1080, 1350],
    [1280, 720],
    [500, 700],
    [900, 506],
  ] as const;
  const draw = (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number, i: number) => {
    ctx.fillStyle = `hsl(${(i * 47) % 360} 65% 55%)`;
    ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 6; k++) {
      ctx.fillStyle = `hsl(${(i * 13 + k * 60) % 360} 70% ${30 + k * 8}%)`;
      ctx.beginPath();
      ctx.arc(((i * 31 + k * 97) % 100) * (w / 100), ((i * 17 + k * 53) % 100) * (h / 100), (w / 10) * (1 + (k % 3)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${Math.round(h / 5)}px sans-serif`;
    ctx.fillText(String(i), w / 10, h / 2);
  };
  /** A GIF or WebM made unique without breaking it: a comment block, or an EBML Void element. */
  const unique = (base: Uint8Array, i: number, kind: "gif" | "video") => {
    const tag = new TextEncoder().encode(`scale-${i}`);
    if (kind === "gif") {
      // Before the trailer (0x3b): 0x21 0xfe <len> <bytes> 0x00.
      const head = base.subarray(0, base.length - 1);
      return new Uint8Array([...head, 0x21, 0xfe, tag.length, ...tag, 0x00, 0x3b]);
    }
    return new Uint8Array([...base, 0xec, 0x80 | tag.length, ...tag]);
  };
  const thumbOf = async (w: number, h: number, i: number) => {
    const scale = 384 / Math.max(w, h);
    const c = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
    draw(c.getContext("2d")!, c.width, c.height, i);
    return c.convertToBlob({ type: "image/webp", quality: 0.78 });
  };
  const made = await Promise.all(
    slice.map(async ({ i, kind, record }) => {
      let file: Blob;
      let w: number;
      let h: number;
      if (kind === "still") {
        [w, h] = shapes[i % shapes.length]!;
        const c = new OffscreenCanvas(w, h);
        draw(c.getContext("2d")!, w, h, i);
        file = await c.convertToBlob(i % 3 ? { type: "image/jpeg", quality: 0.82 } : { type: "image/png" });
      } else if (kind === "gif") {
        const base = g.__scaleGifs![i % g.__scaleGifs!.length]!;
        w = base[6]! | (base[7]! << 8);
        h = base[8]! | (base[9]! << 8);
        file = new Blob([unique(base, i, "gif")], { type: "image/gif" });
      } else {
        const v = g.__scaleVideos[i % g.__scaleVideos.length]!;
        [w, h] = [v.w, v.h];
        file = new Blob([unique(v.bytes, i, "video")], { type: "video/webm" });
      }
      const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
      const thumb = await thumbOf(w, h, i);
      record.contentHash = contentHash;
      record.media = { ...record.media, mimeType: file.type, byteSize: file.size, width: w, height: h };
      return { record, file, thumb, thumbBytes: await thumb.arrayBuffer() };
    }),
  );
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  await new Promise<void>((ok, fail) => {
    const tx = db.transaction(["captures", "files", "thumbs"], "readwrite");
    for (const m of made) {
      tx.objectStore("captures").put(m.record);
      tx.objectStore("files").put({ contentHash: m.record.contentHash, file: m.file });
      // As putThumbnail stores them: bytes in the row.
      tx.objectStore("thumbs").put(blobThumbs ? { contentHash: m.record.contentHash, thumb: m.thumb } : { contentHash: m.record.contentHash, bytes: m.thumbBytes, type: m.thumb.type });
    }
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
  db.close();
  return made.reduce((sum, m) => sum + m.file.size + m.thumb.size, 0);
}

/**
 * A folder of drawn pictures on disk, as someone's hoard would be: mostly
 * photos-sized JPEGs and PNGs, some GIFs, in a few subfolders. Returns the
 * file paths. `page`: any extension page (it draws).
 */
export async function drawPile(page: Page, dir: string, n: number): Promise<string[]> {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const gifs = baseGifs(8);
  const folders = ["reactions/yes", "reactions/no", "work stuff", "saved from telegram", ""];
  const paths: string[] = [];
  for (let at = 0; at < n; at += 100) {
    const drawn = await page.evaluate(drawFiles, { from: at, count: Math.min(100, n - at) });
    for (const d of drawn) {
      const folder = join(dir, folders[d.i % folders.length]!);
      mkdirSync(folder, { recursive: true });
      const path = join(folder, d.i % 4 ? `IMG_${String(d.i).padStart(5, "0")}.${d.ext}` : `when the ${d.i} hits.${d.ext}`);
      let bytes = Buffer.from(d.base64, "base64");
      if (d.ext === "gif") {
        // A drawn GIF made unique with a comment block, as in the seeded library.
        const base = Buffer.from(gifs[d.i % gifs.length]!, "base64");
        const tag = Buffer.from(`pile-${d.i}`);
        bytes = Buffer.concat([base.subarray(0, base.length - 1), Buffer.from([0x21, 0xfe, tag.length]), tag, Buffer.from([0x00, 0x3b])]);
      }
      writeFileSync(path, bytes);
      paths.push(path);
    }
  }
  return paths;
}

/** Runs in the page: `count` drawn stills from number `from`, as base64; every fifth is a GIF (drawn in Node). */
async function drawFiles({ from, count }: { from: number; count: number }) {
  const out: Array<{ i: number; ext: string; base64: string }> = [];
  for (let i = from; i < from + count; i++) {
    if (i % 5 === 4) {
      out.push({ i, ext: "gif", base64: "" });
      continue;
    }
    const [w, h] = i % 3 ? [1080, 1080 + (i % 4) * 120] : [1280, 720];
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = `hsl(${(i * 47) % 360} 65% 55%)`;
    ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 12; k++) {
      ctx.fillStyle = `hsl(${(i * 13 + k * 30) % 360} 70% ${25 + k * 5}%)`;
      ctx.fillRect(((i * 31 + k * 97) % 100) * (w / 100), ((i * 17 + k * 53) % 100) * (h / 100), w / 4, h / 5);
    }
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${Math.round(h / 8)}px sans-serif`;
    ctx.fillText(`WHEN THE ${i} HITS`, w / 12, h / 2);
    const blob = await c.convertToBlob(i % 3 ? { type: "image/jpeg", quality: 0.85 } : { type: "image/png" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    out.push({ i, ext: i % 3 ? "jpg" : "png", base64: btoa(s) });
  }
  return out;
}
