import type { Capture } from "@gonnakeepthis/core";
import type { AroundId } from "@gonnakeepthis/library";
import { canEditStill, canMakeFrom, makerHref } from "../maker/href";
import { aiFact, type ReadingAi } from "../../lib/ai-core/reads-words";
import { hasPage, placeLabel, threadWord } from "../../lib/site-labels";
import { Kbd } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { type ItemAction, keyFor } from "../../ui/keymap";
import { factRows } from "../../ui/picture-card";
import { Doors } from "./Doors";
import { canCopy } from "./files";
import { Thumb } from "./Media";
import { VersionStrip } from "./Versions";

/**
 * The pane beside the grid: whatever is
 * selected, at once, for mouse and keyboard alike. A bigger view, one line of
 * facts, the doors around it and what you can do with it. Tags and notes are
 * edited in the big view (Enter). Never modal: the grid keeps the keys.
 */
export function Inspector({
  capture: c,
  reading,
  captures,
  perPage,
  pageNoun,
  live,
  readOnly,
  onOpen,
  onCopy,
  onFavourite,
  onNsfw,
  onUnkeep,
  onShowFile,
  onAround,
  onPage,
  onPickTag,
  onFold,
  onLook,
  versions,
  onVersion,
  added,
}: {
  capture: Capture;
  /** The connected AI that reads somewhere else; none: the AI fact is not drawn. */
  reading?: ReadingAi | undefined;
  captures: readonly Capture[];
  perPage: ReadonlyMap<string, number>;
  pageNoun: (key: string) => string;
  /** Plays a moving picture; off until someone chose it, so the first screen stays quick. */
  live: boolean;
  readOnly: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onFavourite: () => void;
  /** Sets or takes off the NSFW mark; none where the picture is someone else's to mark. */
  onNsfw: (() => void) | undefined;
  onUnkeep: () => void;
  onShowFile: (() => void) | undefined;
  onAround: (id: string, at?: AroundId) => void;
  onPage: (key: string) => void;
  onPickTag: (tag: string) => void;
  onFold: () => void;
  /** Look elsewhere for more like it; none: not offered here. */
  onLook?: (() => void) | undefined;
  /** Every version of this picture and the id they gather under, when there are several. */
  versions?: { all: readonly Capture[]; root: string } | undefined;
  onVersion?: (id: string) => void;
  /** On a shared shelf: "Added by ana on 3 Dec 2026". */
  added?: string | undefined;
}) {
  const title = c.ai?.meme?.name ?? c.context.postTitle;
  const facts = factRows({
    mimeType: c.media.mimeType,
    animated: c.media.animated,
    bytes: c.media.byteSize,
    ...(c.media.durationMs ? { durationMs: c.media.durationMs } : {}),
    // On a shelf, when it was added there says more than when someone first kept it.
    ...(added ? {} : { keptAt: c.createdAt }),
    uses: c.usage.count,
    ...(c.usage.lastUsedAt ? { lastUsedAt: c.usage.lastUsedAt } : {}),
  });
  const read = aiFact(c, reading);
  const key = (a: ItemAction) => keyFor("library", a);
  const make = !c.made && (canMakeFrom(c.media) || canEditStill(c.media));
  const row = (label: string, k: string | undefined, run: (() => void) | undefined, primary = false) =>
    run && (
      <li key={label}>
        <button type="button" className={primary ? "act primary" : "act"} onClick={run}>
          <span>{label}</span>
          {k && <Kbd>{k}</Kbd>}
        </button>
      </li>
    );
  return (
    <aside className="inspector" aria-label="The selected picture">
      <header>
        <span className="where">{placeLabel(c.source)}</span>
        <button type="button" className="gk-btn ghost icon" aria-label="Hide this pane" title="Hide this pane (])" onClick={onFold}>
          <Icon name="close" />
        </button>
      </header>
      <button type="button" className={c.source.nsfw ? "view nsfw" : "view"} onClick={onOpen} aria-label="Open it big">
        <Thumb capture={c} live={live} />
      </button>
      {title && <h2>{title}</h2>}
      {added && <p className="facts added-by">{added}</p>}
      <p className="facts">{facts.map(([label, value]) => (label === "Kind" ? value : `${label.toLowerCase()} ${value}`)).join(" · ")}</p>
      {read && (
        <p className="facts" data-testid="ai-fact">
          AI: {read}
        </p>
      )}
      {versions && onVersion && <VersionStrip versions={versions.all} current={c.id} root={versions.root} onPick={onVersion} />}
      <ul className="acts">
        {row("Open big", key("open"), onOpen)}
        {row("Copy", key("copy"), canCopy(c) ? onCopy : undefined, true)}
        {make && (
          <li>
            <a className="act" href={makerHref({ id: c.id })}>
              <span>{canMakeFrom(c.media) ? "Cut a GIF from it" : "Add text or crop"}</span>
            </a>
          </li>
        )}
        {row(c.user.favourite ? "Unfavourite" : "Favourite", key("favourite"), onFavourite)}
        {row("Show the file", key("file"), onShowFile)}
        {row(c.source.nsfw ? "Unmark NSFW" : "Mark NSFW", undefined, onNsfw)}
        {row("Unkeep", key("unkeep"), readOnly ? undefined : onUnkeep)}
        {row("Look elsewhere", "E", onLook)}
      </ul>
      <Doors capture={c} captures={captures} perPage={perPage} pageNoun={pageNoun} onAround={onAround} onPage={onPage} />
      {c.user.tags.length > 0 && (
        <section>
          <h3>Tags</h3>
          <ul className="tag-list">
            {c.user.tags.map((t) => (
              <li key={t}>
                <button type="button" className="gk-chip" onClick={() => onPickTag(t)}>
                  {t}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hasPage(c.source) && (
        <a className="linkish post" href={c.source.permalink} target="_blank" rel="noreferrer">
          Open the {threadWord(c.source)} on {placeLabel(c.source)} <Icon name="external" />
        </a>
      )}
    </aside>
  );
}
