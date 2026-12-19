import { findLink } from "../../lib/device-link";
import { hasSlot, Slot } from "../../ui/Slot";

/**
 * The first step of Sync on a device that doesn't sync yet: paste a link
 * code from a device that does, or pick where the library syncs. A build's
 * extras may add ways of their own ("sync.choices").
 */
export function SyncChoice({ onLink, onBucket, choose }: { onLink: (code?: string) => void; onBucket: () => void; choose: (way: string) => void }) {
  const more = hasSlot("sync.choices");
  return (
    <div className="connect">
      <div className="choice paste-choice">
        <label className="choice-title" htmlFor="choice-link-code">
          Already syncing on another device? Paste its link code
        </label>
        <textarea
          id="choice-link-code"
          rows={2}
          placeholder="gkt-link:…"
          spellCheck={false}
          onChange={(e) => {
            const link = findLink(e.target.value);
            if (link) onLink(link);
          }}
        />
        <span className="gk-muted">
          That device makes one under Sync → Link another device.{" "}
          <button type="button" className="linkish" onClick={() => onLink()}>
            Show me the steps
          </button>
        </span>
      </div>
      <p className="sheet-lead">
        {more ? "First device to sync? Pick how every device gets the same library." : "First device to sync? Every device gets the same library through storage you own."}
      </p>
      <div className="choices">
        <Slot name="sync.choices" choose={choose} />
        <button type="button" className={more ? "choice" : "choice rec"} onClick={onBucket}>
          <span className="choice-title">
            Your own storage{more && <> <span className="tag sun">no server</span></>}
          </span>
          <span className="gk-muted">Cloudflare R2, Backblaze or any S3-compatible storage you own. Takes about 5 minutes.</span>
        </button>
      </div>
    </div>
  );
}
