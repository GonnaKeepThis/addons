import { setScope, travels } from "../../lib/key-scope";
import { useKeyTravel } from "./KeyScope";

export interface SyncItem {
  /** Setting id (lib/settings-sync.ts), or several that move together. */
  ids: string[];
  label: string;
  /** Said under the label: what "all devices" means for this one. */
  note?: string;
}

/**
 * The quiet line at the foot of a section when settings sync is on: "Same on
 * your other devices", or "…, except 1". Opening it lists the section's
 * settings, each with All devices / Only here. Nothing shows while settings
 * sync is off.
 */
export function SyncFooter({ items }: { items: SyncItem[] }) {
  const travel = useKeyTravel();
  if (travel?.kind !== "on" && travel?.kind !== "not-encrypted") return null;
  if (travel.kind !== "on") return null;
  const here = items.filter((i) => i.ids.some((id) => !travels(travel, id)));
  return (
    <details className="sync-footer">
      <summary>
        ↻ Same on your other devices{here.length ? `, except ${here.length}` : ""}
      </summary>
      <div className="sync-pop">
        {items.map((i) => {
          const all = i.ids.every((id) => travels(travel, id));
          return (
            <div key={i.ids.join()} className="sync-item">
              <span>
                {i.label}
                {i.note && <small>{i.note}</small>}
              </span>
              <span className="seg" role="radiogroup" aria-label={`Where "${i.label}" applies`}>
                <button type="button" role="radio" aria-checked={all} className={all ? "on" : ""} onClick={() => void setScope(i.ids, false)}>
                  All devices
                </button>
                <button type="button" role="radio" aria-checked={!all} className={!all ? "on" : ""} onClick={() => void setScope(i.ids, true)}>
                  Only here
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </details>
  );
}
