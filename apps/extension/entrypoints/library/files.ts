import type { Capture } from "@gonnakeepthis/core";
import { downloadName } from "@gonnakeepthis/library";

export { downloadName };

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Stills only: the clipboard holds a PNG, so an animation would lose its motion. */
export const canCopy = (capture: Capture) => capture.media.mimeType.startsWith("image/") && !capture.media.animated;

/**
 * Copies an image to the clipboard. Browsers only accept PNG there, so other
 * formats are re-encoded, and an animated GIF becomes its first frame.
 */
export async function copyImage(blob: Blob): Promise<void> {
  const png = blob.type === "image/png" ? blob : await toPng(blob);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}
