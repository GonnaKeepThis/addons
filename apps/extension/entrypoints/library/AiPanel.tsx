import { formatDate } from "../../ui/time";
import { isKymPage, MEME_GUESS_THRESHOLD, memeReference } from "@gonnakeepthis/ai";
import type { Capture } from "@gonnakeepthis/core";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "../../ui/icons";
import { Leaves, OnOff } from "../../ui/components";
import { aiLine, type ReadingAi } from "../../lib/ai-core/reads-words";
import { readingAiHere } from "../../lib/ai-features";
import { loadAiSettings } from "../../lib/ai-settings";
import type { EnrichRequest, EnrichResponse, EnrichStatusRequest, EnrichStatusResponse } from "../../lib/messages";

interface Props {
  capture: Capture;
  /** Sets or lifts the person's "not for AI" on this keep. Absent where the keep cannot be changed. */
  onMark?: (notForAi: boolean) => void;
  /** Re-read the library after a job finishes. */
  onReload: () => Promise<void>;
  onNotice: (message: string) => void;
  /** Clicking an intent or tag filters the library by it. */
  onPickTag?: (tag: string) => void;
}

type JobState = EnrichStatusResponse["jobs"][number] | undefined;

/** A failure that is the model maker declining the picture, not a fault: said in ink, with the way on. */
const refused = (job: NonNullable<JobState>): boolean => /^\[ai-refused\]|declined/i.test(job.detail ?? job.lastError ?? "");

const status = (): Promise<EnrichStatusResponse> =>
  browser.runtime.sendMessage({ type: "gonnakeepthis/enrich-status" } satisfies EnrichStatusRequest);

