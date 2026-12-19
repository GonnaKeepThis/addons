import { useRef, useState } from "react";
import { CONTROL_CENTER_PATH } from "../../lib/control-center";
import { platform } from "../../lib/platform";
import { SUPPORT_ADDRESS } from "../../lib/support";
import { TERMS } from "../../ui/copy";
import { Kbd } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";

/** The product's site: where to install it, for a friend (it sends each browser to its store). */
export const HOMEPAGE_URL = "https://gonnakeepthis.dev";
/** The policy page on the product's site. */
export const PRIVACY_URL = `${HOMEPAGE_URL}/privacy`;

/**
 * About and contact: what this is, which version, where help is and how to
 * reach a person. Opened with F1 (where the browser lets a page have it),
 * from the More menu, the popup and the Control Center's foot.
 */
export function About({ onClose, onShortcuts }: { onClose: () => void; onShortcuts: () => void }) {
  const root = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<"mail" | "link">();
  useLayer(root, { onEscape: onClose, initialFocus: closeRef });
  const cc = (hash: string) => platform().pages.open(`${CONTROL_CENTER_PATH}#${hash}`);
  const copy = (what: "mail" | "link") =>
    void navigator.clipboard.writeText(what === "mail" ? SUPPORT_ADDRESS : HOMEPAGE_URL).then(() => {
      setCopied(what);
      window.setTimeout(() => setCopied(undefined), 1600);
    });
  return (
    <div className="overlay center" {...backdropProps(onClose)}>
      <section ref={root} className="shortcuts-sheet about-sheet" role="dialog" aria-modal="true" aria-labelledby="about-title" tabIndex={-1}>
        <header className="import-head">
          <span className="sticker-icon" aria-hidden="true">
            <Icon name="info" />
          </span>
          <h2 id="about-title">About GonnaKeepThis</h2>
          <button ref={closeRef} type="button" className="gk-btn ghost icon close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>
        <p className="about-what">Keep the reaction pictures you find, and drop the right one into any reply.</p>
        <p className="about-facts gk-muted">version {platform().system.version()}</p>

        <h3 className="about-sub">Help</h3>
        <ul className="about-list">
          <li>
            <button type="button" className="about-row" onClick={onShortcuts}>
              <Icon name="keyboard" /> Keyboard shortcuts <Kbd>?</Kbd>
            </button>
          </li>
          <li>
            <button type="button" className="about-row" onClick={() => void cc("check")}>
              <Icon name="check" /> Check everything <span className="about-where">in the {TERMS.controlCenter}</span>
            </button>
          </li>
          <li>
            <button type="button" className="about-row" onClick={() => void cc("help")}>
              <Icon name="chat" /> Report a problem <span className="about-where">in the {TERMS.controlCenter}</span>
            </button>
          </li>
          <li>
            <a className="about-row" href={platform().pages.url("/welcome.html")}>
              <Icon name="play" /> Quick tour
            </a>
          </li>
        </ul>

        <h3 className="about-sub">Contact</h3>
        <div className="about-mail">
          <a href={`mailto:${SUPPORT_ADDRESS}`}>{SUPPORT_ADDRESS}</a>
          <button type="button" className="gk-btn ghost small" onClick={() => copy("mail")}>
            <Icon name={copied === "mail" ? "check" : "copy"} /> {copied === "mail" ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="gk-muted about-note">Questions, ideas, anything. For something broken, Report a problem sends what the checks found along with your words.</p>

        <h3 className="about-sub">Tell a friend</h3>
        <div className="about-mail">
          <a href={HOMEPAGE_URL} target="_blank" rel="noreferrer">
            gonnakeepthis.dev
          </a>
          <button type="button" className="gk-btn ghost small" onClick={() => copy("link")}>
            <Icon name={copied === "link" ? "check" : "share"} /> {copied === "link" ? "Copied" : "Copy the link"}
          </button>
        </div>
        <p className="gk-muted about-note">Free, for Chrome and Firefox. The site sends each browser to its store.</p>

        <footer className="about-foot">
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
            Privacy policy <Icon name="external" />
          </a>
        </footer>
      </section>
    </div>
  );
}
