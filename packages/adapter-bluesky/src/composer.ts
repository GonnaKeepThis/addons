import { cleanText, type Composer, deepActiveElement, type InsertResult, insertFile, isEditable, textBefore } from "@gonnakeepthis/core";

const POST_TEXT = '[data-testid="postText"], div[data-word-wrap]';

/**
 * Bluesky's composer: a rich-text editor (ProseMirror) in a dialog, which
 * shows the post being answered above the box. A pasted picture appears as
 * a preview in the same dialog.
 */
export function findComposer(doc: Document): Composer | undefined {
  const el = deepActiveElement(doc);
  if (!isEditable(el)) return undefined;
  const dialog = el.closest('[role="dialog"]');
  const editor = el.closest(".ProseMirror, [data-testid='composerTextInput']");
  if (!editor && !dialog) return undefined;
  // In the dialog only: the feed behind it is not what the reply answers.
  const replyTo = dialog ? cleanText(dialog.querySelector(POST_TEXT)?.textContent) : textBefore(el, POST_TEXT);
  return { element: el, anchor: dialog?.querySelector(".ProseMirror")?.parentElement ?? el, insertable: true, ...(replyTo ? { replyTo } : {}) };
}

export async function insertIntoComposer(file: Blob, composer?: Composer): Promise<InsertResult> {
  const el = composer?.element;
  if (!(el instanceof HTMLElement) || !el.isConnected) return { status: "unsupported", reason: "the reply box is gone" };
  return insertFile(el, file, { root: el.closest('[role="dialog"]') ?? el.parentElement ?? el });
}
