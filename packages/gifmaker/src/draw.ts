import type { MadeCaption, MadeSticker } from "@gonnakeepthis/core";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Impact where the system has it (Mac, Windows); Anton is bundled by the pages as the fallback. */
export const MEME_FONT = 'Impact, "Anton", "Arial Black", sans-serif';
export const LABEL_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Splits text into lines that fit `maxWidth`, keeping the user's own line breaks. */
export function wrapLines(ctx: Ctx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export interface CaptionBox {
  caption: MadeCaption;
  /** In output pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Draws captions the same way for the live preview and the export, so what
 * the editor shows is what the GIF gets. Returns where each landed, for
 * hit-testing in the editor.
 */
export function drawCaptions(ctx: Ctx, captions: readonly MadeCaption[], width: number, height: number): CaptionBox[] {
  const boxes: CaptionBox[] = [];
  const margin = Math.round(height * 0.04);
  for (const caption of captions) {
    const text = caption.style === "meme" ? caption.text.toLocaleUpperCase() : caption.text;
    if (!text.trim()) continue;
    const size = Math.max(8, Math.round(caption.size * height));
    ctx.save();
    ctx.font = caption.style === "meme" ? `${size}px ${MEME_FONT}` : `800 ${size}px ${LABEL_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const pad = caption.style === "label" ? size * 0.35 : 0;
    const lines = wrapLines(ctx, text, width * 0.92 - pad * 2);
    const lineHeight = size * (caption.style === "meme" ? 1.05 : 1.2);
    const blockH = lines.length * lineHeight + pad * 2;
    // Accents and commas (Î, Ă, Ș, Ț) reach past the line box: measure the
    // real letters, outline included, so they stay inside the frame and the box.
    const halo = caption.style === "meme" ? Math.max(2, size * 0.14) / 2 : 0;
    let over = 0;
    let under = 0;
    lines.forEach((line, i) => {
      const m = ctx.measureText(line);
      const mid = pad + lineHeight * (i + 0.5);
      over = Math.max(over, (m.actualBoundingBoxAscent ?? 0) + halo - mid);
      under = Math.max(under, mid + (m.actualBoundingBoxDescent ?? 0) + halo - blockH);
    });
    const placed =
      caption.y !== undefined
        ? caption.y * height - blockH / 2
        : caption.position === "top"
          ? margin
          : caption.position === "middle"
            ? (height - blockH) / 2
            : height - margin - blockH;
    const top = Math.min(height - blockH - under, Math.max(over, placed));
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const boxW = Math.min(width, widest + pad * 2 + halo * 2);
    // Centred, or where it was found on the picture, kept inside the frame.
    const cx = caption.x === undefined ? width / 2 : Math.min(width - boxW / 2, Math.max(boxW / 2, caption.x * width));
    if (caption.style === "label") {
      ctx.fillStyle = "#ffffff";
      roundRect(ctx, cx - boxW / 2, top, boxW, blockH, size * 0.25);
      ctx.fill();
    }
    lines.forEach((line, i) => {
      const y = top + pad + lineHeight * (i + 0.5);
      if (caption.style === "meme") {
        ctx.lineJoin = "round";
        ctx.miterLimit = 2;
        ctx.lineWidth = Math.max(2, size * 0.14);
        ctx.strokeStyle = outlineFor(caption.color);
        ctx.strokeText(line, cx, y);
        ctx.fillStyle = caption.color ?? "#ffffff";
        ctx.fillText(line, cx, y);
      } else if (caption.style === "label") {
        ctx.fillStyle = caption.color ?? "#111111";
        ctx.fillText(line, cx, y);
      } else {
        ctx.shadowColor = "rgba(0,0,0,0.85)";
        ctx.shadowBlur = Math.max(2, size * 0.18);
        ctx.shadowOffsetY = Math.max(1, size * 0.05);
        ctx.fillStyle = caption.color ?? "#ffffff";
        ctx.fillText(line, cx, y);
      }
    });
    ctx.restore();
    boxes.push({ caption, x: cx - boxW / 2, y: top - over, width: boxW, height: blockH + over + under });
  }
  return boxes;
}

/** Black around light letters, white around dark ones. */
export function outlineFor(color: string | undefined): string {
  if (!color) return "#000000";
  const n = Number.parseInt(color.slice(1), 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.5 ? "#000000" : "#ffffff";
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';

export interface StickerBox {
  sticker: MadeSticker;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Draws emoji stickers, centred on their spot. Returns where each landed. */
export function drawStickers(ctx: Ctx, stickers: readonly MadeSticker[], width: number, height: number): StickerBox[] {
  const boxes: StickerBox[] = [];
  for (const sticker of stickers) {
    const size = Math.max(8, Math.round(sticker.size * height));
    ctx.save();
    ctx.font = `${size}px ${EMOJI_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const cx = sticker.x * width;
    const cy = sticker.y * height;
    ctx.fillText(sticker.emoji, cx, cy);
    const w = Math.max(size, ctx.measureText(sticker.emoji).width);
    ctx.restore();
    boxes.push({ sticker, x: cx - w / 2, y: cy - size / 2, width: w, height: size });
  }
  return boxes;
}
