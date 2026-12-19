import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { OPEN_NORMAL_MESSAGE, privateHereNow } from "../lib/private-window";
import { Logo } from "./components";

/**
 * In place of an add-on page opened in a Firefox private window, which would
 * see an empty library of its own (lib/private-window.ts).
 */
export function PrivateWindow({ compact = false }: { compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    const here = location.pathname + location.search + location.hash;
    browser.runtime
      .sendMessage({ type: OPEN_NORMAL_MESSAGE, path: here })
      .then((ok) => {
        if (ok !== true) return setFailed(true);
        if (!compact) window.close();
      })
      .catch(() => setFailed(true));
  };
  return (
    <main className={compact ? "gk-private compact" : "gk-private"}>
      {!compact && <Logo />}
      <h1 className="gk-title">Private window</h1>
      <p className="gk-prose">
        Your library is in your normal windows. In a private window Firefox gives the add-on's own pages a separate space, empty and forgotten when the window closes.
        Keep and the picker still work on the pages you visit here.
      </p>
      <button type="button" className="gk-btn primary" onClick={open}>
        Open in a normal window
      </button>
      {failed && <p className="gk-prose">Firefox didn't open it. Open the library from a normal window.</p>}
    </main>
  );
}

/**
 * Renders the page, or, in a Firefox private window whose pages cannot see
 * the library, the line above. `compact` for the popup and the sidebar.
 */
export function renderUnlessApart(root: HTMLElement, render: () => void, compact = false): void {
  void privateHereNow()
    .catch(() => "normal" as const)
    .then((here) => {
      if (here !== "apart") return render();
      createRoot(root).render(
        <StrictMode>
          <PrivateWindow compact={compact} />
        </StrictMode>,
      );
    });
}