/** AI output for one item: what it's for, what it says, which meme it is. */
export function AiPanel({ capture, onMark, onReload, onNotice, onPickTag }: Props) {
  const [configured, setConfigured] = useState<boolean>();
  const [job, setJob] = useState<JobState>();
  /** The connected AI that reads somewhere else; none: nothing about reading is said here. */
  const [reading, setReading] = useState<ReadingAi>();

  const refresh = useCallback(async () => {
    setReading(await loadAiSettings().then(readingAiHere).catch(() => undefined));
    const s = await status().catch(() => undefined);
    if (!s) return undefined;
    setConfigured(s.configured);
    const mine = s.jobs.find((j) => j.id === capture.id);
    setJob(mine);
    return mine;
  }, [capture.id]);

  useEffect(() => {
    void refresh();
    // Back from connecting an AI in Settings: show the panel as it is now.
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // While a job is pending, poll; reload the record when it disappears (done).
  const pending = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(async () => {
      const mine = await refresh();
      if (!mine) await onReload();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [pending, refresh, onReload]);

  const enrich = async () => {
    const response: EnrichResponse = await browser.runtime.sendMessage({
      type: "gonnakeepthis/enrich",
      ids: [capture.id],
      // A new keep waiting for its thread's replies is read now when asked for.
      force: !!capture.ai || job?.status === "later",
      // The press is for this one keep: the yes for a source that is off.
      asked: true,
    } satisfies EnrichRequest);
    if (!response.ok) onNotice(response.error);
    await refresh();
  };

  const ai = capture.ai;
  const said = aiLine(capture, reading);
  const marked = capture.user.notForAi === true;
  /** From a source that is off (or a closed place): read only on this press, and the line under the button says what leaves. */
  const onPress = !!said && !said.verdict.read && !marked;
  const button = marked && reading ? null : configured ? (
    <button type="button" className={ai ? "gk-btn small ghost" : "gk-btn small lime"} disabled={pending} onClick={() => void enrich()}>
      <Icon name="sparkle" /> {pending ? "Thinking…" : ai ? "Ask again" : onPress ? "Ask AI about this one" : "Ask AI"}
    </button>
  ) : configured === false && !ai ? (
    <button type="button" className="gk-btn small" onClick={() => void browser.tabs.create({ url: browser.runtime.getURL("/options.html#connect-ai") })}>
      <Icon name="sparkle" /> Set up AI
    </button>
  ) : null;
  const guess = ai?.meme ? ai.meme.confidence < MEME_GUESS_THRESHOLD : false;

  return (
    <section className={pending ? "what pending" : "what"} aria-busy={pending}>
      <div className="what-head">
        <h3>What is this?</h3>
        {button}
      </div>
      {job?.status === "failed" &&
        (refused(job) ? (
          // Declined under the model maker's own rules: asking again won't change it, so the way on is the person's own words.
          <p className="ai-refused" title={job.detail} data-testid="ai-refused">
            {job.lastError}{" "}
            <button type="button" className="linkish" onClick={() => document.querySelector<HTMLInputElement>('input[aria-label="Add tags"]')?.focus()}>
              Add tags yourself
            </button>
          </p>
        ) : (
          <p className="error" title={job.detail}>
            {job.lastError ?? "Something went wrong while this was read."}
          </p>
        ))}
      {ai ? (
        <>
          {ai.meme && (
            <div className="meme-id">
              <span className="gk-eyebrow">{guess ? "Might be" : "It’s"}</span>
              <p className="meme-name">{ai.meme.name}</p>
              <span
                className="confidence"
                role="meter"
                aria-label="How sure the AI is"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(ai.meme.confidence * 100)}
                title={`${Math.round(ai.meme.confidence * 100)}% sure`}
              >
                <span style={{ width: `${Math.round(ai.meme.confidence * 100)}%` }} />
              </span>
              <MemeLink name={ai.meme.name} stored={ai.meme.referenceUrl} />
            </div>
          )}
          {ai.description && <p className="description">{ai.description}</p>}
          {ai.intents.length > 0 && (
            <div className="ai-row">
              <span className="gk-eyebrow">Post it when</span>
              {ai.intents.map((i) => (
                <button key={i} type="button" className="gk-chip ai" onClick={() => onPickTag?.(i)}>
                  {i}
                </button>
              ))}
            </div>
          )}
          {ai.tags.length > 0 && (
            <div className="ai-row">
              {ai.tags.map((t) => (
                <button key={t} type="button" className="gk-chip" onClick={() => onPickTag?.(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {ai.imageText && (
            <details>
              <summary className="gk-muted">Text in the image</summary>
              <p className="image-text">{ai.imageText}</p>
            </details>
          )}
          {!said && (
            <p className="gk-muted small" title={`${ai.model} · prompt ${ai.promptVersion}`}>
              Read by AI on {formatDate(ai.enrichedAt)}
            </p>
          )}
        </>
      ) : pending ? (
        <p className="gk-muted">Reading the picture{onPress ? "" : " and the thread around it"}…</p>
      ) : said ? null : (
        <p className="gk-muted">
          {configured === false
            ? "Bring an AI key and it will name the meme, read its text and suggest when to post it."
            : "Not identified yet. AI can name the meme, read its text and suggest when to post it."}
        </p>
      )}
      {said && reading && (
        <div className="ai-reads" data-testid="ai-reads">
          <p className="ai-said" {...(ai ? { title: `${ai.model} · prompt ${ai.promptVersion}` } : {})}>
            {said.text}
          </p>
          {onPress && !pending && <Leaves to={reading.name}>this picture, when you click.</Leaves>}
          {onMark && (
            <div className="ai-mark">
              <span>Not for AI</span>
              <OnOff on={marked} label="Not for AI" onChange={onMark} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * A checked KnowYourMeme page when the bundled index knows the name, so items
 * tagged before the index existed get one too; otherwise a search, said so.
 */
function MemeLink({ name, stored }: { name: string; stored: string | undefined }) {
  const ref = isKymPage(stored) ? { url: stored!, verified: true } : memeReference(name);
  return ref.verified ? (
    <a className="lore" href={ref.url} target="_blank" rel="noreferrer" title="KnowYourMeme page, matched through Wikidata">
      Learn the lore <Icon name="external" />
    </a>
  ) : (
    <a className="lore search" href={ref.url} target="_blank" rel="noreferrer">
      Search KnowYourMeme <Icon name="external" />
    </a>
  );
}
