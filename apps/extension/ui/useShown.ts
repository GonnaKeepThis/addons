import { extras } from "#gk-extras";
import { useEffect, useState } from "react";
import { ROWS } from "../lib/control-center";
import type { Shown } from "../lib/extras/types";
import { platform } from "../lib/platform";

/**
 * Whether something a build's extras bring shows on this device
 * (lib/extras/types.ts Shown), following its stored keys. Starts from the
 * last answer this page saw (false on a fresh device), so the public edition
 * never flashes it and a device that has it doesn't pop it in.
 */
const remembered = (id: string): boolean => {
  try {
    return localStorage.getItem(`gk-${id}-shown`) === "1";
  } catch {
    return false;
  }
};
const remember = (id: string, on: boolean) => {
  try {
    localStorage.setItem(`gk-${id}-shown`, on ? "1" : "0");
  } catch {
    // No page storage: it just arrives a moment later.
  }
};

/** Follows several at once: the ids among `of` that don't show now. */
function useHidden(of: readonly { id: string; shown?: Shown | undefined }[]): ReadonlySet<string> {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(of.filter((o) => o.shown && !remembered(o.id)).map((o) => o.id)));
  useEffect(() => {
    let alive = true;
    const stops = of.flatMap((o) => {
      const s = o.shown;
      if (!s) return [];
      const read = () =>
        void s.shown().then(
          (on) => {
            remember(o.id, on);
            if (!alive) return;
            setHidden((before) => {
              if (before.has(o.id) === !on) return before;
              const next = new Set(before);
              if (on) next.delete(o.id);
              else next.add(o.id);
              return next;
            });
          },
          () => undefined,
        );
      read();
      return [platform().storage.watch(s.watch, read)];
    });
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
    // The list is fixed for the page's life (the build's extras).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return hidden;
}

/** The Control Center rows that hide themselves on this device now. */
export const useHiddenRows = (): ReadonlySet<string> => useHidden(ROWS());

/** Whether this device shows shelves (the extras' other libraries); never in the public edition. */
export const useShelvesShown = (): boolean => {
  const shown = extras.shelves?.shown;
  const hidden = useHidden(shown ? [{ id: "shelves", shown }] : []);
  return !!shown && !hidden.has("shelves");
};
