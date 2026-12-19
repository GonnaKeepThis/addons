import type { Capture } from "@gonnakeepthis/core";
import { madeFrom } from "@gonnakeepthis/library";
import { useEffect, useState } from "react";
import { onLibraryChange } from "../../lib/storage";
import { Thumb } from "../library/Media";
import { shelfStorage } from "../library/shelf";
import { makerHref } from "./href";
import type { Opened } from "./load";
import { formatTime } from "./Timeline";

/** The GIFs already cut from the video that is open, kept fresh as new ones are kept or unkept. */
export function useCuts(opened: Opened): Capture[] {
  const [cuts, setCuts] = useState<Capture[]>([]);
  useEffect(() => {
    let live = true;
    const load = () =>
      void shelfStorage()
        .readAll()
        .then(({ captures }) => {
          if (live) setCuts(madeFrom(captures, { ...(opened.from ? { id: opened.from.id } : {}), originalMediaUrl: opened.source.originalMediaUrl }));
        })
        .catch(() => undefined);
    load();
    // Gathered: each read is the whole library, and an import announces every file.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLibraryChange(() => {
      clearTimeout(timer);
      timer = setTimeout(load, 500);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      off();
    };
  }, [opened.from?.id, opened.source.originalMediaUrl]);
  return cuts;
}

/**
 * "From this video": what was already cut, each with its time range. One
 * that can be reopened (its video is in the library) opens in the editor;
 * the others open in the library.
 */
export function Cuts({ cuts, current }: { cuts: Capture[]; current?: string | undefined }) {
  if (!cuts.length) return null;
  return (
    <section className="cuts" aria-label="Already cut from this video">
      <div className="lab">
        From this video <span className="count">{cuts.length}</span>
      </div>
      <ul>
        {cuts.map((c) => {
          const r = c.made!.recipe;
          const href = c.made!.fromId ? makerHref({ edit: c.id }) : `library.html?item=${encodeURIComponent(c.id)}`;
          return (
            <li key={c.id}>
              <a href={href} className={c.id === current ? "cut on" : "cut"} aria-current={c.id === current ? "true" : undefined} title={c.made!.fromId ? "Open it in Make" : "Open it in the library"}>
                <Thumb capture={c} live={false} />
                <span className="cut-time">
                  {formatTime(r.startMs, false)}–{formatTime(r.endMs, false)}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
