import { KeepACopyButton } from "./KeepACopy";
import type { ReactNode } from "react";
import { platform } from "../lib/platform";
import { Menu } from "./components";
import { useFirstSteps } from "./first-steps";
import { Icon } from "./icons";
import { PickerShortcut } from "./PickerShortcut";
import { ENTER_SENDS } from "./copy";

const REDDIT = "https://www.reddit.com/r/reactiongifs/";
const open = (url: string) => void platform().pages.open(url);

/** "First steps 2/3" in the library's header: a ring that goes away when all three are done, or when hidden. */
export function SetupRing() {
  const { steps, hidden, hide } = useFirstSteps();
  if (!steps || hidden || steps.done === steps.total) return null;
  const turn = steps.done / steps.total;
  return (
    <Menu
      label={`First steps: ${steps.done} of ${steps.total} done`}
      className="gk-btn ghost small setup-ring"
      head={<b>First steps</b>}
      trigger={
        <>
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke="var(--gk-ink)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={`${turn * 50.3} 50.3`}
              transform="rotate(-90 10 10)"
            />
          </svg>
          <span>
            <span className="words">First steps </span>
            {steps.done}/{steps.total}
          </span>
        </>
      }
      entries={[
        { label: "Keep a picture on Reddit", icon: steps.kept ? "check" : "star", hint: steps.kept ? "done" : undefined, run: () => open(REDDIT) },
        { label: "Send one with the picker", icon: steps.sent ? "check" : "keyboard", hint: steps.sent ? "done" : undefined, run: () => open("/welcome.html#first-steps") },
        { label: "Keep a copy (optional)", icon: steps.safe ? "check" : "folder", hint: steps.safe ? "done" : undefined, run: () => open("/options.html#folder") },
        "-",
        { label: "Hide this", icon: "close", run: hide },
      ]}
    />
  );
}

/** The welcome page's checklist: ticks itself as each step is actually done. */
export function FirstStepsList() {
  const { steps, pinned } = useFirstSteps();
  if (!steps) return null;
  return (
    <section className="first-steps" id="first-steps" aria-labelledby="first-steps-title">
      <h2 id="first-steps-title">
        Your first three <span className="gk-muted">{steps.done === steps.total ? "· all done" : `· ${steps.done} of ${steps.total} done`}</span>
      </h2>
      <ol>
        <Step done={steps.kept} title="Keep a picture">
          Hover a picture or GIF on Reddit and press <span className="keep-chip">Keep</span>.{" "}
          {!steps.kept && (
            <a href={REDDIT} target="_blank" rel="noreferrer">
              Open r/reactiongifs <Icon name="external" />
            </a>
          )}
        </Step>
        <Step done={steps.sent} title="Send one with the picker">
          Click into any reply box, press <PickerShortcut />, type what the picture says or what you're answering, and press{" "}
          <kbd className="gk-kbd">↵</kbd>. {ENTER_SENDS}
        </Step>
        <Step done={steps.safe} title="Keep a copy" optional>
          Your library lives only on this device, and removing the extension erases it. A copy in Downloads/GonnaKeepThis keeps every
          picture with its tags, and brings them back on any computer.{" "}
          {!steps.safe && (
            <>
              <KeepACopyButton />{" "}
              <a href={platform().pages.url("/options.html#sync")}>Or sync to storage you own</a>
            </>
          )}
        </Step>
      </ol>
      {pinned === false && (
        <p className="pin-tip">
          <Icon name="bolt" /> Pin GonnaKeepThis to the toolbar: click the puzzle piece next to the address bar, then the
          pin next to GonnaKeepThis. One click then opens your library on any page.
        </p>
      )}
    </section>
  );
}

function Step({ done, title, optional, children }: { done: boolean; title: string; optional?: boolean; children: ReactNode }) {
  return (
    <li className={done ? "done" : undefined}>
      <span className="tick" aria-hidden="true">
        {done ? <Icon name="check" /> : null}
      </span>
      <div>
        <b>
          {title}
          {optional && <span className="gk-muted"> · optional</span>}
          {done && <span className="gk-visually-hidden"> (done)</span>}
        </b>
        <p>{children}</p>
      </div>
    </li>
  );
}
