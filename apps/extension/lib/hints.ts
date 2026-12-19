/**
 * Teach once, in the moment: the first time something happens, one line on
 * the next move, then never again. What was shown is remembered on this
 * device. Afterwards the same thing lives where people look for it later:
 * the Keyboard shortcuts list, and the trigger's own tooltip.
 */
import type { KeyValueStore } from "./platform";
import { updateIn } from "./platform/exclusive";
import { prettyShortcut } from "./shortcut-label";
export { prettyShortcut };
export const HINTS_KEY = "gonnakeepthis:hints-seen";

export type HintId = "first-keep";

export interface HintStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  update?: KeyValueStore["update"];
}

/** True the first time only; marks it seen (read and marked in one step, so two keeps at once show it once). */
export async function takeHint(store: HintStore, id: HintId): Promise<boolean> {
  let first = false;
  await updateIn(store, HINTS_KEY, (got) => {
    const seen = got[HINTS_KEY];
    const list = Array.isArray(seen) ? (seen as string[]) : [];
    if (list.includes(id)) return undefined;
    first = true;
    return { [HINTS_KEY]: [...list, id] };
  });
  return first;
}

/** The line after the first keep: where to find it again. */
export function firstKeepHint(pickerShortcut: string, mac: boolean): string {
  return pickerShortcut
    ? `Find it in any reply box: press ${prettyShortcut(pickerShortcut, mac)} and type a feeling.`
    : "Find it in any reply box: right-click the box and choose Open the picker.";
}
