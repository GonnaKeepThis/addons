import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../ui/base.css";
import "../../ui/finder.css";
import { applyTheme } from "../../ui/components";
import { Finder } from "../../ui/Finder";
import { ReadsHere } from "../../ui/ReadsHere";
import { ThreadHere } from "../../ui/ThreadHere";
import { VideoHere } from "../../ui/VideoHere";
import { installEnterSubmits } from "../../ui/enter";
import { installHoverCards } from "../../ui/hovercard";
import { Slot } from "../../ui/Slot";
import { renderUnlessApart } from "../../ui/PrivateWindow";
import { watchUncaught } from "../../lib/problem-log";

installEnterSubmits();
installHoverCards();

// Uncaught errors here go to this device's problem log (Control Center, Help).
watchUncaught("page");
applyTheme();
const root = document.getElementById("root");
if (root)
  renderUnlessApart(
    root,
    () =>
      createRoot(root).render(
        <StrictMode>
          <Slot name="popup.top" />
          <ThreadHere />
          <ReadsHere />
          <VideoHere />
          <Finder mode="popup" />
        </StrictMode>,
      ),
    true,
  );
