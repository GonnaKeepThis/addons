import type { Capture } from "@gonnakeepthis/core";

/**
 * The three first steps, ticked by doing them rather than by reading about
 * them: keep a picture, send one with the picker, and (optional) put the
 * library somewhere safe beyond this browser.
 */
export interface FirstSteps {
  kept: boolean;
  sent: boolean;
  safe: boolean;
  done: number;
  total: number;
}

export const FIRST_STEPS_HIDDEN_KEY = "gonnakeepthis:first-steps-hidden";

export function firstSteps(captures: Array<Pick<Capture, "usage">>, safe: boolean): FirstSteps {
  const kept = captures.length > 0;
  const sent = captures.some((c) => (c.usage?.count ?? 0) > 0);
  return { kept, sent, safe, done: [kept, sent, safe].filter(Boolean).length, total: 3 };
}

/** Whether the toolbar button is pinned: true, false, or undefined where the browser cannot tell. */
export async function isOnToolbar(action: unknown): Promise<boolean | undefined> {
  const get = (action as { getUserSettings?: () => Promise<{ isOnToolbar?: boolean }> } | undefined)?.getUserSettings;
  if (!get) return undefined;
  try {
    return (await get()).isOnToolbar;
  } catch {
    return undefined;
  }
}
