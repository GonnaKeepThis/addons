import { type AiSettings, isEnrichedBy } from "@gonnakeepthis/ai";
import type { Capture } from "@gonnakeepthis/core";
import { useEffect, useMemo, useState } from "react";
import { type SourceRow, sourceRows, unreadFrom } from "../../lib/ai-core/reads";
import { aboutCost, readsLine } from "../../lib/ai-core/reads-words";
import { providerOf, readingAiHere } from "../../lib/ai-features";
import { extraAiHere } from "../../lib/extra-ai";
import { aiWatch, loadAiSettings, setReads } from "../../lib/ai-settings";
import type { EnrichRequest, EnrichResponse } from "../../lib/messages";
import { platform } from "../../lib/platform";
import { getStorage } from "../../lib/storage";
import { OnOff, Row, StatusLine } from "../../ui/components";

const keeps = (n: number) => `${n.toLocaleString()} ${n === 1 ? "keep" : "keeps"}`;

/**
 * Which keeps the connected AI reads: one line that says it, and behind
 * Change the list of sources, each with its count and a switch. The list
 * builds itself from the library; nobody types an address. Drawn only while
 * an AI that is somewhere else is connected.
 */
export function ReadsFrom({ perItem, shareFor }: { perItem: number | undefined; /** On the extras' connection: what reading n keeps takes, in its words, never dollars. */ shareFor?: ((n: number) => string | undefined) | undefined }) {
  const [settings, setSettings] = useState<AiSettings>();
  const [name, setName] = useState<string>();
  const [captures, setCaptures] = useState<Capture[]>();
  const [open, setOpen] = useState(false);
  /** A source just switched on that holds keeps not read yet: the estimate, and the tap. */
  const [offer, setOffer] = useState<{ row: SourceRow; ids: string[] }>();
  const [queued, setQueued] = useState<{ name: string; count: number }>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let gone = false;
    const read = async () => {
      const s = await loadAiSettings();
      const ai = await readingAiHere(s);
      if (gone) return;
      setSettings(s);
      setName(ai?.name);
    };
    void read();
    void getStorage()
      .listCaptures()
      .then((all) => !gone && setCaptures(all))
      .catch(() => !gone && setCaptures([]));
    const stop = platform().storage.watch(aiWatch(), () => void read());
    return () => {
      gone = true;
      stop();
    };
  }, []);

  const rows = useMemo(() => (settings && captures ? sourceRows(captures, settings.reads) : []), [settings, captures]);
  if (!settings || !name || !captures) return null;

  const marked = captures.filter((c) => c.user.notForAi).length;
  const notRead = rows.filter((r) => !r.on).reduce((n, r) => n + r.count, 0);

  const flip = async (row: SourceRow, on: boolean) => {
    setQueued(undefined);
    setProblem(undefined);
    const next = await setReads(row.id, on);
    setSettings(next);
    if (!on) return setOffer(undefined);
    const provider = providerOf(next, { extra: await extraAiHere().catch(() => undefined) });
    const ids = provider ? unreadFrom(captures, row.id, (c) => isEnrichedBy(c, provider)).map((c) => c.id) : [];
    setOffer(ids.length ? { row, ids } : undefined);
  };

  const readThem = async () => {
    if (!offer) return;
    const response = await platform()
      .messages.send<EnrichResponse>({ type: "gonnakeepthis/enrich", ids: offer.ids } satisfies EnrichRequest)
      .catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) }));
    if (response.ok) setQueued({ name: offer.row.name, count: response.queued });
    else setProblem(response.error);
    setOffer(undefined);
  };

  const share = offer && shareFor ? shareFor(offer.ids.length) : undefined;
  const cost = offer && !shareFor ? aboutCost(perItem === undefined ? undefined : perItem * offer.ids.length) : undefined;
  return (
    <section className="reads" data-testid="reads-from" aria-label="Which keeps are read">
      <div className="reads-line">
        <span>
          <StatusLine text={readsLine(rows)} />
        </span>
        <button type="button" className="linkish" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Done" : "Change"}
        </button>
      </div>
      {!open && notRead > 0 && <p className="gk-muted small reads-note">{keeps(notRead)} from sources that are off are not read.</p>}
      {open && (
        <div className="reads-list">
          <p className="gk-muted small">A site shows up here once you keep from it, switched off. Pictures you make follow the keep they were made from.</p>
          {rows.map((row) => (
            <Row
              key={row.id}
              title={row.name}
              line={keeps(row.count)}
              control={<OnOff on={row.on} label={`${name} reads keeps from ${row.name}`} onChange={(on) => void flip(row, on)} />}
            />
          ))}
        </div>
      )}
      {offer && (
        <div className="reads-offer" role="group" aria-label={`Read ${keeps(offer.ids.length)} from ${offer.row.name}?`}>
          <p>
            <b>
              Read {keeps(offer.ids.length)} from {offer.row.name}?
            </b>{" "}
            {name} reads each one once.{share ? ` ${share[0]!.toUpperCase()}${share.slice(1)}.` : cost ? ` ${cost[0]!.toUpperCase()}${cost.slice(1)} on your key.` : ""} New keeps from there are read from now on either way.
          </p>
          <div className="sheet-actions">
            <button type="button" className="gk-btn" onClick={() => setOffer(undefined)}>
              Only new ones
            </button>
            <button type="button" className="gk-btn primary" onClick={() => void readThem()}>
              Read them
            </button>
          </div>
        </div>
      )}
      {queued && (
        <p className="ok-line" role="status">
          Queued {keeps(queued.count)} from {queued.name}. They are read in the background.
        </p>
      )}
      {problem && (
        <p className="error" role="status">
          {problem}
        </p>
      )}
      {marked > 0 && (
        <p className="reads-marked">
          <b>Not for AI</b> <span className="gk-fact">· {keeps(marked)}</span>
          <span className="gk-muted"> Keeps you marked yourself. No source switch changes them.</span>{" "}
          <a href={browser.runtime.getURL("/library.html?ai=marked")} target="_blank" rel="noreferrer">
            Show them
          </a>
        </p>
      )}
    </section>
  );
}
