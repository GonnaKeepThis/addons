import { extras } from "#gk-extras";
import { useEffect, useMemo, useState } from "react";
import type { ReportSent } from "../../lib/extras/types";
import type { NoticedProblem } from "../../lib/problem-log";
import { type CheckLine, reportContext, type ReportFacts, reportText } from "../../lib/report";
import { reportMail, SUPPORT_ADDRESS } from "../../lib/support";


type State = { state: "idle" } | { state: "sending" } | { state: "sent"; line: string } | { state: "failed"; why: string } | { state: "copied" };


/**
 * Report a problem: the person's words, and what helps find the cause, as one
 * text they read before it goes. The add-on sends nothing itself: Copy report
 * puts it on the clipboard, Email it opens the person's mail app with it
 * written out (or, when it is too long for a mail link, copies it and the
 * mail asks for a paste), and the person sends it. A build's extras may send it instead
 * (HelpExtras.sendReport), on Send.
 */
export function ReportProblem({ checks }: { checks?: { at: Date; lines: CheckLine[] } | undefined }) {
  const send = extras.help?.sendReport;
  const [words, setWords] = useState("");
  const [contact, setContact] = useState("");
  const [ctx, setCtx] = useState<{ facts: ReportFacts; secrets: Array<[string, string]>; problems: NoticedProblem[] }>();
  const [state, setState] = useState<State>({ state: "idle" });
  useEffect(() => void reportContext().then(setCtx), []);
  const text = useMemo(() => (ctx ? reportText({ words, facts: ctx.facts, checks, problems: ctx.problems, secrets: ctx.secrets }) : ""), [words, ctx, checks]);
  const ready = !!ctx && words.trim().length > 0;
  const mail = useMemo(() => reportMail(text), [text]);

  const sendIt = () => {
    if (!ctx || !send) return;
    setState({ state: "sending" });
    // Called inside the click: whatever it asks the browser for, it asks first.
    void send({ text, words, contact: contact.trim(), version: ctx.facts.version, browser: ctx.facts.browser })
      .catch((): ReportSent => ({ ok: false, why: "It couldn't be sent." }))
      .then((sent) => {
        setState(sent.ok ? { state: "sent", line: sent.line } : { state: "failed", why: sent.why });
        if (sent.ok) setWords("");
      });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState({ state: "copied" });
    } catch {
      setState({ state: "failed", why: "Copying was refused. Select the text under What goes with it and copy it by hand." });
    }
  };

  return (
    <section className="report" aria-labelledby="report">
      <h3 className="cc-sub" id="report">
        Report a problem
      </h3>
      <p className="report-intro">
        {send
          ? "Something broke or got in your way? Say what happened. Nothing is sent until you press Send, and then only what you see below."
          : `Something broke or got in your way? Say what happened, then send it to ${SUPPORT_ADDRESS} from your own mail. The add-on sends nothing itself.`}
      </p>
      <label className="report-label" htmlFor="report-words">
        What happened?
      </label>
      <textarea
        id="report-words"
        className="report-words"
        rows={4}
        maxLength={4000}
        placeholder="What you did, what you expected, what happened instead."
        value={words}
        onChange={(e) => {
          setWords(e.target.value);
          if (state.state !== "sending") setState({ state: "idle" });
        }}
      />
      {send && (
        <label className="report-label report-contact">
          <span>
            Your email, if you'd like an answer <span className="gk-muted">(optional)</span>
          </span>
          <input type="email" autoComplete="email" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} />
        </label>
      )}
      <details className="report-in">
        <summary>What goes with it</summary>
        <p>
          Version, browser, the check above and the problems this device noticed. Never pictures, titles, page addresses, folder names or keys.
          {send ? " Your email goes only if you wrote it above." : ""}
        </p>
        <pre className="report-text">{text}</pre>
      </details>
      <div className="report-actions">
        {send ? (
          <>
            <button type="button" className="gk-btn primary" disabled={!ready || state.state === "sending"} onClick={sendIt}>
              {state.state === "sending" ? "Sending…" : "Send"}
            </button>
            <button type="button" className="gk-btn" disabled={!ctx} onClick={() => void copy()}>
              Copy
            </button>
          </>
        ) : (
          <>
            <button type="button" className="gk-btn primary" disabled={!ready} onClick={() => void copy()}>
              Copy report
            </button>
            {ready ? (
              <a className="gk-btn" href={mail.href} target="_blank" rel="noreferrer" onClick={mail.whole ? undefined : () => void copy()}>
                Email it
              </a>
            ) : (
              <button type="button" className="gk-btn" disabled>
                Email it
              </button>
            )}
          </>
        )}
        <span className={state.state === "failed" ? "report-status warn" : "report-status"} role="status">
          {state.state === "sent"
            ? state.line
            : state.state === "copied"
              ? `Copied. Paste it in a mail to ${SUPPORT_ADDRESS}.`
              : state.state === "failed"
                ? send
                  ? `${state.why} Nothing was sent; try again later.`
                  : state.why
                : !words.trim()
                  ? send
                    ? "Write what happened to send it."
                    : "Write what happened first."
                  : ""}
        </span>
      </div>
    </section>
  );
}
