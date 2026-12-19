import type { MadeArea } from "@gonnakeepthis/core";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Parts hidden at a source time. */
export function areasAt(areas: readonly MadeArea[] | undefined, ms: number): MadeArea[] {
  return (areas ?? []).filter((a) => (a.startMs === undefined || ms >= a.startMs) && (a.endMs === undefined || ms < a.endMs));
}

export interface AreaBox {
  area: MadeArea;
  x: number;
  y: number;
  width: number;
  height: number;
}

let scratch: OffscreenCanvas | undefined;
const scratchOf = (w: number, h: number) => {
  if (!scratch) scratch = new OffscreenCanvas(w, h);
  if (scratch.width < w) scratch.width = w;
  if (scratch.height < h) scratch.height = h;
  return scratch.getContext("2d")!;
};

/**
 * Blurs or pixelates parts of what is on the canvas already (the frame),
 * the same way for the preview and the export. Both are a shrink and grow:
 * smooth for blur, square blocks for pixelate, so they work in every browser
 * without canvas filters. Returns where each landed, for the editor.
 */
export function drawAreas(ctx: Ctx, areas: readonly MadeArea[], width: number, height: number): AreaBox[] {
  const boxes: AreaBox[] = [];
  for (const area of areas) {
    const x = Math.max(0, Math.round(area.x * width));
    const y = Math.max(0, Math.round(area.y * height));
    const w = Math.min(width - x, Math.round(area.w * width));
    const h = Math.min(height - y, Math.round(area.h * height));
    if (w < 2 || h < 2) continue;
    // Blocks about 1/12 of the shorter side, never under 4 px, so the effect scales with the picture.
    const block = Math.max(4, Math.round(Math.min(width, height) / 40));
    const sw = Math.max(1, Math.round(w / block));
    const sh = Math.max(1, Math.round(h / block));
    const g = scratchOf(sw, sh);
    g.imageSmoothingEnabled = true;
    g.clearRect(0, 0, sw, sh);
    g.drawImage(ctx.canvas as CanvasImageSource, x, y, w, h, 0, 0, sw, sh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.imageSmoothingEnabled = area.effect === "blur";
    if (area.effect === "blur") ctx.imageSmoothingQuality = "high";
    ctx.drawImage(scratch!, 0, 0, sw, sh, x, y, w, h);
    ctx.restore();
    boxes.push({ area, x, y, width: w, height: h });
  }
  return boxes;
}
