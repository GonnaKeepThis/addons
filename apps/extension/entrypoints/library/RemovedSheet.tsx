import { useRef } from "react";
import { Icon } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";
import { RecentlyRemoved } from "../../ui/RecentlyRemoved";

/**
 * More › Recently removed: every picture unkept on this device or removed
 * by another one, for 30 days, with Put back. The way back from any
 * removal once the Undo toast has gone.
 */
export function RemovedSheet({ onClose, onPutBack }: { onClose: () => void; onPutBack: () => void }) {
  const root = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useLayer(root, { onEscape: onClose, initialFocus: closeRef });
  return (
    <div className="overlay center" {...backdropProps(onClose)}>
      <section ref={root} className="shortcuts-sheet removed-sheet" role="dialog" aria-modal="true" aria-labelledby="removed-title" tabIndex={-1}>
        <header className="import-head">
          <span className="sticker-icon" aria-hidden="true">
            <Icon name="trash" />
          </span>
          <h2 id="removed-title">Recently removed</h2>
          <button ref={closeRef} type="button" className="gk-btn ghost icon close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>
        <RecentlyRemoved
          embedded
          heading={false}
          onPutBack={onPutBack}
          empty={<p className="gk-muted">Nothing here. Whatever you unkeep waits here 30 days before it is gone for good.</p>}
        />
      </section>
    </div>
  );
}
