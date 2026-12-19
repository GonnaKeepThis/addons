import { readCapture, type Capture } from "@gonnakeepthis/core";
import type { TrashRow } from "@gonnakeepthis/storage-local";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { cachedDeviceNames } from "../lib/device-names";
import { loadSettings, STATUS_KEY } from "../lib/remote-settings";
import { removedPictures } from "../lib/removed-pictures";
import { getStorage, onLibraryChange } from "../lib/storage";
import { libraryTrash, restoreFromTrash } from "../lib/trash";
import "./recently-removed.css";

interface Item {
  row: TrashRow;
  capture?: Capture;
  url?: string;
}

/** Calls `read` now, after each sync and after each change to the library from anywhere (a removal fills the trash). */
function useTrashChanges(read: () => void): void {
  useEffect(() => {
    read();
    const onChange = (changes: Record<string, unknown>, area: string) => area === "local" && STATUS_KEY in changes && read();
    browser.storage.onChanged.addListener(onChange);
    // A put back writes the record before it leaves the trash: read once both are done.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLibraryChange(() => {
      clearTimeout(timer);
      timer = setTimeout(read, 250);
    });
    return () => {
      browser.storage.onChanged.removeListener(onChange);
      clearTimeout(timer);
      off();
    };
  }, []);
}

/** How many pictures are waiting in Recently removed, kept current. */
export function useRemovedCount(): number {
  const [n, setN] = useState(0);
  useTrashChanges(() => void libraryTrash().count().then(setN).catch(() => setN(0)));
  return n;
}

const nameOf = (i: Item) => i.capture?.ai?.meme?.name ?? i.capture?.context.postTitle ?? i.capture?.source.permalink ?? "A picture";

const dayOf = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** Days left before a removal is gone for good. */
const daysLeft = (iso: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(iso) + 30 * 864e5 - now) / 864e5));

/**
 * Recently removed: every picture that left the library on this device,
 * removed here or by another device, kept 30 days, newest first and grouped
 * by day and by who removed it. Shown only when there is something in it.
 * Put back = back in the library (and, with sync, on every device).
 *
 * Lives in the library (More › Recently removed) and in the Sync sheet's
 * History. `heading`: the sheet that holds it has its own title.
 */
export function RecentlyRemoved({
  embedded = false,
  heading = true,
  onPutBack,
  empty = null,
}: { embedded?: boolean; heading?: boolean; onPutBack?: (ids: string[]) => void; empty?: ReactNode } = {}) {
  const [items, setItems] = useState<Item[]>();
  const [names, setNames] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number>();
  const [syncing, setSyncing] = useState(false);
  const [failed, setFailed] = useState<string>();

  const load = async () => {
    const rows = await libraryTrash()
      .list()
      .catch(() => [] as TrashRow[]);
    setNames(await cachedDeviceNames().catch(() => ({})));
    setSyncing(!!(await loadSettings().catch(() => undefined))?.enabled);
    setItems((old) => {
      old?.forEach((i) => i.url && URL.revokeObjectURL(i.url));
      return rows.map((row) => {
        const read = readCapture(row.record);
        return { row, ...(read.ok ? { capture: read.capture } : {}), ...(row.file ? { url: URL.createObjectURL(row.file) } : {}) };
      });
    });
  };
  useTrashChanges(() => void load());
  useEffect(() => () => items?.forEach((i) => i.url && URL.revokeObjectURL(i.url)), [items]);

  const groups = useMemo(() => {
    const out = new Map<string, Item[]>();
    for (const i of items ?? []) {
      const by = i.row.by ? names[i.row.by] : undefined;
      const who = i.row.reason === "sync" ? (by ? `removed on ${by}` : "removed on another device") : "removed here";
      const key = `${dayOf(i.row.deletedAt)} · ${who}`;
      out.set(key, [...(out.get(key) ?? []), i]);
    }
    return [...out];
  }, [items, names]);

  if (!items) return null;
  if (!items.length) return <>{empty}</>;
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const chosen = items.filter((i) => picked.has(i.row.id)).map((i) => i.row.id);
  const putBack = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const n = await restoreFromTrash(getStorage(), chosen, libraryTrash(), new Date(), removedPictures());
      setPicked(new Set());
      onPutBack?.(chosen);
      setDone(n);
      if (n < chosen.length) setFailed(`${chosen.length - n} could not come back: their file is gone and there is no address to fetch it from.`);
      if (syncing) void browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" }).catch(() => undefined);
    } catch (error) {
      setFailed(`Could not put them back: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
      await load();
    }
  };
  const removeForGood = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      await libraryTrash().remove(chosen);
      setPicked(new Set());
      setDone(undefined);
    } catch (error) {
      setFailed(`Could not remove them: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
      await load();
    }
  };
  const allPicked = chosen.length === items.length;
  const oldest = items.at(-1)!.row.deletedAt;

  return (
    <section {...(embedded ? { className: "in-sheet" } : { className: "card", id: "recently-removed" })}>
      {heading && (embedded ? <h3>Recently removed</h3> : <h2>Recently removed</h2>)}
      <p className="lead">
        What left your library on this device, kept 30 days.{" "}
        {syncing ? "Put any back and they return on all your devices." : "Put any back and they are in your library again, tags and all."}
      </p>
      {groups.map(([label, group]) => (
        <div key={label} className="removed-group">
          <h3>{label}</h3>
          <div className="removed-grid">
            {group.map((i) => (
              <button
                key={i.row.id}
                type="button"
                className={picked.has(i.row.id) ? "removed-tile on" : "removed-tile"}
                aria-pressed={picked.has(i.row.id)}
                title={nameOf(i)}
                onClick={() => toggle(i.row.id)}
              >
                {i.url && /^video\//.test(i.capture?.media.mimeType ?? "") ? (
                  <video src={i.url} muted playsInline preload="metadata" />
                ) : i.url ? (
                  <img src={i.url} alt="" loading="lazy" decoding="async" />
                ) : (
                  <span className="removed-name">{nameOf(i)}</span>
                )}
                {picked.has(i.row.id) && (
                  <span className="tick" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="removed-foot">
        <span className={failed ? "removed-failed" : "gk-muted"} role="status">
          {failed ??
            (done !== undefined && !chosen.length
            ? `${done} put back.${syncing ? " They reach your other devices with the next sync." : ""}`
            : chosen.length
              ? `${chosen.length} selected`
              : `The oldest goes for good in ${daysLeft(oldest)} day${daysLeft(oldest) === 1 ? "" : "s"}`)}
        </span>
        <span className="row-actions">
          <button type="button" className="link" onClick={() => setPicked(allPicked ? new Set() : new Set(items.map((i) => i.row.id)))}>
            {allPicked ? "Select none" : "Select all"}
          </button>
          {chosen.length > 0 && (
            <button type="button" className="link" disabled={busy} onClick={() => void removeForGood()}>
              Remove for good
            </button>
          )}
          <button type="button" className="gk-btn primary" disabled={!chosen.length || busy} onClick={() => void putBack()}>
            Put {chosen.length || ""} back
          </button>
        </span>
      </div>
    </section>
  );
}
