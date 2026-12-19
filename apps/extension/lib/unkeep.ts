import type { StorageProvider } from "@gonnakeepthis/core";
import type { RemovedPictures } from "@gonnakeepthis/library";
import { z } from "zod";
import { type Bin, libraryTrash, removeToTrash, restoreFromTrash } from "./trash";
import { UNKEEP_MESSAGE, UNKEEP_UNDO_MESSAGE, type UnkeepResponse } from "./unkeep-messages";

/**
 * Taking a kept picture back out of the library from the page: the x on a
 * Kept sticker. Like a delete on the library page it happens at once and
 * offers Undo. The picture goes to Recently removed (lib/trash.ts), so Undo
 * works after the worker slept too, and for 30 days from the library.
 *
 * Only the user's own library: a picture that came from a shelf is
 * removed for everyone, which is a library-page decision.
 */

export { UNKEEP_MESSAGE, UNKEEP_UNDO_MESSAGE, type UnkeepResponse } from "./unkeep-messages";

export const UnkeepRequestSchema = z.object({
  type: z.enum([UNKEEP_MESSAGE, UNKEEP_UNDO_MESSAGE]),
  id: z.string().min(1).max(128),
});
export type UnkeepRequest = z.infer<typeof UnkeepRequestSchema>;

export class Unkeeper {
  constructor(
    private readonly library: () => StorageProvider,
    /** Where removals are noted, so imports leave them out (lib/removed-pictures.ts). */
    private readonly removed?: () => RemovedPictures,
    private readonly trash: () => Bin = libraryTrash,
  ) {}

  async unkeep(id: string): Promise<UnkeepResponse> {
    const storage = this.library();
    if (!(await storage.getCapture(id))) return { ok: false, error: "It is not in your library any more." };
    await removeToTrash(storage, id, this.trash(), new Date(), this.removed?.());
    return { ok: true };
  }

  async undo(id: string): Promise<UnkeepResponse> {
    const back = await restoreFromTrash(this.library(), [id], this.trash(), new Date(), this.removed?.());
    if (!back) return { ok: false, error: "Too late to undo. Keep it again from the page." };
    return { ok: true };
  }
}
