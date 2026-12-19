import { Slot } from "./Slot";
import { platform } from "../lib/platform";
import { hasOpenLayer } from "./layers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FinderSection, PickerAroundResponse, PickerDoor, PickerDoorId, PickerFileResponse, PickerItem, PickerSearchRequest, PickerSearchResponse } from "../lib/picker/messages";
import { PICKER_COPY_MESSAGE } from "../lib/picker/messages";
import { base64ToBlob, browserClipboard, browserDownload, fillDrag, type Preview, previewOf } from "../lib/picker/transfer";
import {
  type Held,
  type Order,
  type PickerPlace,
  LINK_NOT_GIF,
  NO_LINK,
  NOTHING_HELD,
  ORDER_WORDS,
  clickAction,
  copyPlan,
  doneText,
  emptyText,
  SEARCH_TIP_PLACEHOLDER,
  START_PAGES,
  factsOf,
  footerKeys,
  heldOf,
  moreKeys,
  sectionHelp,
  sectionStarts,
  sectionTitle,
  tileBadge,
  flipVersion,
  versionMark,
  withVersions,
} from "../lib/picker/tile";
import { pickerItemCard, pictureCard } from "./picture-card";
import { pickerKey } from "../lib/picker/keys";
import { prefersReducedMotion } from "../lib/live-media";
import { SyncLine } from "./SyncLine";
import type { EnrichStatusResponse } from "../lib/messages";
import { Kbd, Logo, Menu } from "./components";
import { Icon } from "./icons";
import { type ItemAction, keyFor } from "./keymap";
import { useFolderFiles } from "./folder-files";
import { getStorage, onLibraryChange } from "../lib/storage";
import { hostOf, sendName } from "@gonnakeepthis/library";
import { FINDER_PORT, type FinderTally, tallySearch } from "../lib/finder-diary";

/**
 * The library in a small window: the toolbar popup and the browser's side
 * panel (Chrome) or sidebar (Firefox). It asks the worker like the in-page
 * picker does, so the order (most used, most recent) and shelves are the same.
 *
 * Pick: a still goes to the clipboard as a picture; an animation cannot go
 * through the clipboard, so its link is copied, and from the sidebar the
 * tile can be dragged into a reply box with the moving file. A GIF made on
 * this device has no link of its own (its source is the video it was cut
 * from), so picking it opens it in the library instead. What a pick, a key
 * or a click does is shared with the in-page picker (lib/picker/tile.ts,
 * lib/picker/keys.ts); only the drawing is this file's.
 *
 * Every tile, hovered or selected, offers "Open in the library" (⌘↵) and,
 * with the folder copy on, "Show file" (⌘⇧↵).
 */
