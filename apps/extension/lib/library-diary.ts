import type { Capture } from "@gonnakeepthis/core";
import { type DiaryEntry, itemSummary, matchedFields, wordCount } from "@gonnakeepthis/library";

export interface EditContext {
  /** The library grid or the item's panel. */
  from: "library" | "detail";
  /** The search box, for which fields matched (and the words, if allowed). */
  text: string;
  keepWords: boolean;
  /** What a use was, when the change counted one. */
  action?: "copied" | "downloaded" | "dragged";
  now: Date;
}

/**
 * Diary entries for one edit on the library page, read off the record before
 * and after it: every edit goes through one function there, so this sees the
 * grid, the panel and the keyboard keys alike.
 */
export function editEntries(before: Capture | undefined, after: Capture, ctx: EditContext): DiaryEntry[] {
  if (!before) return [];
  const out: DiaryEntry[] = [];
  const had = new Set(before.user.tags);
  const has = new Set(after.user.tags);
  const added = [...has].filter((t) => !had.has(t)).length;
  const removed = [...had].filter((t) => !has.has(t)).length;
  if (added) out.push({ kind: "library", action: "tag", count: added, source: "typed" });
  if (removed) out.push({ kind: "library", action: "untag", count: removed });
  if (before.user.favourite !== after.user.favourite) out.push({ kind: "library", action: after.user.favourite ? "favourite" : "unfavourite" });
  if ((before.user.notes ?? "") !== (after.user.notes ?? "")) out.push({ kind: "library", action: "notes" });
  if (after.usage.count > before.usage.count) {
    const text = ctx.text.trim();
    out.push({
      kind: "pick",
      from: ctx.from,
      action: ctx.action ?? "copied",
      typed: !!text,
      words: wordCount(text),
      matched: matchedFields(before, text),
      ...(text && ctx.keepWords ? { text: text.slice(0, 200) } : {}),
      item: itemSummary(before, ctx.now),
    });
  }
  return out;
}
