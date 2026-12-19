import type { Capture } from "@gonnakeepthis/core";
import { versionWord } from "@gonnakeepthis/library";
import { Thumb } from "./Media";

/**
 * The versions of one picture, the original first: the picture as it was
 * kept and what was made from it. Picking one shows it; every action then
 * applies to that one.
 */
export function VersionStrip({ versions, current, root, onPick }: { versions: readonly Capture[]; current: string; root: string; onPick: (id: string) => void }) {
  if (versions.length < 2) return null;
  return (
    <section className="version-strip">
      <h3>Versions · {versions.length}</h3>
      <ul>
        {versions.map((v) => (
          <li key={v.id}>
            <button type="button" className={["version", v.id === current ? "on" : "", v.source.nsfw ? "nsfw" : ""].filter(Boolean).join(" ")} aria-pressed={v.id === current} onClick={() => onPick(v.id)}>
              <Thumb capture={v} live={false} />
              <span>{versionWord(v, root)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