export function Finder({ mode }: { mode: "popup" | "sidebar" }) {
  const sidebar = mode === "sidebar";
  // As many ~110px columns as fit, so a wide sidebar shows more, not bigger, tiles.
  const [columns, setColumns] = useState(sidebar ? 3 : 4);
  const limit = sidebar ? 60 : 24;
  const [text, setText] = useState("");
  const [items, setItems] = useState<PickerItem[]>();
  const [total, setTotal] = useState(0);
  const [close, setClose] = useState(false);
  const [selected, setSelected] = useState(0);
  // The order every picker shares: the worker remembers it; one chosen here goes with the next search.
  const [sort, setSort] = useState<Order>("top");
  const asked = useRef<Order | undefined>(undefined);
  const [orderTick, setOrderTick] = useState(0);
  const [held, setHeld] = useState<Held>(NOTHING_HELD);
  const [tag, setTag] = useState<string>();
  const [favourites, setFavourites] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sections, setSections] = useState<FinderSection[]>();
  /** The Peek (⌘I): the selected picture in the grid's place, with the doors around it. */
  const [peeking, setPeeking] = useState(false);
  /** Around one picture, from a door: everything closest first, or one group of it. */
  const [around, setAround] = useState<{ id: string; title: string; door?: { id: PickerDoorId; title: string } }>();
  const aroundField = around ? { around: { id: around.id, ...(around.door ? { only: around.door.id } : {}) } } : {};
  const [tags, setTags] = useState<Array<[string, number]>>([]);
  const [all, setAll] = useState(0);
  const loading = useRef(false);
  const [note, setNote] = useState<{ text: string; kind: "ok" | "error" | "info" }>();
  const thumbs = useRef(new Map<string, string>());
  const previews = useRef(new Map<string, Preview | null>());
  const [, redraw] = useState(0);
  const session = useMemo(() => crypto.randomUUID(), []);
  const host = useActiveHost();
  const diary = useFinderDiary(mode);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!sidebar) return; // The popup is a fixed 400px: four columns.
    const fit = () => setColumns(Math.max(3, Math.min(8, Math.floor((document.documentElement.clientWidth - 24 + 8) / (110 + 8)))));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [sidebar]);
  const noteTimer = useRef<number | undefined>(undefined);

  const say = (text: string, kind: "ok" | "error" | "info" = "ok") => {
    setNote({ text, kind });
    window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(undefined), 3500);
  };

  // The library changed elsewhere (a keep on the page, a sync, an unkeep in the
  // library): read again, keeping the selection and the scroll where they are.
  const [changed, setChanged] = useState(0);
  const shownCount = useRef(0);
  shownCount.current = items?.length ?? 0;
  const quietRead = useRef(false);
  useEffect(() => {
    let timer: number | undefined;
    const stop = onLibraryChange(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        quietRead.current = true;
        setChanged((n) => n + 1);
      }, 250);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, []);

  // Search: debounced while typing, at once when the box is cleared.
  useEffect(() => {
    let live = true;
    const quiet = quietRead.current;
    quietRead.current = false;
    const run = async () => {
      const reply = (await browser.runtime
        .sendMessage({
          type: "gonnakeepthis/picker-search",
          text: text.trim(),
          // A quiet re-read keeps every page already scrolled into view.
          limit: quiet ? Math.max(limit, shownCount.current) : limit,
          have: [...thumbs.current.keys()],
          session,
          ...(host ? { host } : {}),
          ...(asked.current ? { order: asked.current } : {}),
          ...aroundField,
          browse: { ...browse, wantTags: true },
        } satisfies PickerSearchRequest)
        .catch((e: unknown) => ({ ok: false, error: String(e) }))) as PickerSearchResponse;
      if (!live) return;
      if (text.trim() && !quiet) diary.searched(text.trim());
      if (!reply.ok) return say(reply.error, "error");
      for (const item of withVersions(reply.items)) if (item.thumb) thumbs.current.set(item.contentHash, item.thumb);
      asked.current = undefined;
      if (reply.order) setSort(reply.order);
      setItems(reply.items);
      setTotal(reply.total);
      setClose(!!reply.close);
      setSections(reply.sections);
      if (reply.tags) setTags(reply.tags);
      setAll(reply.all ?? reply.total);
      if (quiet) {
        setSelected((s) => Math.min(s, Math.max(0, reply.items.length - 1)));
        return;
      }
      setSelected(0);
      grid.current?.scrollTo?.({ top: 0 });
    };
    const timer = window.setTimeout(() => void run(), text && !quiet ? 110 : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [text, host, limit, session, orderTick, tag, favourites, moving, columns, changed, around]);

  const browse: NonNullable<PickerSearchRequest["browse"]> = {
    recent: columns,
    ...(tag ? { tag } : {}),
    ...(favourites ? { favourites } : {}),
    ...(moving ? { moving } : {}),
  };

  /** The next page, when the end of the grid scrolls into view. */
  const more = async () => {
    if (loading.current || !items || items.length >= total) return;
    loading.current = true;
    const reply = (await browser.runtime
      .sendMessage({
        type: "gonnakeepthis/picker-search",
        text: text.trim(),
        limit,
        have: [...thumbs.current.keys()],
        session,
        ...(host ? { host } : {}),
        order: sort,
        offset: items.length,
        ...aroundField,
        browse,
      } satisfies PickerSearchRequest)
      .catch(() => undefined)) as PickerSearchResponse | undefined;
    loading.current = false;
    if (!reply?.ok) return;
    for (const item of withVersions(reply.items)) if (item.thumb) thumbs.current.set(item.contentHash, item.thumb);
    setItems((now) => {
      const seen = new Set((now ?? []).map((i) => i.id));
      return [...(now ?? []), ...reply.items.filter((i) => !seen.has(i.id))];
    });
  };
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void more(), { root: grid.current, rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  });

  const chooseSort = (next: Order) => {
    if (next === sort) return;
    asked.current = next;
    setSort(next);
    setOrderTick((n) => n + 1);
  };
  const controls = all >= CONTROLS_FROM;
  const headingAt = text.trim() ? new Map<number, FinderSection["id"]>() : sectionStarts(sections, items?.length ?? 0);

  const file = async (item: PickerItem, as: "png" | "original" | "preview") =>
    (await browser.runtime.sendMessage({ type: "gonnakeepthis/picker-file", id: item.id, as })) as PickerFileResponse;

  const used = (item: PickerItem, action: "copied" | "downloaded" | "link" | "dragged", rank: number) => {
    diary.picked();
    void browser.runtime
      .sendMessage({
        type: "gonnakeepthis/picker-used",
        id: item.id,
        action,
        shownRank: rank,
        surface: mode,
        ...(text.trim() ? { text: text.trim() } : {}),
        ...(host ? { host } : {}),
      })
      .catch(() => undefined);
  };

  const preview = useCallback(async (item: PickerItem) => {
    if (previews.current.has(item.id)) return previews.current.get(item.id) ?? undefined;
    // This page can read the library itself: no size cap and no trip through the worker (made GIFs are often large).
    const local = await localPreview(item).catch(() => undefined);
    const value = local ?? previewOf(await file(item, "preview").catch(() => undefined)) ?? null;
    previews.current.set(item.id, value);
    redraw((n) => n + 1);
    return value ?? undefined;
  }, []);

  const copy = async (item: PickerItem, rank: number) => {
    const plan = copyPlan(item, PLACE);
    if (plan === "open") return open(item);
    if (plan === "link") return copyLink(item, rank, LINK_NOT_GIF + (sidebar ? " Drag the tile to send the file." : ""));
    try {
      const png = file(item, "png").then((r) => {
        if (!r.ok) throw new Error(r.error);
        return base64ToBlob(r.data, r.mimeType);
      });
      try {
        await browserClipboard.writeImage(png);
      } catch (error) {
        // Firefox before ClipboardItem: the worker copies it.
        if (!import.meta.env.FIREFOX) throw error;
        const reply = (await browser.runtime.sendMessage({ type: PICKER_COPY_MESSAGE, id: item.id })) as { ok: boolean; error?: string };
        if (!reply.ok) throw new Error(reply.error);
      }
      used(item, "copied", rank);
      say(`${doneText("copied")}.`);
    } catch (error) {
      say(`Could not copy: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  };

  const copyLink = async (item: PickerItem, rank: number, why?: string) => {
    const link = item.link;
    // A made GIF's source is the video it was cut from: copying that would send something else.
    if (!link) return say(`${NO_LINK}${sidebar ? " Drag the tile into a reply," : ""} Download it with ${keyFor("picker", "download")}, or open it with ${keyFor("picker", "open")}.`, "info");
    try {
      await browserClipboard.writeText(link);
      used(item, "link", rank);
      say(why ?? `${doneText("link")}.`, why ? "info" : "ok");
    } catch (error) {
      say(`Could not copy: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  };

  const download = async (item: PickerItem, rank: number) => {
    const got = await file(item, "original");
    if (!got.ok) return say(got.error, "error");
    browserDownload(base64ToBlob(got.data, got.mimeType), got.name);
    used(item, "downloaded", rank);
    say(`${doneText("downloaded")}.`);
  };

  /** Its own page in the library: details, tags, and everything else that can be done with it. */
  const open = (item: PickerItem) => {
    void browser.tabs.create({ url: browser.runtime.getURL(`/library.html?item=${encodeURIComponent(item.id)}`) });
    if (mode === "popup") window.close();
  };
  const folderFile = useFolderFiles();

  /** Another version of a picture takes its tile: the pile flips in place. */
  const flip = (index: number, step: 1 | -1) => {
    const next = items?.[index] && flipVersion(items[index], step);
    if (!next) return;
    setItems((now) => now?.map((item, i) => (i === index ? next : item)));
    if (next.animated || sidebar) void preview(next);
  };

  const act = (index: number, how: Exclude<ItemAction, "favourite" | "unkeep">) => {
    const item = items?.[index];
    if (!item) return;
    if (how === "peek") return setPeeking((v) => !v);
    if (how === "around") return;
    if (how === "version") return flip(index, 1);
    if (how === "download") void download(item, index + 1);
    else if (how === "link") void copyLink(item, index + 1);
    else if (how === "open") open(item);
    else if (how === "file") {
      const show = folderFile(item.contentHash);
      if (show) show();
      else say("No file for this one in the folder. Turn on Folder in the Control Center to have one.", "info");
    } else void copy(item, index + 1);
  };

  const onKeyUp = (e: React.KeyboardEvent) => {
    const now = heldOf(e);
    if (now.mod !== held.mod || now.shift !== held.shift || now.alt !== held.alt) setHeld(now);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Shift" || e.key === "Alt" || e.key === "Meta" || e.key === "Control") return setHeld(heldOf(e));
    // Escape steps back: an open menu closes itself first, then the typed
    // words go, then the chosen tag and favourites; an empty popup closes.
    if (e.key === "Escape" && !e.nativeEvent.isComposing && !hasOpenLayer()) {
      e.preventDefault();
      if (peeking) setPeeking(false);
      else if (around) setAround(undefined);
      else if (text) setText("");
      else if (tag || favourites) {
        setTag(undefined);
        setFavourites(false);
      } else if (mode === "popup") window.close();
      return;
    }
    if (!items?.length) return;
    const field = e.target instanceof HTMLInputElement ? e.target : undefined;
    const key = pickerKey(e.nativeEvent, { selected, count: items.length, columns, starts: [...headingAt.keys()] }, PLACE, field);
    if (!key) return;
    e.preventDefault();
    if ("move" in key) setSelected(key.move);
    else if (key.act === "version") flip(selected, e.key === "ArrowLeft" ? -1 : 1);
    else act(selected, key.act);
  };

  useEffect(() => {
    const tile = grid.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    tile?.scrollIntoView({ block: "nearest" });
    const item = items?.[selected];
    if (item?.animated) void preview(item);
  }, [selected, items, preview]);

  const library = (query?: string) => {
    const url = browser.runtime.getURL(`/library.html${query ? `?q=${encodeURIComponent(query)}` : ""}`);
    void browser.tabs.create({ url });
    if (mode === "popup") window.close();
  };

  const current = items?.[selected];
  // Reduced motion: GIFs stay still, as in the in-page picker; the original is still read for a drag.
  const stillOnly = prefersReducedMotion();
  return (
    <div className={`finder ${mode}`} onKeyDown={onKey} onKeyUp={onKeyUp} onBlur={() => setHeld(NOTHING_HELD)}>
      <header className="finder-head">
        <Logo wordmark={!sidebar} />
        <span className="finder-count gk-muted">
          {items === undefined ? "" : close ? `${total} close, none exact` : text.trim() || tag || favourites || moving ? `${total} of ${all}` : ""}
        </span>
        <span className="spacer" />
        {mode === "popup" && <SidebarButton />}
        <button type="button" className="gk-btn ghost icon" title="Open the library" aria-label="Open the library" onClick={() => library(text.trim())}>
          <Icon name="box" />
        </button>
        <button type="button" className="gk-btn ghost icon" title="Control Center" aria-label="Control Center" onClick={() => void browser.runtime.openOptionsPage().then(() => mode === "popup" && window.close())}>
          <Icon name="gear" />
        </button>
      </header>
      <div className="finder-search">
        <Icon name="search" />
        <input
          ref={input}
          type="search"
          autoFocus
          placeholder={SEARCH_TIP_PLACEHOLDER}
          aria-label="Search your reactions"
          aria-controls="finder-grid"
          value={text}
          onChange={(e) => {
            // Words search everything again: a door is left behind.
            setAround(undefined);
            setText(e.target.value);
          }}
          spellCheck={false}
          autoComplete="off"
        />
        {controls && (
          <Menu
            label="Order and filters"
            className="finder-sort"
            trigger={
              <>
                {ORDER_WORDS[sort]}
                {(favourites || moving) && <span className="finder-dot" aria-label="filtered" />} ▾
              </>
            }
            entries={[
              ...(Object.keys(ORDER_WORDS) as Order[]).map((k) => ({ label: ORDER_WORDS[k], ...(k === sort ? { icon: "check" as const } : {}), run: () => chooseSort(k) })),
              "-" as const,
              { label: "Only GIFs and videos", ...(moving ? { icon: "check" as const } : {}), stay: true, run: () => setMoving((v) => !v) },
              { label: "Only favourites", ...(favourites ? { icon: "check" as const } : {}), stay: true, run: () => setFavourites((v) => !v) },
            ]}
          />
        )}
      </div>
      {controls && (tags.length > 0 || favourites || moving) && (
        <div className="finder-chips" role="toolbar" aria-label="Filter">
          <button type="button" className={favourites ? "gk-chip on" : "gk-chip"} aria-pressed={favourites} onClick={() => setFavourites((v) => !v)}>
            <Icon name="star" filled={favourites} /> Favourites
          </button>
          <button type="button" className={moving ? "gk-chip on" : "gk-chip"} aria-pressed={moving} onClick={() => setMoving((v) => !v)}>
            GIF
          </button>
          {tag && !tags.some(([t]) => t === tag) && (
            <button type="button" className="gk-chip on" aria-pressed="true" onClick={() => setTag(undefined)}>
              {tag} ✕
            </button>
          )}
          {tags.map(([t]) => (
            <button key={t} type="button" className={t === tag ? "gk-chip on" : "gk-chip"} aria-pressed={t === tag} onClick={() => setTag(t === tag ? undefined : t)}>
              {t}
              {t === tag ? " ✕" : ""}
            </button>
          ))}
        </div>
      )}
      {around && (
        <button type="button" className="gk-chip on finder-around" onClick={() => setAround(undefined)} title="Back to everything (esc)">
          {around.door ? around.door.title : "Around"} · “{around.title}” ✕
        </button>
      )}
      <div className="finder-body">
      {items !== undefined && items.length === 0 ? (
        <div className="finder-empty">
          <b>{emptyText(text, total, !!(tag || favourites || moving)).title}</b>
          <span className="gk-muted">{emptyText(text, total, !!(tag || favourites || moving)).hint}</span>
          {emptyText(text, total, !!(tag || favourites || moving)).start && (
            <span className="finder-start">
              <button type="button" className="gk-btn primary small" onClick={() => void platform().pages.open(START_PAGES.keep)}>
                Go keep something
              </button>
              <button type="button" className="gk-btn small" onClick={() => void platform().pages.open(START_PAGES.import)}>
                Bring in a pile
              </button>
            </span>
          )}
        </div>
      ) : (
        <ul id="finder-grid" ref={grid} className="finder-grid" role="listbox" aria-label="Reactions" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {(items ?? []).flatMap((item, i) => {
            const heading = headingAt.get(i);
            const thumb = thumbs.current.get(item.contentHash);
            const live = item.animated && i === selected && !stillOnly ? previews.current.get(item.id) : undefined;
            const tile = (
              <li
                key={item.id}
                data-index={i}
                role="option"
                aria-selected={i === selected}
                className={i === selected ? "tile on" : "tile"}
                draggable
                onMouseEnter={() => {
                  setSelected(i);
                  if (item.animated || sidebar) void preview(item);
                }}
                onClick={(e) => act(i, clickAction(e))}
                onDragStart={(e) => {
                  const got = previews.current.get(item.id);
                  if (got) fillDrag(e.dataTransfer, got);
                  else if (item.link) {
                    e.dataTransfer.effectAllowed = "copy";
                    e.dataTransfer.setData("text/uri-list", item.link);
                    e.dataTransfer.setData("text/plain", item.link);
                  } else {
                    // Not read yet, and no link of its own: nothing honest to drop.
                    e.preventDefault();
                    void preview(item);
                    return say("Still reading that one. Try the drag again.", "info");
                  }
                  used(item, "dragged", i + 1);
                }}
              >
                {/* No still (a file no browser can draw): its name, clear of the corner badges, as in the on-page picker. */}
                {thumb ? <img src={thumb} alt={item.title ?? "reaction"} draggable={false} /> : <span className="label">{item.title ?? item.tags[0] ?? "reaction"}</span>}
                {live && <LiveOver url={live.url} video={item.mimeType.startsWith("video/")} />}
                {tileBadge(item) && <span className="badge">{tileBadge(item)}</span>}
                {/* Which version a pile shows: in the other corner, and it stays while the tile is looked at, so a flip is seen. */}
                {versionMark(item) && <span className="badge version">{versionMark(item)}</span>}
                <TileActions onOpen={() => open(item)} onShow={folderFile(item.contentHash)} />
              </li>
            );
            return heading
              ? [
                  <li key={`h-${heading}`} className="finder-sec" role="presentation" data-help={sectionHelp(heading)}>
                    {sectionTitle(heading)}
                  </li>,
                  tile,
                ]
              : [tile];
          })}
          {items && items.length < total && <li ref={end} className="finder-more" role="presentation" aria-hidden="true" />}
        </ul>
      )}
      {peeking && current && (
        <FinderPeek
          item={current}
          session={session}
          view={(() => {
            const live = previews.current.get(current.id);
            const src = live?.url ?? thumbs.current.get(current.contentHash);
            // The Peek is opened on purpose: a video plays with its sound and controls (ui/video-sound.ts).
            return src ? { src, video: !!live && current.mimeType.startsWith("video/"), alt: current.title ?? "", open: true } : undefined;
          })()}
          keys={moreKeys(current, PLACE, !!folderFile(current.contentHash))
            .filter((k) => k.action !== "peek")
            .map(({ word, key }) => ({ word, key }))}
          onDoor={(door) => {
            setAround({ id: current.id, title: current.title ?? "this one", ...(door ? { door: { id: door.id, title: door.title } } : {}) });
            setText("");
            setPeeking(false);
          }}
        />
      )}
      </div>
      <Slot name="finder.end" onOpen={() => mode === "popup" && window.close()} />
      <footer className="finder-foot">
        {note ? (
          <span className={`finder-note ${note.kind}`} role="status">
            {note.kind === "ok" && <Icon name="check" />} {note.text}
          </span>
        ) : current ? (
          <span className="finder-info">
            <b>{current.title || current.place || "Reaction"}</b>
            {(current.title ? factsOf(current) : factsOf({ ...current, place: undefined })) && (
              <span className="finder-facts"> {current.title ? factsOf(current) : factsOf({ ...current, place: undefined })}</span>
            )}
          </span>
        ) : (
          <Status />
        )}
        {current && !note ? (
          <span className="finder-keys">
            {footerKeys(current, PLACE, held, !!folderFile(current.contentHash)).map((k) => (
              <span key={k.action} className={held.mod || held.shift || held.alt ? "pair held" : "pair"}>
                <Kbd>{k.key}</Kbd> {k.word}
              </span>
            ))}
            {sidebar && !(held.mod || held.shift || held.alt) ? <span className="finder-say">or drag it into a reply</span> : null}
            <Menu
              label="Everything you can do with it"
              className="gk-btn ghost icon finder-more-keys"
              entries={moreKeys(current, PLACE, !!folderFile(current.contentHash)).map((k) => ({ label: k.word, hint: k.key, run: () => act(selected, k.action as Exclude<ItemAction, "favourite" | "unkeep">) }))}
            />
          </span>
        ) : null}
        <SyncLine onOpen={() => mode === "popup" && window.close()} />
      </footer>
    </div>
  );
}

/** A small library needs no order or filters: they show from this many pictures. */
const CONTROLS_FROM = 20;
/** The host of the tab the popup or sidebar belongs to (the popup's click grants that tab). */
function useActiveHost(): string | undefined {
  const [host, setHost] = useState<string>();
  useEffect(() => {
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => {
        try {
          if (tab?.url) setHost(new URL(tab.url).hostname);
        } catch {
          // Not a web page.
        }
      })
      .catch(() => undefined);
  }, []);
  return host;
}

/** AI work waiting in the background (sync has its own line at the top). */
function Status() {
  const [ai, setAi] = useState<EnrichStatusResponse>();
  useEffect(() => {
    void browser.runtime
      .sendMessage({ type: "gonnakeepthis/enrich-status" })
      .then((r) => setAi(r as EnrichStatusResponse))
      .catch(() => undefined);
  }, []);
  const waiting = ai?.jobs.filter((j) => j.status === "queued" || j.status === "running").length ?? 0;
  if (!waiting) return <span className="finder-status" />;
  return (
    <span className="finder-status gk-muted">
      <span>
        <span className="dot warn" />
        {waiting} waiting for AI
      </span>
    </span>
  );
}

/** Opens the side panel (Chrome) or sidebar (Firefox) from the popup's click. */
function SidebarButton() {
  const open = () => {
    const firefox = (browser as unknown as { sidebarAction?: { open(): Promise<void> } }).sidebarAction;
    const chrome = (browser as unknown as { sidePanel?: { open(o: { windowId: number }): Promise<void> } }).sidePanel;
    // Both must be called inside the click, before any await.
    if (firefox) void firefox.open().then(() => window.close());
    else if (chrome)
      void browser.windows.getCurrent().then((w) => chrome.open({ windowId: w.id! }).then(() => window.close()));
  };
  return (
    <button type="button" className="gk-btn ghost icon" title="Keep it open beside the page" aria-label="Open in the sidebar" onClick={open}>
      <Icon name="sidebar" />
    </button>
  );
}


/** The popup and sidebar can't reach a reply box and have no menu: a moving picture's link is copied, a made one opens. */
const PLACE: PickerPlace = { inserts: false, menu: false, opens: true, file: true };

/**
 * A picture's own file from the library, read in this page. Undefined when
 * it is not there (a link-only item, one only on a shelf): the worker then
 * fetches it.
 */
async function localPreview(item: PickerItem): Promise<Preview | undefined> {
  const storage = getStorage();
  const [capture, file] = await Promise.all([storage.getCapture(item.id), storage.getFile(item.contentHash)]);
  if (!capture || !file) return undefined;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file.type ? file : new Blob([file], { type: item.mimeType }));
  });
  return { url, data: url.slice(url.indexOf(",") + 1), mimeType: item.mimeType, name: sendName(capture) };
}

