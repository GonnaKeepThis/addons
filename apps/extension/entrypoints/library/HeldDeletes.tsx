import { Icon } from "../../ui/icons";
import type { Capture } from "@gonnakeepthis/core";
import { useEffect, useRef, useState } from "react";
import { chooseHeld, HELD_KEY, type HeldDeletes, loadHeld } from "../../lib/held-deletes";
import { backdropProps, useLayer } from "../../ui/layers";
import { Thumb } from "./Media";

const SHOWN = 5;

function when(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${time}`;
}

/** Deletes another device made that sync held back here: a banner while any are held, and the one choice. */
export function HeldDeletesBanner({ captures }: { captures: Capture[] | undefined }) {
  const [held, setHeld] = useState<HeldDeletes>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void loadHeld().then(setHeld);
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && HELD_KEY in changes) void loadHeld().then(setHeld);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  if (!held) return null;
  const n = held.ids.length;
  const where = held.byName ?? "another device";
  return (
    <>
      <div className="banner held" role="status">
        <span className="held-hand" aria-hidden="true">
          <Icon name="lock" />
        </span>
        <div>
          <p>
            {n} pictures were deleted on {where}. They are held here.
          </p>
          <small>That many at once can be a slip or a lost device. Nothing changes until you choose.</small>
        </div>
        <button type="button" className="gk-btn primary" onClick={() => setOpen(true)}>
          Look at them
        </button>
      </div>
      {open && <HeldSheet held={held} captures={captures ?? []} onClose={() => setOpen(false)} />}
    </>
  );
}

function HeldSheet({ held, captures, onClose }: { held: HeldDeletes; captures: Capture[]; onClose: () => void }) {
  const root = useRef<HTMLElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  useLayer(root, { onEscape: onClose, initialFocus: goRef });
  const [choice, setChoice] = useState<"restore" | "apply">("restore");
  const [busy, setBusy] = useState(false);
  const n = held.ids.length;
  const where = held.byName ?? "another device";
  const ids = new Set(held.ids);
  const shown = captures.filter((c) => ids.has(c.id)).slice(0, SHOWN);
  const go = async () => {
    setBusy(true);
    await chooseHeld(choice).catch(() => undefined);
    onClose();
  };
  return (
    <div className="overlay center" {...backdropProps(onClose)}>
      <section ref={root} className="follow-sheet held-sheet" role="dialog" aria-modal="true" aria-labelledby="held-title" tabIndex={-1}>
        <h2 id="held-title">
          {n} pictures deleted on {where}
        </h2>
        <p className="gk-muted">Deleted {when(held.at)}. They're still in your library on this device.</p>
        <div className="held-thumbs">
          {shown.map((c) => (
            <div key={c.id} className="held-thumb">
              <Thumb capture={c} live={false} />
            </div>
          ))}
          {n > shown.length && <div className="held-thumb more">+{n - shown.length}</div>}
        </div>
        <div className="held-choices" role="radiogroup" aria-label="What to do with them">
          <label className={choice === "restore" ? "held-choice on" : "held-choice"}>
            <input type="radio" name="held" checked={choice === "restore"} onChange={() => setChoice("restore")} />
            <span>
              <b>Put them back on all my devices</b>
              <small>Undoes the delete. {where === "another device" ? "That device" : where} gets them back too, unless you remove that device.</small>
            </span>
          </label>
          <label className={choice === "apply" ? "held-choice on" : "held-choice"}>
            <input type="radio" name="held" checked={choice === "apply"} onChange={() => setChoice("apply")} />
            <span>
              <b>Delete them here too</b>
              <small>They wait 30 days in Recently removed, in case.</small>
            </span>
          </label>
        </div>
        {choice === "restore" && (
          <p className="gk-muted small">
            Don't recognise this?{" "}
            <a href={browser.runtime.getURL("/options.html#devices")} target="_blank" rel="noreferrer">
              Remove {where === "another device" ? "that device" : where}
            </a>{" "}
            first, then put them back.
          </p>
        )}
        <div className="share-actions">
          <button ref={goRef} type="button" className={choice === "apply" ? "gk-btn danger" : "gk-btn primary"} disabled={busy} onClick={() => void go()}>
            {choice === "restore" ? `Put ${n} back` : `Delete ${n} here too`}
          </button>
          <button type="button" className="gk-btn ghost" onClick={onClose}>
            Decide later
          </button>
        </div>
      </section>
    </div>
  );
}
