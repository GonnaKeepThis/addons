import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/anton/latin.css";
import "@fontsource/anton/latin-ext.css";

import "../../ui/base.css";
import { applyTheme } from "../../ui/components";
import { initShelf } from "../library/shelf";
import { App } from "./App";
import "./style.css";
import { renderUnlessApart } from "../../ui/PrivateWindow";
import { watchUncaught } from "../../lib/problem-log";
import { installHoverCards } from "../../ui/hovercard";

installHoverCards();

// A canvas never asks for a web font, so the meme font's fallback is fetched up front (both subsets, for ă â î ș ț).
void document.fonts.load('64px "Anton"', "Aa ăâîșț").catch(() => undefined);

// Uncaught errors here go to this device's problem log (Control Center, Help).
watchUncaught("page");
applyTheme();

const root = document.getElementById("root");
// A shelf's items open from the shelf (?shelf=), like the library.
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
