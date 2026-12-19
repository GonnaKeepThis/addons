/**
 * One rule for features that need something set up first (an AI provider
 * of the right kind, a sync bucket). Every such feature asks
 * gate() and gets one of three answers:
 *
 *   "on"      everything it needs is there: show it and let it run.
 *   "locked"  show it, quietly, only where the user reaches for it (the
 *             spot it would be used), with one line on what to connect
 *             and a link to that exact Settings section. Never a wall of
 *             greyed-out controls: lists and menus elsewhere leave it out.
 *   "hidden"  the user has no reason to know about it yet: not shown.
 *
 * A feature chooses "explain" (locked at the point of use) when people
 * would look for it there and be puzzled by its absence (Change the
 * caption in the editor), and "hide" when it only makes sense once
 * something exists (Retry failed syncs without a bucket).
 */

/** Things the user can set up. Extend as features need them. */
export type Capability =
  | "ai.edit" // an image-editing model (Gemini, fal, OpenRouter)
  | "ai.edit.multi" // one that takes several pictures at once
  | "ai.cutout" // a background remover
  | "ai.upscale" // an upscaler
  | "ai.tag" // a tagging model
  | "sync"; // a bucket

export interface Feature {
  id: string;
  needs: readonly Capability[];
  whenMissing: "explain" | "hide";
  /** Settings anchor that sets up what is missing, e.g. "connect-ai". */
  settings: string;
  /** The line shown when locked, e.g. "Connect an image model to change captions with AI." */
  lockedHint: string;
}

export type Gate = { state: "on" } | { state: "locked"; hint: string; href: string } | { state: "hidden" };

export interface GatePlace {
  /** True where the user reaches for this feature (its tool panel, its menu); false in overviews and other lists. */
  pointOfUse: boolean;
}

export function gate(feature: Feature, have: ReadonlySet<Capability>, place: GatePlace, settingsUrl = "options.html"): Gate {
  if (feature.needs.every((c) => have.has(c))) return { state: "on" };
  if (feature.whenMissing === "hide" || !place.pointOfUse) return { state: "hidden" };
  return { state: "locked", hint: feature.lockedHint, href: `${settingsUrl}#${feature.settings}` };
}
