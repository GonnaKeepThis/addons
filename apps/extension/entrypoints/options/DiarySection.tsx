import { formatDate } from "../../ui/time";
import { DIARY_VERSION, DiaryEvent, diaryReport, type DiaryReport, librarySnapshot } from "@gonnakeepthis/library";
import type { DiaryRow } from "@gonnakeepthis/storage-local";
import { useEffect, useState } from "react";
import { diaryStore, installType, isOn, loadDiarySettings, saveDiarySettings, type DiarySettings } from "../../lib/diary";
import { loadSuggestStats } from "../../lib/suggest-settings";
import { platform } from "../../lib/platform";
import { getStorage } from "../../lib/storage";
import { useToasts } from "../../ui/components";
import { Leaves } from "../../ui/components";

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const top = (m: Record<string, number>, k = 4) =>
  Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([key, n]) => `${key} ${n}`)
    .join(", ") || "none yet";

function readEvents(rows: DiaryRow[]): DiaryEvent[] {
  const out: DiaryEvent[] = [];
  for (const row of rows) {
    const parsed = DiaryEvent.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/**
 * Settings > Usage diary: what it records, the switch, what it says so far,
 * and export and wipe. Everything stays on this device.
 */
export function DiarySection() {
  const [settings, setSettings] = useState<DiarySettings>();
  const [install, setInstall] = useState<string>();
  const [report, setReport] = useState<DiaryReport>();
  const [template, setTemplate] = useState<{ hashed: number; near: number; close: number; items: number }>();
  const [toast, toasts] = useToasts();

  const refresh = async () => {
    const rows = await diaryStore().all();
    setReport(diaryReport(readEvents(rows)));
  };

  useEffect(() => {
    void Promise.all([loadDiarySettings(), installType()]).then(([s, i]) => {
      setSettings(s);
      setInstall(i);
    });
    void refresh();
    // Template coverage is worked out from the library as it is now, so it covers items kept before the diary.
    void getStorage()
      .listCaptures()
      .then((list) => {
        const s = librarySnapshot(list, new Date());
        setTemplate({ hashed: s.hashed, near: s.templateNear, close: s.templateClose, items: s.items });
      });
  }, []);

  if (!settings || !report) return null;
  const on = isOn(settings, install);
  const update = (next: DiarySettings) => {
    setSettings(next);
    void saveDiarySettings(next);
  };

  const onExport = async () => {
    const rows = await diaryStore().all();
    const file = {
      format: "gonnakeepthis-diary",
      version: DIARY_VERSION,
      exportedAt: new Date().toISOString(),
      extension: platform().system.version(),
      installType: install,
      suggestStats: await loadSuggestStats(),
      events: readEvents(rows),
    };
    const blob = new Blob([JSON.stringify(file, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gonnakeepthis-diary-${file.exportedAt.slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(`Exported ${plural(file.events.length, "entry", "entries")}.`, "ok");
  };

  const onWipe = async () => {
    const rows = await diaryStore().all();
    await diaryStore().clear();
    await refresh();
    toast(`Wiped ${plural(rows.length, "entry", "entries")}.`, "info", {
      label: "Undo",
      run: () => void diaryStore().restore(rows).then(refresh),
    });
  };

  const r = report;
  const p = r.picker;
  return (
    <section className="card" id="diary">
      <h2>Usage diary</h2>
      <p className="lead">
        Shows you your own habits: what you keep and from where, how you find things again, and where the tool gets in
        your way. Other people's comments are never written down.
      </p>
      <Leaves>never sent, never synced, not in the export. Only you can export it.</Leaves>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => update({ ...settings, enabled: e.target.checked })} />
        Keep a usage diary on this device
        {settings.enabled === undefined && install === "development" ? " (on because this is a developer install)" : ""}
      </label>
      <label className="check indent">
        <input type="checkbox" checked={settings.searchWords} disabled={!on} onChange={(e) => update({ ...settings, searchWords: e.target.checked })} />
        Also keep the words I search for (otherwise only how many, and which fields they matched)
      </label>

      {r.events > 0 ? (
        <ul className="diary-report" data-testid="diary-report">
          <li>
            {plural(r.events, "entry", "entries")} over {plural(r.days, "day")}
            {r.since ? `, since ${formatDate(r.since)}` : ""}.
          </li>
          <li>
            Kept {r.keeps.saved}, {r.keeps.duplicates} already there, {r.keeps.failed} failed. By: {top(r.keeps.byVia)}. From:{" "}
            {top(r.keeps.bySite)}; {pct(r.keeps.fromComments, r.keeps.saved + r.keeps.duplicates)} from comments.
          </li>
          <li>
            Picker: {plural(p.sessions, "session")}, {p.picked} ended in a pick ({pct(p.picked, p.sessions)}), {p.abandoned} closed
            without one.
            {p.medianMsToPick !== undefined ? ` Median ${(p.medianMsToPick / 1000).toFixed(1)} s to a pick.` : ""} Picked from the first
            screen {p.firstScreenPicks}, after typing {p.typedPicks}. Where: {top(p.byHost)}.
            {p.insertFailed ? ` The reply box refused ${plural(p.insertFailed, "file")}.` : ""}
          </li>
          <li>
            Uses: {r.uses.total} ({r.uses.fromPicker} in the picker, {r.uses.fromLibrary} on the library page). Found by typed words in:{" "}
            {top(r.finding.matchedBy, 6)}
            {r.finding.unmatched ? `; ${r.finding.unmatched} through a close match` : ""}. {r.uses.neverTagged} of the used had no tags at all.
          </li>
          <li>
            Library page: {plural(r.finding.libraryOpens, "visit")}, {plural(r.finding.librarySearches, "search", "searches")}; tags added{" "}
            {r.tagging.added}, removed {r.tagging.removed}.
          </li>
          {r.problems.length > 0 && (
            <li>
              Got in the way: {r.problems.slice(0, 3).map((x) => `${x.where}: ${x.what} (${x.count})`).join("; ")}.
            </li>
          )}
          {r.lifecycle.shrinks > 0 && <li>After a browser start the library had fewer pictures than before it {plural(r.lifecycle.shrinks, "time")}. Unkeeps on another device do that.</li>}
        </ul>
      ) : (
        <p className="lead" data-testid="diary-report">
          {on ? "Nothing recorded yet. Keep something or open the picker, then come back." : "The diary is off."}
        </p>
      )}
      {template && (
        <p className="lead" data-testid="diary-templates">
          Template memes in your library: {template.near} of {plural(template.hashed, "hashed picture")} match one of the 100 most used
          meme templates, {template.close} come close.
          {template.hashed < template.items ? ` ${template.items - template.hashed} are not hashed yet.` : ""}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={() => void onExport()} disabled={!r.events}>
          Export the diary
        </button>
        <button type="button" onClick={() => void onWipe()} disabled={!r.events}>
          Wipe the diary
        </button>
      </div>
      {toasts}
    </section>
  );
}
