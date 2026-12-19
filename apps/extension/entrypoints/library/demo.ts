import type { DemoSpec } from "@gonnakeepthis/library";

/** Draws a labelled tile so demo items look distinct in the grid. */
export async function renderDemo(spec: DemoSpec, index: number): Promise<Blob> {
  const w = 320 + (index % 3) * 80;
  const h = 240 + (index % 2) * 120;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = spec.colour;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "rgba(255,255,255,0.15)";
  for (let i = 0; i < 6; i++) ctx.fillRect(((i * 53 + index * 17) % w) - 20, ((i * 71) % h) - 20, 60, 60);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 40px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(spec.label.toUpperCase(), w / 2, h / 2);
  return canvas.convertToBlob({ type: "image/png" });
}
