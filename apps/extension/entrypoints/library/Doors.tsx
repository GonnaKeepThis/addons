import type { Capture } from "@gonnakeepthis/core";
import { type AroundId, aroundCounts, mainPage } from "@gonnakeepthis/library";
import { useMemo } from "react";
import { aroundWords } from "../../lib/around-words";
import { Kbd } from "../../ui/components";
import { keyFor } from "../../ui/keymap";

/**
 * The doors around a picture (filtering around the card):
 * each opens the library around it, at that group. The post's own door filters
 * to that post, as its badge does.
 */
export function Doors({
  capture,
  captures,
  perPage,
  pageNoun,
  onAround,
  onPage,
}: {
  capture: Capture;
  captures: readonly Capture[];
  perPage: ReadonlyMap<string, number>;
  pageNoun: (key: string) => string;
  onAround: (id: string, at?: AroundId) => void;
  onPage: (key: string) => void;
}) {
  const counts = useMemo(() => aroundCounts(capture, captures), [capture, captures]);
  const page = mainPage(capture, perPage);
  const noun = page ? pageNoun(page.key) : "post";
  const doors = (["like", "page", "place", "tags"] as const).filter((id) => counts[id] > 0);
  const around = keyFor("library", "around");
  return (
    <section className="doors" aria-label="Around it">
      <h3>Around it</h3>
      {doors.length === 0 && <p className="gk-muted small">Nothing else from its post, its community or its tags yet.</p>}
      <ul>
        {doors.map((id) => (
          <li key={id}>
            <button
              type="button"
              className="door"
              onClick={() => (id === "page" && page ? onPage(page.key) : onAround(capture.id, id))}
            >
              <span>{aroundWords(id, capture, noun).title}</span>
              <span className="count">{counts[id]}</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="door all" onClick={() => onAround(capture.id)}>
            <span>Everything, closest first</span>
            {around && <Kbd>{around}</Kbd>}
          </button>
        </li>
      </ul>
    </section>
  );
}
