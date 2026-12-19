import { useMemo, useRef, useState } from "react";
import { platform } from "../../lib/platform";
import { type Facts, lookFor, places, sharedLine } from "../../lib/seen/look-elsewhere";
import { Kbd } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";

/**
 * Look elsewhere: from a picture, the words a search for more like it could
 * start from, and the places to run it. Nothing is asked of any site from
 * here: a place is an address that opens in a tab, and keeping happens there.
 */
export function LookElsewhere({ picked, library, onClose }: { picked: readonly Facts[]; library: readonly Facts[]; onClose: () => void }) {
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayer(root, { onEscape: onClose, initialFocus: input });
  const start = useMemo(() => lookFor(picked, library), [picked, library]);
  const [words, setWords] = useState(start.words.join(" "));
  const list = places({ ...start, words: words.split(/\s+/).filter(Boolean) });
  const open = (url: string) => {
    void platform().pages.open(url);
    onClose();
  };
  return (
    <div className="overlay center" {...backdropProps(onClose)}>
      <section ref={root} className="follow-sheet look-sheet" role="dialog" aria-modal="true" aria-labelledby="look-title" tabIndex={-1} data-testid="look-elsewhere">
        <h2 id="look-title">Look elsewhere</h2>
        <p className="gk-muted">{sharedLine(picked, start)} Change them as you like.</p>
        <input
          ref={input}
          className="gk-input"
          type="text"
          value={words}
          aria-label="Words to look for"
          placeholder="a few words"
          spellCheck={false}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || !list[0]) return;
            e.preventDefault();
            open(list[0].url);
          }}
        />
        {list.length > 0 ? (
          <ul className="acts">
            {list.map((place, i) => (
              <li key={place.id}>
                <button type="button" className={i === 0 ? "act primary" : "act"} onClick={() => open(place.url)}>
                  <span>
                    {place.label} <Icon name="external" />
                  </span>
                  {i === 0 && <Kbd>↵</Kbd>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="gk-muted">Type a word or two and the places appear.</p>
        )}
        <p className="gk-muted small">Each one opens that site's own search in a new tab. Keep what you like there: the Keep button on Reddit, or a right-click and “Keep this” anywhere else.</p>
      </section>
    </div>
  );
}
