import { useFollowStorage } from "./useFollow";
import { SyncFooter } from "./SyncFooter";
import { openShortcutSettings } from "../../ui/PickerShortcut";
import { summarize, type SuggestStats } from "@gonnakeepthis/library";
import { useEffect, useState } from "react";
import { pickerFeature, type PickerHere, watchedKeys } from "../../lib/features";
import { platform } from "../../lib/platform";
import { resetSuggestStats, saveSuggestSettings } from "../../lib/suggest-settings";
import { Kbd, Shortcut } from "../../ui/components";
import { isRowShown } from "../../lib/control-center";
import { isParked } from "../../lib/parked";
import { SitesSection } from "./SitesSection";
import { ENTER_SENDS } from "../../ui/copy";
import { Leaves } from "../../ui/components";

/** The quick picker's shortcut. Browsers own the binding; this shows it and links to where it changes. */
export function PickerSection() {
  const [here, setHere] = useState<PickerHere>();
  const read = () => void pickerFeature.here(platform()).then(setHere);
  useEffect(read, []);
  useFollowStorage(watchedKeys(pickerFeature), read);
  const shortcut = here?.shortcut;
  const canOpen = platform().commands.canOpenSettings();

  return (
    <section className="card" id="picker">
      <h2>Picker</h2>
      <p className="lead">
        Press the shortcut while writing a reply, type what the picture says or what you're answering, and press Enter.{" "}
        {ENTER_SENDS} Works on any page, next to the text box you are typing in. Or right-click the text box and pick Open the picker.
      </p>
      <p>
        Shortcut: {shortcut === undefined ? <Kbd>…</Kbd> : shortcut ? <Shortcut keys={shortcut} /> : <Kbd>not set</Kbd>}
      </p>
      {!canOpen ? (
        <p className="lead">Change it in Add-ons and themes, under the gear menu, Manage Extension Shortcuts.</p>
      ) : (
        <button type="button" onClick={openShortcutSettings}>
          Change shortcut
        </button>
      )}
      {here && !isParked("suggestions") && <SuggestionsSettings here={here} onChange={read} />}
      {/* With Sites gone from the Control Center (Bluesky parked), the picker's Firefox text-box sites live here. */}
      {import.meta.env.FIREFOX && !isRowShown("sites") && <SitesSection only="picker" />}
      <SyncFooter items={pickerFeature.syncRows(here as PickerHere)} />
    </section>
  );
}

const pct = (f: number) => `${Math.round(f * 100)}%`;

/** Reply suggestions: the switch, and how they are doing against the plain order. */
function SuggestionsSettings({ here, onChange }: { here: PickerHere; onChange: () => void }) {
  const [settings, setSettings] = useState(here.suggest);
  useEffect(() => setSettings(here.suggest), [here.suggest]);
  const stats: SuggestStats = here.stats;
  const s = summarize(stats);
  const update = (enabled: boolean) => {
    const next = { ...settings, enabled };
    setSettings(next);
    void saveSuggestSettings(next);
  };
  const reset = () => void resetSuggestStats().then(onChange);

  return (
    <div className="suggest" id="suggestions">
      <h3>Suggestions for the reply</h3>
      <p className="lead">
        When you open the picker in a Reddit reply box, it puts first what fits the comment you are answering: what you
        picked before for that kind of moment, then pictures whose tags or AI intents fit it. It is worked out on this
        device from your own library. The comment is never sent anywhere.
      </p>
      <Leaves>{pickerFeature.leaves(here).text}</Leaves>
      <label className="check">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => update(e.target.checked)} />
        Suggest reactions for the comment I am replying to
      </label>
      {stats.picks > 0 ? (
        <>
          <p data-testid="suggest-stats">
            Over your last {stats.picks} pick{stats.picks === 1 ? "" : "s"} while replying, the one you chose was in the
            first two rows {pct(s.topSuggested)} of the time with suggestions, against {pct(s.topPlain)} in the plain
            most-used order (mean reciprocal rank {s.mrrSuggested.toFixed(2)} against {s.mrrPlain.toFixed(2)}).
          </p>
          <button type="button" onClick={reset}>
            Reset these numbers
          </button>
        </>
      ) : (
        <p className="lead" data-testid="suggest-stats">
          No picks while replying yet. After a few, this shows whether suggestions put your pick nearer the top than the
          plain most-used order. Only the positions are kept.
        </p>
      )}
    </div>
  );
}
