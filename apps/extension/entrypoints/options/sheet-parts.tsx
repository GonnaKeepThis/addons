import { Icon } from "../../ui/icons";

/**
 * Pieces the Sync sheet's steps share: the checks a step runs, and a row that
 * goes to another step.
 */

export type Check = { label: string; state: "todo" | "busy" | "ok" | "error"; detail?: string };

export function Checks({ checks }: { checks: Check[] }) {
  if (!checks.length) return null;
  return (
    <ul className="checks" aria-live="polite">
      {checks.map((c, i) => (
        <li key={i} className={c.state}>
          <span className="ck" aria-hidden="true">
            {c.state === "ok" ? "✓" : c.state === "error" ? "!" : c.state === "busy" ? "…" : ""}
          </span>
          <span>
            {c.label}
            {c.detail && <small>{c.detail}</small>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A row that goes somewhere (another step of the sheet), drawn like the rows that open in place. */
export function NavRow({ label, hint, onClick }: { label: string; hint?: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="row-head" onClick={onClick}>
        <span>
          {label} {hint && <small className="gk-muted">· {hint}</small>}
        </span>
        <Icon name="right" />
      </button>
    </li>
  );
}
