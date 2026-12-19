import { DHASH_HEIGHT, DHASH_WIDTH, dHashFromGray, rgbaToGray } from "@gonnakeepthis/core";

/** dHash of a still picture (createImageBitmap takes the first frame of an animation). */
export async function perceptualHashOf(source: Blob): Promise<string | undefined> {
  const bitmap = await createImageBitmap(source);
  try {
    // Two steps: a direct 9x8 draw samples too few pixels and aliases.
    const mid = new OffscreenCanvas(64, 64);
    const midCtx = mid.getContext("2d");
    const small = new OffscreenCanvas(DHASH_WIDTH, DHASH_HEIGHT);
    const ctx = small.getContext("2d", { willReadFrequently: true });
    if (!midCtx || !ctx) return undefined;
    midCtx.imageSmoothingQuality = "high";
    midCtx.drawImage(bitmap, 0, 0, 64, 64);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(mid, 0, 0, DHASH_WIDTH, DHASH_HEIGHT);
    return dHashFromGray(rgbaToGray(ctx.getImageData(0, 0, DHASH_WIDTH, DHASH_HEIGHT).data));
  } finally {
    bitmap.close();
  }
}
