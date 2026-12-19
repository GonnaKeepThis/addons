import { canEditStill, canMakeFrom, makerHref } from "../maker/href";
import type { Capture } from "@gonnakeepthis/core";
import { formatDate, timeAgo } from "../../ui/time";
import { addTags, parseTags, removeTag, withFavourite, withNotForAi, withNotes, withNsfw, withUse } from "@gonnakeepthis/library";
import { type CSSProperties, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { shelfStorage } from "./shelf";
import { authorLabel, hasPage, placeLabel, threadWord } from "../../lib/site-labels";
import { fileForUse } from "./use-file";
import { loadMedia, mayHaveBetter } from "@gonnakeepthis/core";
import { FIND_ORIGINALS_MESSAGE, type FindOriginalsRequest } from "../../lib/messages";
import type { FindReport } from "../../lib/originals";
import { canCopy, copyImage, downloadBlob, downloadName } from "./files";
import { AiPanel } from "./AiPanel";
import { endDrag, fillDrag, prepareDrag } from "./drag-out";
import { Media, Thumb } from "./Media";
import { VersionStrip } from "./Versions";
import { Icon } from "../../ui/icons";
import { backdropProps, isTyping, useLayer } from "../../ui/layers";
import { useFolderFile } from "./folder-file";
import { actionFor, type ItemAction } from "../../ui/keymap";
import { Stamp } from "../../ui/components";
import { TERMS } from "../../ui/copy";
import { accessionLabel } from "./accession";
import { Doors } from "./Doors";
import { youtubeId } from "../../lib/video-take";
import type { AroundId } from "@gonnakeepthis/library";

interface Props {
  capture: Capture;
  knownTags: string[];
  /** Applies a change to the stored copy of item `id`, whatever it holds by then. */
  onChange: (id: string, change: (current: Capture) => Capture, use?: { from: "detail"; action: "copied" | "downloaded" | "dragged" }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
  onNotice: (message: string) => void;
  onReload: () => Promise<void>;
  /** Other saved files of the same picture (perceptual-hash neighbours). */
  variants?: Capture[];
  /** Every version of this picture (the original and what was made from it) and the id they gather under. */
  versions?: { all: readonly Capture[]; root: string } | undefined;
  onSelect?: (id: string) => void;
  /** Everything else kept from the same post or page, or cut from the same video. */
  samePage?: { items: Capture[]; key: string | undefined; noun: string };
  onShowPage?: (key: string) => void;
  onPickTag?: (tag: string) => void;
  /** The neighbours in the current results, for ← and →. */
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  /** Where this item sits in the current results. */
  position?: { index: number; total: number } | undefined;
  /** Where focus goes when the panel closes. */
  returnFocus?: () => HTMLElement | null | undefined;
  /** In the personal library, with shelves others write to: where "Add to" can send it. */
  shelfTargets?: Array<{ id: string; name: string }>;
  onAddToShelf?: (id: string, shelfId: string) => void;
  /** On a shelf: copies the item into the personal library. */
  onKeepInLibrary?: (id: string) => void;
  /** A read-only shelf: tags and the item itself are someone else's; favourite, notes and Keep still work. */
  readOnly?: boolean;
  /** On a shared shelf: "added by ana · 3 Dec", and when, which the KEPT stamp line then shows. */
  added?: string | undefined;
  addedAt?: string | undefined;
  /** The doors around it (Doors.tsx): the whole library, its page counts, and what a door does. */
  around?: { captures: readonly Capture[]; perPage: ReadonlyMap<string, number>; pageNoun: (key: string) => string; go: (id: string, at?: AroundId) => void };
}

export function Detail({
  capture,
  knownTags,
  onChange,
  onDelete,
  onClose,
  onNotice,
  onReload,
  onPickTag,
  variants = [],
  versions,
  onSelect,
  samePage,
  onShowPage,
  onPrev,
  onNext,
  position,
  returnFocus,
  shelfTargets = [],
  onAddToShelf,
  added,
  addedAt,
  onKeepInLibrary,
  readOnly = false,
  around,
}: Props) {
  const [tagInput, setTagInput] = useState("");
  // Opening an NSFW picture big still shows it blurred while the switch is off; one click shows this one.
  const [shown, setShown] = useState<string | undefined>();
  const veiled = capture.source.nsfw && shown !== capture.id;
  const [notes, setNotes] = useState(capture.user.notes ?? "");
  const listId = useId();
  const titleId = useId();
  const rootRef = useRef<HTMLElement>(null);
  useLayer(rootRef, { onEscape: onClose, ...(returnFocus ? { returnFocus } : {}) });

  // Unsaved notes are kept when the panel closes or switches item without a blur (Escape).
  const pending = useRef({ capture, notes });
  pending.current = { capture, notes };
  useEffect(() => {
    setNotes(capture.user.notes ?? "");
    setTagInput("");
    return () => {
      const { capture: c, notes: n } = pending.current;
      if (n.trim() !== (c.user.notes ?? "")) void onChange(c.id, (x) => withNotes(x, n));
    };
  }, [capture.id]);

  const commitTags = () => {
    const parsed = parseTags(tagInput);
    setTagInput("");
    if (parsed.length) void onChange(capture.id, (c) => addTags(c, parsed));
  };

  const onKeepFile = async () => {
    const loaded = await loadMedia(shelfStorage(), capture, { keep: true });
    if (!loaded.ok) return onNotice(loaded.error);
    onNotice(loaded.verified ? "Kept. The file is in your library now." : "The post now serves a different file, so nothing was kept.");
    await onReload();
  };

  const [looking, setLooking] = useState(false);
  const lookForOriginal = async () => {
    setLooking(true);
    try {
      const request: FindOriginalsRequest = { type: FIND_ORIGINALS_MESSAGE, ids: [capture.id], force: true };
      const report = (await browser.runtime.sendMessage(request)) as FindReport | undefined;
      const item = report?.items[0];
      if (item?.status === "replaced") onNotice(`Found the original at ${new URL(item.url).hostname} and swapped it in.`);
      else onNotice(item ? `Kept this copy: ${item.why}.` : "Could not look right now.");
      await onReload();
    } finally {
      setLooking(false);
    }
  };

  // A failed fetch of a link-only item may have marked its source gone; reload to show that.
  const failed = async (error: string) => {
    onNotice(error);
    await onReload();
  };

  const onCopy = async () => {
    const got = await fileForUse(capture);
    if ("error" in got) return failed(got.error);
    try {
      await copyImage(got.file);
      await onChange(capture.id, (c) => withUse(c), { from: "detail", action: "copied" });
      onNotice("Copied. Paste it anywhere.");
    } catch (err) {
      onNotice(`Copy failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const onDownload = async () => {
    const got = await fileForUse(capture);
    if ("error" in got) return failed(got.error);
    downloadBlob(got.file, downloadName(capture));
    await onChange(capture.id, (c) => withUse(c), { from: "detail", action: "downloaded" });
  };

  const folderFile = useFolderFile(capture.contentHash);

  const { source, context, media } = capture;
  /** The clipboard only takes a still, so copying one of these loses the motion. */
  const moving = media.animated || media.mimeType.startsWith("video/");

  const where = placeLabel(source);

  // Keys act on the item unless the user is typing or using the player (ui/keymap.ts).
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || isTyping(e)) return;
    if (e.target instanceof HTMLMediaElement) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const step = plain ? { ArrowLeft: onPrev, ArrowRight: onNext }[e.key] : undefined;
    const run: Partial<Record<ItemAction, (() => void) | undefined>> = {
      copy: canCopy(capture) ? () => void onCopy() : undefined,
      download: () => void onDownload(),
      favourite: () => void onChange(capture.id, (c) => withFavourite(c, !c.user.favourite)),
      file: folderFile?.show,
      unkeep: readOnly ? undefined : () => void onDelete(capture.id),
      around: around ? () => around.go(capture.id) : undefined,
    };
    const action = actionFor("detail", e);
    const go = step ?? (action && run[action]);
    if (!go) return;
    e.preventDefault();
    go();
  };

  return (
    <div className="overlay peek-layer" {...backdropProps(onClose)}>
      <aside
        ref={rootRef}
        className="detail peek"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKey}
      >
        <div
          className={veiled ? "stage peek-stage nsfw" : "stage peek-stage"}
          // A small picture is drawn up to twice its size, so a 120 px reaction isn't a stamp on a wall.
          style={capture.media.width && capture.media.height ? ({ "--natural-w": `${capture.media.width}px` } as CSSProperties) : undefined}
          // Drag the picture out to drop the whole file, animation included, into a chat, Finder or another app.
          draggable={!veiled}
          onPointerEnter={() => prepareDrag(capture)}
          onPointerDown={() => prepareDrag(capture)}
          onDragStart={(e) => {
            if (fillDrag(e.dataTransfer, capture) === "none") {
              e.preventDefault();
              onNotice("Still reading that one. Try the drag again.");
            }
          }}
          onDragEnd={(e) => {
            endDrag();
            if (e.dataTransfer.dropEffect !== "none") void onChange(capture.id, (c) => withUse(c), { from: "detail", action: "dragged" });
          }}
          title={moving ? "Drag it out to share it moving" : "Drag it out to share it"}
        >
          {capture.media.stored === "link" ? <Thumb capture={capture} live /> : <Media capture={capture} controls />}
          {veiled && (
            <button type="button" className="gk-btn veil" onClick={() => setShown(capture.id)}>
              NSFW · Show it
            </button>
          )}
        </div>
        <div className="peek-side">
        <header className="detail-head">
          <span className="gk-eyebrow" id={titleId}>
            {where}
          </span>
          <span className="detail-nav">
            {position && position.total > 1 && (
              <span className="gk-muted small position" aria-live="polite">
                {position.index + 1} of {position.total}
              </span>
            )}
            {(onPrev || onNext) && (
              <>
                <button
                  type="button"
                  className="gk-btn ghost icon"
                  onClick={onPrev}
                  disabled={!onPrev}
                  aria-label="Previous"
                  title="Previous (←)"
                >
                  <Icon name="left" />
                </button>
                <button type="button" className="gk-btn ghost icon" onClick={onNext} disabled={!onNext} aria-label="Next" title="Next (→)">
                  <Icon name="right" />
                </button>
              </>
            )}
            <button type="button" className="gk-btn ghost icon close" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <Icon name="close" />
            </button>
          </span>
        </header>
        <p className="entry">
          <Stamp>{TERMS.kept}</Stamp>
          <span className="entry-facts">
            {`${accessionLabel(capture.contentHash)} · `}
            {formatDate(addedAt ?? capture.createdAt)}
            {media.width && media.height ? ` · ${media.width} × ${media.height}` : ""}
          </span>
        </p>
        {added && <p className="entry-facts added-by">{added}</p>}
        {capture.media.stored === "link" && (
          <p className="muted small link-only">
            {capture.media.sourceGoneAt
              ? "Link only, and the original is gone from where it was posted. The thumbnail is all that is left here."
              : "Link only: the original is fetched from the post when you copy or download it."}{" "}
            {!capture.media.sourceGoneAt && (
              <button type="button" className="gk-btn small" onClick={() => void onKeepFile()}>
                Keep the file
              </button>
            )}
          </p>
        )}

        {versions && onSelect && <VersionStrip versions={versions.all} current={capture.id} root={versions.root} onPick={onSelect} />}

        <div className="action-bar">
          {canCopy(capture) && (
            <button type="button" className="gk-btn primary" onClick={() => void onCopy()} title="Copy (C)">
              <Icon name="copy" /> Copy
            </button>
          )}
          <button type="button" className="gk-btn" onClick={() => void onDownload()} title="Download (D)">
            <Icon name="download" /> Download
          </button>
          {capture.made?.fromId && capture.made.recipe.format === "image" ? (
            <a className="gk-btn" href={makerHref({ edit: capture.id })} title="Open the picture it was made from, with your text and stickers as you left them">
              <Icon name="text" /> Edit again
            </a>
          ) : capture.made?.fromId ? (
            <a className="gk-btn" href={makerHref({ edit: capture.id })} title="Open the video it was cut from, with the same settings">
              <Icon name="scissors" /> Edit again
            </a>
          ) : capture.made && youtubeId(capture.source.permalink) ? (
            <a className="gk-btn" href={capture.source.permalink} target="_blank" rel="noreferrer" title="Open the video at this moment, to cut or keep from it again">
              <Icon name="scissors" /> {capture.made.recipe.format === "image" ? "Back to the video" : "Cut again"}
            </a>
          ) : (
            !capture.made &&
            (canMakeFrom(capture.media) ? (
              <a className="gk-btn" href={makerHref({ id: capture.id })} title="Cut a GIF out of this">
                <Icon name="scissors" /> Make
              </a>
            ) : (
              canEditStill(capture.media) && (
                <a className="gk-btn" href={makerHref({ id: capture.id })} title="Add text and stickers, or crop it, in Make">
                  <Icon name="text" /> Edit
                </a>
              )
            ))
          )}
          {folderFile && (
            <button type="button" className="gk-btn" onClick={folderFile.show} title="Show the file in its folder, to drag it into another app (S)">
              <Icon name="folder" /> Show file
            </button>
          )}
          <button
            type="button"
            className={capture.user.favourite ? "gk-btn icon sun" : "gk-btn icon"}
            aria-pressed={capture.user.favourite}
            aria-label={capture.user.favourite ? "Favourited" : "Favourite"}
            title={capture.user.favourite ? "Favourited: press to take it off (F)" : "Favourite (F)"}
            onClick={() => void onChange(capture.id, (c) => withFavourite(c, !c.user.favourite))}
          >
            <Icon name="star" filled={capture.user.favourite} />
          </button>
          {onKeepInLibrary && (
            <button type="button" className="gk-btn" onClick={() => onKeepInLibrary(capture.id)} title="Copy it into your own library">
              <Icon name="download" /> Keep in my library
            </button>
          )}
          {onAddToShelf && shelfTargets.length === 1 && (
            <button type="button" className="gk-btn" onClick={() => onAddToShelf(capture.id, shelfTargets[0]!.id)} title={`Add it to “${shelfTargets[0]!.name}” for everyone in it`}>
              <Icon name="upload" /> Add to {shelfTargets[0]!.name}
            </button>
          )}
          {onAddToShelf && shelfTargets.length > 1 && (
            <select
              className="gk-select"
              value=""
              aria-label="Add to another library"
              onChange={(e) => e.target.value && onAddToShelf(capture.id, e.target.value)}
            >
              <option value="">Add to…</option>
              {shelfTargets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        {/* The rare ones, quieter: they change what the picture is, not what you do with it now. */}
        {!readOnly && (
          <p className="quiet-acts">
            <button
              type="button"
              className="linkish"
              title={capture.source.nsfw ? "Take the NSFW mark off: it shows unblurred everywhere" : "Mark it NSFW: it stays blurred until the NSFW switch is on"}
              onClick={() => void onChange(capture.id, (c) => withNsfw(c, !c.source.nsfw))}
            >
              {capture.source.nsfw ? "Unmark NSFW" : "Mark NSFW"}
            </button>
            {/* No "are you sure": the toast that follows offers Undo. */}
            <button type="button" className="linkish unkeep" onClick={() => void onDelete(capture.id)} title="Remove from the library (Del). You can undo it.">
              Unkeep
            </button>
          </p>
        )}
        </div>

        {around && onShowPage && (
          <Doors
            capture={capture}
            captures={around.captures}
            perPage={around.perPage}
            pageNoun={around.pageNoun}
            onAround={around.go}
            onPage={onShowPage}
          />
        )}

        {samePage && samePage.items.length > 0 && (
          <section className="same-page">
            <h3>
              From the same {samePage.noun} · {samePage.items.length} more
            </h3>
            <ul className="variants">
              {samePage.items.slice(0, 8).map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className={v.source.nsfw ? "variant nsfw" : "variant"}
                    title={v.made ? "A GIF you made" : v.context.postTitle}
                    aria-label={`Open ${v.made ? "the GIF you made" : "the item"} from ${placeLabel(v.source)}`}
                    onClick={() => onSelect?.(v.id)}
                  >
                    <Thumb capture={v} live={false} />
                    {v.made && <span className="made-flag">made</span>}
                  </button>
                </li>
              ))}
            </ul>
            {samePage.key && onShowPage && (
              <button type="button" className="linkish" onClick={() => onShowPage(samePage.key!)}>
                See all {samePage.items.length + 1} in the library →
              </button>
            )}
          </section>
        )}

        <AiPanel
          capture={capture}
          onReload={onReload}
          onNotice={onNotice}
          {...(readOnly ? {} : { onMark: (on: boolean) => void onChange(capture.id, (c) => withNotForAi(c, on)) })}
          {...(onPickTag ? { onPickTag } : {})}
        />

        {variants.length > 0 && (
          <section>
            <h3>Look-alikes ({variants.length})</h3>
            <ul className="variants">
              {variants.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className={v.source.nsfw ? "variant nsfw" : "variant"}
                    title={v.context.postTitle}
                    aria-label={`Open the look-alike from ${placeLabel(v.source)}`}
                    onClick={() => onSelect?.(v.id)}
                  >
                    <Thumb capture={v} live={false} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h3>{readOnly ? "Its tags" : onKeepInLibrary ? "Tags" : "Your tags"}</h3>
          <ul className="tag-list">
            {capture.user.tags.map((t) => (
              <li key={t} className="gk-chip on">
                {t}
                {!readOnly && (
                  <button type="button" aria-label={`Remove ${t}`} onClick={() => void onChange(capture.id, (c) => removeTag(c, t))}>
                    ×
                  </button>
                )}
              </li>
            ))}
            {capture.user.tags.length === 0 && <li className="gk-muted">{readOnly ? "No tags." : "No tags yet. Add how you’d use it."}</li>}
          </ul>
          {readOnly && <p className="gk-muted small">Keep it in your library to tag it your way.</p>}
          {!readOnly && <form
            onSubmit={(e) => {
              e.preventDefault();
              commitTags();
            }}
          >
            <input
              className="gk-input"
              list={listId}
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                // Escape first drops the half-typed tag; the next one closes the panel.
                if (e.key === "Escape" && tagInput) {
                  e.preventDefault();
                  setTagInput("");
                }
              }}
              onBlur={() => tagInput.trim() && commitTags()}
              placeholder="Add tags, comma separated, then ↵"
              aria-label="Add tags"
            />
            <datalist id={listId}>
              {knownTags
                .filter((t) => !capture.user.tags.includes(t))
                .map((t) => (
                  <option key={t} value={t} />
                ))}
            </datalist>
          </form>}
        </section>

        <section>
          <h3>Notes</h3>
          <textarea
            className="gk-textarea"
            value={notes}
            rows={2}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes.trim() !== (capture.user.notes ?? "") && void onChange(capture.id, (c) => withNotes(c, notes))}
            onKeyDown={(e) => {
              // ⌘/Ctrl+Enter is done; the note is saved on blur.
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                rootRef.current?.focus();
              }
            }}
            placeholder="When would you post this?"
            aria-label="Notes"
          />
        </section>

        <section className="origin">
          <h3>Where you found it</h3>
          <div className="thread">
            {context.postTitle && <p className="post-title">{context.postTitle}</p>}
            {context.parentText && (
              <div className="bubble parent">
                <span className="gk-eyebrow">Someone said</span>
                <p>{context.parentText}</p>
              </div>
            )}
            <div className="bubble this">
              <span>
                {source.site === "import" ? (
                  "You imported this from your files"
                ) : (
                  <>
                    {source.author ? <b>{authorLabel(source)}</b> : "Someone"} {context.parentText ? "replied with this" : "posted this"}
                  </>
                )}
                {context.score !== undefined ? <span className="gk-muted"> · {context.score} points</span> : null}
              </span>
            </div>
            {context.replies.slice(0, 3).map((r, i) => (
              <div key={i} className="bubble reply">
                <p>{r}</p>
              </div>
            ))}
            {context.replies.length > 3 && <p className="gk-muted small">and {context.replies.length - 3} more replies</p>}
          </div>
          {hasPage(source) && (
            <a className="gk-btn small" href={source.permalink} target="_blank" rel="noreferrer">
              Open the {threadWord(source)} on {where} <Icon name="external" />
            </a>
          )}
        </section>

        <p className="gk-muted small foot">
          {media.mimeType}
          {media.width && media.height ? ` · ${media.width}×${media.height}` : ""} · {formatBytes(media.byteSize)} ·{" "}
          {capture.usage.count
            ? `used ${capture.usage.count}×${capture.usage.lastUsedAt ? `, last ${timeAgo(capture.usage.lastUsedAt)}` : ""}`
            : "not used yet"}
          {media.originalFoundAt ? ` · original quality, found ${formatDate(media.originalFoundAt)}` : ""}
        </p>
        {mayHaveBetter(capture) && !onKeepInLibrary && (
          <p className="gk-muted small foot">
            This is {copyOwner(capture.source.originalMediaUrl)} copy, not the original file.{" "}
            <button type="button" className="gk-btn small" disabled={looking} onClick={() => void lookForOriginal()}>
              {looking ? "Looking…" : "Look for the original"}
            </button>
          </p>
        )}
        </div>
      </aside>
    </div>
  );
}

/** Whose lesser copy a file is, for "This is Reddit's copy". */
function copyOwner(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (/redd\.it$/.test(host)) return "Reddit's";
    if (/giphy\.com$/.test(host)) return "a smaller Giphy";
    if (/tenor\.com$/.test(host)) return "a smaller Tenor";
    if (/imgur\.com$/.test(host)) return "a smaller Imgur";
    return `${host.replace(/^www\./, "")}'s`;
  } catch {
    return "a site's";
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}
