import { type Capture, type CaptureContext, type CaptureSource, type Edited, type MadeRecipe, saveDraft, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { addTags, withNotForAi } from "@gonnakeepthis/library";

export interface KeepMade {
  gif: Blob;
  recipe: MadeRecipe;
  source: CaptureSource;
  context: CaptureContext;
  /** The library item it was cut from, when there is one: its tags carry over. */
  from?: Capture;
}

/** What a made picture takes from the keep it was made from: its tags, and the person's "not for AI". */
async function carryOver(storage: StorageProvider, id: string, from: Capture | undefined, now: Date): Promise<void> {
  const tags = from?.user.tags ?? [];
  const marked = from?.user.notForAi === true;
  if (!tags.length && !marked) return;
  await updateCapture(storage, id, (c) => {
    const tagged = tags.length ? addTags(c, tags, now) : c;
    return marked ? withNotForAi(tagged, true, now) : tagged;
  });
}

/**
 * Keeps a made GIF as a new item. It carries the place and conversation of
 * the video it came from, the words written on it as searchable text, and
 * the recipe, so "Edit again" can reopen the video as it was left.
 */
export async function keepMade(storage: StorageProvider, made: KeepMade, now = new Date()): Promise<{ id: string; status: "saved" | "duplicate" }> {
  const words = made.recipe.captions.map((c) => c.text.replace(/\s+/g, " ").trim()).filter(Boolean).join(" / ");
  const mediaText = [words, made.context.mediaText].filter(Boolean).join(" · ") || undefined;
  const context: CaptureContext = { ...made.context, ...(mediaText ? { mediaText } : {}) };
  const result = await saveDraft(
    {
      file: made.gif,
      source: made.source,
      context,
      made: { ...(made.from ? { fromId: made.from.id } : {}), recipe: made.recipe, madeAt: now.toISOString() },
    },
    storage,
    { now: () => now },
  );
  if (result.status === "saved") await carryOver(storage, result.capture.id, made.from, now);
  return { id: result.capture.id, status: result.status };
}

/**
 * Keeps a picture an AI action made (a clean template, a changed caption) as
 * its own item, with what it came from and how, so it can be found, reused
 * and traced back. Tags carry over like they do for made GIFs.
 */
export async function keepEdited(
  storage: StorageProvider,
  kept: { file: Blob; source: CaptureSource; context: CaptureContext; from?: Capture; edited: Omit<Edited, "editedAt"> },
  now = new Date(),
): Promise<{ id: string; status: "saved" | "duplicate"; capture: Capture }> {
  const result = await saveDraft({ file: kept.file, source: kept.source, context: kept.context, edited: { ...kept.edited, editedAt: now.toISOString() } }, storage, { now: () => now });
  if (result.status === "saved") await carryOver(storage, result.capture.id, kept.from, now);
  const capture = (await storage.getCapture(result.capture.id)) ?? result.capture;
  return { id: capture.id, status: result.status, capture };
}
