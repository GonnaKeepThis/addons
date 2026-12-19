import { useEffect, useState } from "react";
import { CHANGELOG } from "../../lib/changelog";
import { platform } from "../../lib/platform";
import { lineOf, notesFor, type Updated, UPDATED_KEY, UPDATED_SEEN_KEY } from "../../lib/what-changed";
import { Icon } from "../../ui/icons";

/** After an update to a new release: one line on what changed, until it is closed. */
export function WhatChanged() {
  const [updated, setUpdated] = useState<Updated>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void platform()
      .storage.get([UPDATED_KEY, UPDATED_SEEN_KEY])
      .then((got) => {
        const u = got[UPDATED_KEY] as Updated | undefined;
        if (u?.version && got[UPDATED_SEEN_KEY] !== lineOf(u.version)) setUpdated(u);
      });
  }, []);
  if (!updated) return null;
  const notes = notesFor(CHANGELOG, updated.version);
  if (!notes.length) return null;
  const close = () => {
    setUpdated(undefined);
    void platform().storage.set({ [UPDATED_SEEN_KEY]: lineOf(updated.version) });
  };
  return (
    <div className="banner what-changed" role="status">
      <Icon name="sparkle" />
      <div>
        <p>
          <b>New in {lineOf(updated.version)}:</b> {notes[0]}
          {notes.length > 1 && !open && (
            <>
              {" "}
              <button type="button" className="linkish" onClick={() => setOpen(true)}>
                {notes.length - 1} more
              </button>
            </>
          )}
        </p>
        {open && (
          <ul>
            {notes.slice(1).map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className="gk-btn ghost icon" onClick={close} aria-label="Close" title="Close">
        <Icon name="close" />
      </button>
    </div>
  );
}