/**
 * The small actions in a tile's corner, shown on hover or selection:
 * open it in the library, and show its file when the folder copy has one.
 * Clicks stop here, so the tile's own pick does not run as well.
 */
function TileActions({ onOpen, onShow }: { onOpen: () => void; onShow: (() => void) | undefined }) {
  const stop = (run: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    run();
  };
  return (
    <span className="tile-actions">
      <button type="button" tabIndex={-1} title={`Open in the library (${keyFor("picker", "open")})`} aria-label="Open in the library" onClick={stop(onOpen)} onMouseDown={(e) => e.preventDefault()}>
        <Icon name="external" />
      </button>
      {onShow && (
        <button type="button" tabIndex={-1} title={`Show the file in its folder (${keyFor("picker", "file")})`} aria-label="Show file" onClick={stop(onShow)} onMouseDown={(e) => e.preventDefault()}>
          <Icon name="folder" />
        </button>
      )}
    </span>
  );
}

/**
 * The animation over the still, shown once it can paint. Changing the still's
 * src left a moment with no picture, where Firefox drew the alt text.
 */
function LiveOver({ url, video }: { url: string; video: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [url]);
  const style = { opacity: shown ? 1 : 0 };
  return video ? (
    <video src={url} muted autoPlay loop playsInline aria-hidden="true" style={style} onLoadedData={() => setShown(true)} />
  ) : (
    <img src={url} alt="" aria-hidden="true" draggable={false} style={style} onLoad={() => setShown(true)} />
  );
}

