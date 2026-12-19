import { useEffect, useState } from "react";
import { setSite, sitesFeature } from "../../lib/features";
import { HEARS_KEYS } from "../../lib/picker/first-key";
import { platform } from "../../lib/platform";
import { SHOWN_SITES, SITES_KEY } from "../../lib/sites";
import { Icon } from "../../ui/icons";
import { PickerShortcut, usePickerShortcut } from "../../ui/PickerShortcut";

/**
 * Firefox on a Mac only, and only while the picker shortcut uses Option (the
 * default there is Control+Shift+K, which Firefox hears): Option+letter types
 * a character in a page's text box unless a script of ours already listens there
 * (lib/shortcut-keys.ts). Said up front, with the sites people reply on as
 * one-click switches, so the first press on Discord is not a stray character.
 */
export function MacKeys() {
  const [active, setActive] = useState<Set<string>>();
  const [error, setError] = useState<string>();
  const sites = SHOWN_SITES.filter((s) => HEARS_KEYS.has(s.script));
  const shortcut = usePickerShortcut();
  const refresh = () => void sitesFeature.here(platform()).then((h) => setActive(new Set(h.active)));
  useEffect(() => {
    refresh();
    return platform().storage.watch([SITES_KEY], refresh);
  }, []);
  if (!sites.length || !/Alt/.test(shortcut ?? "")) return null;
  const turnOn = (id: string, name: string) => {
    setError(undefined);
    // Asks for that site's access inside the click.
    void setSite(platform(), id, true)
      .then((r) => r === "refused" && setError(`${name} stays off: Firefox did not get the go.`))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(refresh);
  };
  return (
    <section className="mac-keys" aria-labelledby="mac-keys-title">
      <h2 id="mac-keys-title">One thing about Firefox on a Mac</h2>
      <p>
        In a text box, <PickerShortcut /> types a character unless the add-on already listens on that site. Turn on the sites
        you reply on and it works from the first press. Each asks for that site only, and nothing there is read until you open
        the picker or press Keep.
      </p>
      <div className="mac-sites">
        {sites.map((s) =>
          active?.has(s.id) ? (
            <span key={s.id} className="gk-chip on">
              <Icon name="check" /> {s.name}
            </span>
          ) : (
            <button key={s.id} type="button" className="gk-chip" disabled={!active} onClick={() => turnOn(s.id, s.name)}>
              {s.name}
            </button>
          ),
        )}
      </div>
      <p className="gk-muted">Anywhere else: right-click the box once and pick Open the picker. The shortcut then works on that page.</p>
      {error && <p className="welcome-error">{error}</p>}
    </section>
  );
}
