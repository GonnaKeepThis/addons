import { useEffect, useState } from "react";
import { ACTIVITY_KEY, type ActivityEvent, describeActivity, loadActivity, whenLabel } from "../../lib/activity";

const SHOWN = 5;

/** The map's history, in words: each line opens the library on exactly those pictures. */
export function WhatHappened() {
  const [events, setEvents] = useState<ActivityEvent[]>();
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => void loadActivity(browser.storage.local).then(setEvents).catch(() => setEvents([]));
    load();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && ACTIVITY_KEY in changes) load();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  if (!events) return null;
  const now = new Date();
  const shown = all ? events : events.slice(0, SHOWN);
  return (
    <section className="happened" aria-labelledby="happened-title">
      <h3 id="happened-title">
        What happened <span className="gk-muted">last 30 days, kept on this device only</span>
      </h3>
      {events.length === 0 ? (
        <p className="gk-muted">Nothing yet. What you keep, and what sync brings from your other devices, shows up here.</p>
      ) : (
        <ul>
          {shown.map((e) => (
            <li key={e.id}>
              <span className="when">{whenLabel(e.at, now)}</span>
              <span className="what">{describeActivity(e)}</span>
              {e.kind !== "removed" && (
                <a href={browser.runtime.getURL(`/library.html?activity=${encodeURIComponent(e.id)}`)} target="_blank" rel="noreferrer">
                  Show{e.count > 1 ? ` ${e.count}` : ""}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {events.length > SHOWN && (
        <button type="button" className="linkish" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all ${events.length}`}
        </button>
      )}
    </section>
  );
}
