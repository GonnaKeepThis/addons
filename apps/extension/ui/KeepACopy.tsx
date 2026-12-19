import { useEffect, useState } from "react";
import { FOLDER_KEY } from "../lib/folder-mirror";
import { COPY_NOTE_KEY, copyNoteDue, keepACopy, libraryIsSafe } from "../lib/keep-a-copy";
import { platform } from "../lib/platform";
import { SETTINGS_KEY as SYNC_KEY } from "../lib/remote-settings";

/** Whether the library lives beyond this browser (Folder or sync on), kept current. Undefined while reading. */
export function useLibrarySafe(): boolean | undefined {
  const [safe, setSafe] = useState<boolean>();
  useEffect(() => {
    const read = () => void libraryIsSafe().then(setSafe, () => setSafe(undefined));
    read();
    return platform().storage.watch([FOLDER_KEY, SYNC_KEY], read);
  }, []);
  return safe;
}

/** The one-tap "Keep a copy" button, and what came of it. */
export function KeepACopyButton({ primary, label = "Keep a copy" }: { primary?: boolean; label?: string }) {
  const [said, setSaid] = useState<string>();
  const press = () =>
    void keepACopy().then(
      (r) => setSaid(r === "on" ? "On: a copy goes to Downloads/GonnaKeepThis." : "Not allowed, so there is no copy yet."),
      (e: unknown) => setSaid(e instanceof Error ? e.message : String(e)),
    );
  if (said) return <span className="gk-muted" role="status">{said}</span>;
  return (
    <button type="button" className={primary ? "gk-btn primary small" : "gk-btn small"} onClick={press}>
      {label}
    </button>
  );
}

/**
 * When a library worth losing lives only on this device (25 pictures, then
 * 100, then 500): what removing the extension would cost, and the one tap
 * that prevents it. "Not now" waits for the next of those sizes.
 */
export function CopyNote({ count }: { count: number }) {
  const safe = useLibrarySafe();
  const [answered, setAnswered] = useState<unknown>(null);
  useEffect(() => {
    void platform()
      .storage.get(COPY_NOTE_KEY)
      .then((got) => setAnswered(got[COPY_NOTE_KEY]), () => setAnswered(Infinity));
  }, []);
  const notNow = () => {
    setAnswered(count);
    void platform().storage.set({ [COPY_NOTE_KEY]: count });
  };
  if (safe !== false || answered === null || !copyNoteDue(count, answered)) return null;
  return (
    <div className="banner temporary" role="status" data-testid="copy-note">
      <p>
        {count.toLocaleString()} pictures, only on this device. Removing the extension or resetting the browser erases them; a
        copy in a folder outside the browser keeps them, with their tags.
      </p>
      <div className="banner-actions">
        <KeepACopyButton primary />
        <button type="button" className="gk-btn small ghost" onClick={notNow}>
          Not now
        </button>
      </div>
    </div>
  );
}