/**
 * Tells the usage diary this popup or sidebar is open, and what happens in
 * it (lib/finder-diary.ts). The worker writes the close when the port drops,
 * which a popup does the moment it loses focus.
 */
function useFinderDiary(mode: "popup" | "sidebar") {
  const tally = useRef<FinderTally>({ surface: mode, openedAt: Date.now(), searches: 0, typed: false, words: 0, picks: 0 });
  const port = useRef<{ postMessage(m: unknown): void } | undefined>(undefined);
  const lastText = useRef("");
  useEffect(() => {
    let live = true;
    let resumed = false;
    const connect = () => {
      if (!live) return;
      try {
        const p = browser.runtime.connect({ name: FINDER_PORT });
        // The worker went to sleep or restarted: say it again, as the same session.
        p.onDisconnect.addListener(() => {
          port.current = undefined;
          resumed = true;
          window.setTimeout(connect, 1000);
        });
        port.current = p;
        p.postMessage({ ...tally.current, ...(resumed ? { resumed: true } : {}) });
      } catch {
        // No worker to talk to: the diary just misses this one.
      }
    };
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => {
        const host = hostOf(tab?.url);
        if (host) tally.current = { ...tally.current, host };
      })
      .catch(() => undefined)
      .finally(connect);
    return () => {
      live = false;
    };
  }, []);
  const send = (next: FinderTally) => {
    tally.current = next;
    try {
      port.current?.postMessage({ ...next, resumed: true });
    } catch {
      // Dropped; the reconnect sends the tally again.
    }
  };
  return {
    searched: (text: string) => {
      // The same words again (a sort or filter changed) are not a new search.
      if (text === lastText.current) return;
      lastText.current = text;
      send(tallySearch(tally.current, text));
    },
    picked: () => send({ ...tally.current, picks: tally.current.picks + 1 }),
  };
}

