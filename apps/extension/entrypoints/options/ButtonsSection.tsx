import { SyncFooter } from "./SyncFooter";
import { useEffect, useState } from "react";
import { buttonsFeature, type ButtonsHere, watchedKeys } from "../../lib/features";
import { OVERLAY_SITES, type OverlaySettings, saveOverlay, withSite } from "../../lib/overlay-settings";
import { platform } from "../../lib/platform";
import { Kbd, Shortcut } from "../../ui/components";

/**
 * The Keep buttons over pictures: on or off everywhere, and per site. The
 * same switches sit in the toolbar button's right-click menu, on the button
 * itself (its x) and on a shortcut; this page follows them live.
 */
export function ButtonsSection() {
  const [here, setHere] = useState<ButtonsHere>();

  useEffect(() => {
    const p = platform();
    const read = () => void buttonsFeature.here(p).then(setHere);
    read();
    return p.storage.watch(watchedKeys(buttonsFeature), read);
  }, []);
  if (!here) return null;
  const { settings, sites, toggleKey: shortcut, keepKey } = here;
  const update = (next: OverlaySettings) => {
    setHere({ ...here, settings: next });
    void saveOverlay(platform().storage, next);
  };

  return (
    <section className="card" id="buttons">
      <h2>Keep buttons</h2>
      <p className="lead">
        The Keep sticker that shows when you point at a picture. Turn it off if it gets in the way: right-click "Keep
        this" and the picker keep working. Open tabs follow straight away.
      </p>
      <label className="check">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => update({ ...settings, enabled: e.target.checked })} />
        <span>
          <b>Show Keep buttons over pictures</b>
        </span>
      </label>
      {OVERLAY_SITES.filter((s) => sites.includes(s.id)).map((site) => (
        <label className="check indent" key={site.id}>
          <input
            type="checkbox"
            disabled={!settings.enabled}
            checked={!settings.hiddenOn.includes(site.id)}
            onChange={(e) => update(withSite(settings, site.id, e.target.checked))}
          />
          On {site.name}
        </label>
      ))}
      <p className="lead">
        Quicker: the toolbar button's right-click menu has the same switches, and{" "}
        {shortcut ? <Shortcut keys={shortcut} /> : <Kbd>no shortcut set</Kbd>} turns
        them off, or back on where they are hidden.
      </p>
      <p className="lead">
        With the keyboard: Tab to a picture (or a post link around one) and the Keep sticker appears on it; press{" "}
        {keepKey ? <Shortcut keys={keepKey} /> : <Kbd>no shortcut set</Kbd>} to keep it.
        It works while pointing at a picture too.
      </p>
      <SyncFooter items={buttonsFeature.syncRows(here)} />
    </section>
  );
}
