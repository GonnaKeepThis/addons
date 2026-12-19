import { SyncFooter } from "./SyncFooter";
import { useEffect, useState } from "react";
import { setSite, sitesFeature } from "../../lib/features";
import { platform } from "../../lib/platform";
import { SHOWN_SITES, type SiteModule, SITES_KEY } from "../../lib/sites";

/**
 * Sites beyond Reddit, each off until the user turns it on and grants its access.
 * `only="picker"`: just the Firefox text-box sites, inside the Picker sheet,
 * for when no site with Keep buttons is offered (Bluesky parked).
 */
export function SitesSection({ only }: { only?: "picker" } = {}) {
  const [active, setActive] = useState<Set<string>>();
  const [error, setError] = useState<string>();
  /** Turned on, here or on another device, whatever this device allows. */
  const [wanted, setWanted] = useState<Set<string>>(new Set());

  const refresh = () => {
    void sitesFeature.here(platform()).then((h) => {
      setActive(new Set(h.active));
      setWanted(new Set(h.wanted));
    });
  };
  // On on another device (settings sync), but this device hasn't given access: say so, the tick asks for it.
  const notHere = (site: SiteModule) => !!active && wanted.has(site.id) && !active.has(site.id);
  useEffect(() => {
    refresh();
    const p = platform();
    const stopRemoved = p.permissions.onRemoved(refresh);
    // Settings sync can turn a site on while the page is open.
    const stopWatch = p.storage.watch([SITES_KEY], refresh);
    return () => {
      stopRemoved();
      stopWatch();
    };
  }, []);

  const toggle = (site: SiteModule, on: boolean) => {
    setError(undefined);
    // setSite asks for access first thing, still inside the click.
    void setSite(platform(), site.id, on)
      .then((r) => r === "refused" && setError(`${site.name} stays off: access was not granted.`))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(refresh);
  };

  const pickerSites = SHOWN_SITES.filter((site) => site.kind === "picker");
  if (only === "picker")
    return (
      <div className="picker-sites" id="sites">
        <h3>Shortcut in text boxes</h3>
        <p className="lead">
          In Firefox on a Mac a shortcut with Option (⌥) types a character in a text box, so it needs one right-click on
          a page first. Turn a site on here and it works from the first press. Each asks for access to that site only,
          and nothing is read or sent from it.
        </p>
        {pickerSites.map((site) => (
          <label className="check" key={site.id}>
            <input type="checkbox" disabled={!active} checked={active?.has(site.id) ?? false} onChange={(e) => toggle(site, e.target.checked)} />
            <span>
              <b>{site.name}</b>
              {notHere(site) && <span className="gk-muted"> On on your other devices; tick to allow it on this device too.</span>}
            </span>
          </label>
        ))}
        {error && <p className="lead">{error}</p>}
        <SyncFooter items={sitesFeature.syncRows({ wanted: [], active: [] }).filter((r) => pickerSites.some((s) => r.ids.includes(`sites.${s.id}`)))} />
      </div>
    );

  return (
    <section className="card" id="sites">
      <h2>Sites</h2>
      <p className="lead">
        Reddit is always on. Other sites are off until you turn them on; each asks for access to that site only. Reload
        open tabs of a site after turning it on.
      </p>
      {SHOWN_SITES.filter((site) => (site.kind ?? "keep") === "keep").map((site) => (
        <label className="check" key={site.id}>
          <input
            type="checkbox"
            disabled={!active}
            checked={active?.has(site.id) ?? false}
            onChange={(e) => toggle(site, e.target.checked)}
          />
          <span>
            <b>{site.name}</b>. {site.blurb}
            {notHere(site) && <span className="gk-muted"> On on your other devices; tick to allow it on this device too.</span>}
          </span>
        </label>
      ))}
      <p className="lead">
        Every other site: right-click a picture or GIF and pick Keep this. It keeps the same way, with the
        page it came from.
      </p>
      {import.meta.env.FIREFOX && (
        <>
          <h3>Picker shortcut in text boxes</h3>
          <p className="lead">
            The picker works in any text box: press the shortcut, or right-click the box and choose Open the picker. In Firefox on a Mac a shortcut with Option (⌥) needs that right-click once per page, since it types a
            character in a text box. Turn a site on here and it works from the first press. Each asks for access to
            that site only, and nothing is read or sent from it.
          </p>
          {SHOWN_SITES.filter((site) => site.kind === "picker").map((site) => (
            <label className="check" key={site.id}>
              <input
                type="checkbox"
                disabled={!active}
                checked={active?.has(site.id) ?? false}
                onChange={(e) => toggle(site, e.target.checked)}
              />
              <span>
                <b>{site.name}</b>
                {notHere(site) && <span className="gk-muted"> On on your other devices; tick to allow it on this device too.</span>}
              </span>
            </label>
          ))}
        </>
      )}
      {error && <p className="lead">{error}</p>}
      <SyncFooter items={sitesFeature.syncRows({ wanted: [], active: [] })} />
    </section>
  );
}