/**
 * The Peek in the popup and sidebar: the picture card (ui/picture-card.ts, the
 * same block as the in-page picker's) in the grid's place, and the doors
 * around it. Arrows still walk the grid behind it; Esc goes back.
 */
function FinderPeek({
  item,
  session,
  view,
  keys,
  onDoor,
}: {
  item: PickerItem;
  session: string;
  view: { src: string; video: boolean; alt: string; open?: boolean } | undefined;
  keys: { word: string; key: string }[];
  onDoor: (door?: PickerDoor) => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [doors, setDoors] = useState<PickerDoor[]>();
  const keyLine = keys.map((k) => `${k.word} ${k.key}`).join("|");
  // Drawn again only when what it shows changes: a playing video would restart on every render.
  useEffect(() => {
    card.current?.replaceChildren(pictureCard(document, pickerItemCard(item, view, keys)));
  }, [item, view?.src, view?.video, keyLine]);
  useEffect(() => {
    let live = true;
    setDoors(undefined);
    void browser.runtime
      .sendMessage({ type: "gonnakeepthis/picker-around", id: item.id, session })
      .then((r) => {
        const reply = r as PickerAroundResponse | undefined;
        if (live) setDoors(reply?.ok ? reply.doors : []);
      })
      .catch(() => live && setDoors([]));
    return () => {
      live = false;
    };
  }, [item.id, session]);
  return (
    <section className="finder-peek" aria-label="The selected picture">
      <div ref={card} className="gk-hc finder-peek-card" data-kind="card" />
      <div className="finder-doors" aria-label="Around it">
        <h4>Around it</h4>
        {doors === undefined ? (
          <p className="gk-muted">Looking around…</p>
        ) : doors.length === 0 ? (
          <p className="gk-muted">Nothing else from its post, its place or its tags yet.</p>
        ) : (
          <ul>
            {doors.map((d) => (
              <li key={d.id}>
                <button type="button" className="door" onMouseDown={(e) => e.preventDefault()} onClick={() => onDoor(d)}>
                  <span>{d.title}</span>
                  <span className="n">{d.count}</span>
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="door all" onMouseDown={(e) => e.preventDefault()} onClick={() => onDoor()}>
                <span>Everything, closest first</span>
              </button>
            </li>
          </ul>
        )}
      </div>
      <p className="finder-peek-back gk-muted">
        <Kbd>esc</Kbd> back to the grid · <Kbd>{keyFor("picker", "peek")}</Kbd> closes
      </p>
    </section>
  );
}
