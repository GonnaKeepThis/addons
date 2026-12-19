import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "../../ui/base.css";
import { applyTheme } from "../../ui/components";
import "./style.css";
import { initShelf } from "./shelf";
import { installEnterSubmits } from "../../ui/enter";
import { installHoverCards } from "../../ui/hovercard";
import { renderUnlessApart } from "../../ui/PrivateWindow";
import { watchUncaught } from "../../lib/problem-log";

installEnterSubmits();
installHoverCards();

// Uncaught errors here go to this device's problem log (Control Center, Help).
watchUncaught("page");
applyTheme();

const root = document.getElementById("root");
// Which library to show (the user's or a shelf's) is read before the first render.
// In a Firefox private window the page cannot see the library: it says so instead (ui/PrivateWindow.tsx).
if (root) {
  renderUnlessApart(root, () =>
    void initShelf().then(() =>
      createRoot(root).render(
        <StrictMode>
          <App />
        </StrictMode>,
      ),
    ),
  );
}
