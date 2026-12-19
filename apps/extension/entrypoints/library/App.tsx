import { WhatChanged } from "./WhatChanged";
import { extras } from "#gk-extras";
import type { ShelfAdders } from "../../lib/extras/types";
import { isRowShown, ROWS } from "../../lib/control-center";
import { useHiddenRows } from "../../ui/useShown";
import { Slot } from "../../ui/Slot";
import { watchLeave } from "../../ui/hover";
import { ADDED_WORDS } from "../../ui/added-words";
import { isParked } from "../../lib/parked";
import { removedPictures } from "../../lib/removed-pictures";
import { libraryTrash, removeToTrash, restoreFromTrash } from "../../lib/trash";
import { makerHref } from "../maker/href";
import { About } from "./About";
import { featureCommand } from "../../lib/features";
import { platform } from "../../lib/platform";
import { CONTROL_CENTER_PATH, type Overall, overallStatus, readStatuses, sheetHash, watchKeys } from "../../lib/control-center";
import { SyncLine } from "../../ui/SyncLine";
import { allowFolderAgain } from "../../lib/folder-handle";
import { SetupRing } from "../../ui/FirstSteps";
import {
  FOLDER_ACCESS_KEY,
  FOLDER_KEY,
  FOLDER_MIRROR_MESSAGE,
  parseFolderSettings,
} from "../../lib/folder-mirror";
import { type Capture, same, updateCapture } from "@gonnakeepthis/core";
import { hasOpenLayer, isTyping } from "../../ui/layers";
import { Shortcuts } from "./Shortcuts";
import { RemovedSheet } from "./RemovedSheet";
import { useRemovedCount } from "../../ui/RecentlyRemoved";
import { placeLabel, siteName } from "../../lib/site-labels";
import { fileForUse } from "./use-file";
import {
  DEMO_SPECS,
  deleteCaptureAndFile,
  exportLibrary,
  LibraryIndex,
  type LibrarySort,
  type MediaFormat,
  mediaFormat,
  normalizeTag,
  seedLibrary,
  stripTagCounts,
  tagCounts,
  type TopSection,
  topSections,
  variantsOf,
  withFavourite,
  withNsfw,
  withUse,
  fromSamePage,
  mainPage,
  inVersionOrder,
  versionRoots,
  versionSections,
  pageCounts,
  pageLabel,
  type AroundId,
  aroundSections,
  pageKeys,
} from "@gonnakeepthis/library";
import { Inspector } from "./Inspector";
import { LookElsewhere } from "./LookElsewhere";
import { SeenLately } from "./SeenLately";
import type { Facts } from "../../lib/seen/look-elsewhere";
import { inShow, type ReadingAi, type ReadShow, showEntries, showLabel } from "../../lib/ai-core/reads-words";
import { readingAiHere } from "../../lib/ai-features";
import { aiWatch, loadAiSettings } from "../../lib/ai-settings";
import type { EnrichStatusRequest, EnrichStatusResponse } from "../../lib/messages";
import { aroundWords, pageNoun, pageNounOf } from "../../lib/around-words";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { timeAgo } from "../../ui/time";
import {
  Kbd,
  Logo,
  StatusPill,
  logoUrl,
  Menu,
  lookIcon,
  lookLabel,
  useLook,
  useHoldUpdate,
  useToasts,
  type ToastKind,
} from "../../ui/components";
import { Icon } from "../../ui/icons";
import { PickerShortcut } from "../../ui/PickerShortcut";
import {
  FIND_ORIGINALS_MESSAGE,
  type FindOriginalsRequest,
  type HashMissingRequest,
} from "../../lib/messages";
import { getStorage, onLibraryChange } from "../../lib/storage";
import { HeldDeletesBanner } from "./HeldDeletes";
import { OwnModelOffer } from "../../ui/OwnModelOffer";
import { CopyNote } from "../../ui/KeepACopy";
import { currentShelf, shelfChanged, shelfHref, shelfList, shelfStorage } from "./shelf";
import { renderDemo } from "./demo";
import { Detail } from "./Detail";
import { type ActivityEvent, chipLabel, loadActivity } from "../../lib/activity";
import { type BarCommand, CommandBar } from "./CommandBar";
import { ImportPanel } from "./ImportPanel";
import { REDDIT_FOLLOW_MESSAGE } from "../../lib/reddit-import";
import { dragHasFiles, sourcesFromDrop } from "./import-sources";
import type { ImportSource } from "@gonnakeepthis/library";
import { canCopy, copyImage, downloadBlob, downloadName } from "./files";
import { Thumb } from "./Media";
import { endDrag, fillDrag, isOwnDrag, prepareDrag } from "./drag-out";
import { diaryKeepsWords, installType, record } from "../../lib/diary";
import { editEntries } from "../../lib/library-diary";
import { SECTION_TEXT } from "../../ui/sections";
import { sectionHelp, tileBadge } from "../../lib/picker/tile";
import { moment, TERMS } from "../../ui/copy";
import { actionFor, type ItemAction, keyFor } from "../../ui/keymap";
import { useFolderFiles } from "../../ui/folder-files";

type Sort = Extract<LibrarySort, "top" | "newest" | "most-used" | "last-used" | "biggest">;

/** Offered only when asked for (library.html#biggest, from a full library's plan): an order for making room, not for every day. */
const BIGGEST = { id: "biggest", label: "Biggest", title: "What takes the most room first" } as const;

const SORTS: { id: Sort; label: string; title: string }[] = [
  { id: "top", label: "Top", title: "Recent, your go-tos, just kept, then everything newest first" },
  { id: "newest", label: "Newest", title: "Latest keeps first" },
  { id: "most-used", label: "Most used", title: "Used most often first" },
  { id: "last-used", label: "Last used", title: "Latest sent first" },
];

// A new key, so everyone starts on the new default ("top") once.
const SORT_KEY = "gk-library-order";
/** A little longer than the Undo toast stays up (8 s). */
const UNDO_WINDOW_MS = 10_000;
function readSort(): Sort {
  try {
    if (location.hash === "#biggest") return "biggest";
    const stored = localStorage.getItem(SORT_KEY);
    return SORTS.find((s) => s.id === stored)?.id ?? "top";
  } catch {
    return "top";
  }
}

const FORMATS: { id: MediaFormat; label: string }[] = [
  { id: "picture", label: "Pictures" },
  { id: "gif", label: "GIFs" },
  { id: "video", label: "Videos" },
];

/** Search, tags, favourites, format, site and the NSFW switch live in the address, so a reload or a bookmark keeps them. */
function readQuery() {
  const q = new URLSearchParams(location.search);
  const format = q.get("format");
  return {
    text: q.get("q") ?? "",
    tags: q.getAll("tag"),
    favouritesOnly: q.get("fav") === "1",
    format: FORMATS.some((f) => f.id === format)
      ? (format as MediaFormat)
      : undefined,
    site: q.get("site") ?? undefined,
    page: q.get("page") ?? undefined,
    activity: q.get("activity") ?? undefined,
    around: q.get("around") ?? undefined,
    ai: readShowOf(q.get("ai")),
    showNsfw: q.get("nsfw") === "1",
  };
}

/** A Show entry about what an AI read, as it stands in the address (?ai=marked). */
function readShowOf(raw: string | null): ReadShow | undefined {
  return raw === "marked" || raw === "waiting" || raw === "unread" || /^read:[\w-]+$/.test(raw ?? "") ? (raw as ReadShow) : undefined;
}

const cardButton = (id: string | undefined) =>
  id
    ? document.querySelector<HTMLElement>(
        `.card[data-id="${CSS.escape(id)}"] .card-open`,
      )
    : null;

/** Focuses a card once React has drawn it (a few frames at most), else `fallback`. */
function focusCard(
  id: string | undefined,
  fallback?: HTMLElement | null,
  frames = 20,
) {
  const el = cardButton(id);
  if (el) {
    el.focus();
    el.scrollIntoView({ block: "nearest" });
  } else if (frames > 0)
    requestAnimationFrame(() => focusCard(id, fallback, frames - 1));
  else fallback?.focus();
}

/** The "Added by" choice for pictures added before anyone's name was kept. */
const EARLIER = "earlier";

/** The last unkeep, for Undo: in Recently removed for the person's own library, held here for a shelf. */
interface Deleted {
  capture: Capture;
  file: Blob | undefined;
}

export function App() {
  const storage = shelfStorage();
  // A shelf the extras bring (./shelf.ts), or undefined for the person's own library.
  const shelf = currentShelf();
  const shelves = shelfList();
  const hiddenRows = useHiddenRows();
  // Who added what on the shelf on show (Capture.added), in the names the extras know.
  const [adderNames, setAdderNames] = useState<ShelfAdders>();
  useEffect(() => {
    const read = extras.shelves?.adders;
    if (!shelf || shelf.readOnly || !read) return;
    const load = () => void read(shelf.id).then(setAdderNames, () => undefined);
    load();
    const watch = extras.shelves?.addersWatch ?? [];
    return watch.length ? platform().storage.watch(watch, load) : undefined;
  }, [shelf]);
  const added = (c: Capture) => adderNames?.lines(c.added);
  const [captures, setCaptures] = useState<Capture[]>();
  /** On a shared shelf: only what one person added (their id there). */
  const [addedBy, setAddedBy] = useState<string>();
  /**
   * Who added what on this shelf, most first: the "Added by" choices. None
   * until this device knows who is there (a wrong name is worse than none),
   * and none with only one person: nothing to tell apart. Pictures from
   * before anyone was named gather under "Earlier".
   */
  const adders = useMemo(() => {
    if (!adderNames?.named || !captures) return [];
    const counts = new Map<string, number>();
    for (const c of captures) {
      const key = c.added?.by ?? EARLIER;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const list = [...counts].map(([id, count]) => ({ id, count, name: id === EARLIER ? "Earlier" : (adderNames.name(id) ?? ADDED_WORDS.left) }));
    // Several people who left are one choice each, but read as one name: they keep their own count.
    list.sort((a, b) => (a.id === EARLIER ? 1 : b.id === EARLIER ? -1 : b.count - a.count || a.name.localeCompare(b.name)));
    return list.length > 1 ? list : [];
  }, [adderNames, captures]);
  // A choice that no longer exists (its pictures went, or the people list changed) lets go by itself.
  useEffect(() => {
    if (addedBy && !adders.some((a) => a.id === addedBy)) setAddedBy(undefined);
  }, [adders, addedBy]);
  /** The list as last drawn, for patching it from outside a render. */
  const capturesRef = useRef<Capture[] | undefined>(undefined);
  capturesRef.current = captures;
  const [initialQuery] = useState(readQuery);
  const [text, setText] = useState(initialQuery.text);
  const [tags, setTags] = useState<string[]>(initialQuery.tags);
  const [favouritesOnly, setFavouritesOnly] = useState(
    initialQuery.favouritesOnly,
  );
  const [format, setFormat] = useState<MediaFormat | undefined>(
    initialQuery.format,
  );
  const [site, setSite] = useState<string | undefined>(initialQuery.site);
  // "From this page": items kept from one post or page, or cut from one video (see pageKeys).
  const [page, setPage] = useState<string | undefined>(initialQuery.page);
  // "Around this": everything else in order of closeness to one picture (packages/library around.ts).
  const [around, setAround] = useState<string | undefined>(initialQuery.around);
  /** Folds or unfolds the pane beside the grid (]); set once the pane's state is known. */
  const latestFoldPane = useRef(() => {});
  /** The group to bring into view once the around view is drawn. */
  const aroundAt = useRef<AroundId | undefined>(undefined);
  // "What happened" from the Settings map: exactly the pictures of one event (lib/activity.ts).
  const [activityId, setActivityId] = useState<string | undefined>(initialQuery.activity);
  const [activity, setActivity] = useState<ActivityEvent>();
  useEffect(() => {
    if (!activityId) return setActivity(undefined);
    void loadActivity(browser.storage.local).then((list) => {
      const found = list.find((e) => e.id === activityId);
      if (found) setActivity(found);
      else setActivityId(undefined);
    });
  }, [activityId]);
  // What an AI read and what it did not (lib/ai-core/reads-words.ts): a view of the whole library, like a moment.
  const [readShow, setReadShow] = useState<ReadShow | undefined>(initialQuery.ai);
  /** The connected AI that reads somewhere else. None: nothing about reading is offered or drawn. */
  const [reading, setReading] = useState<ReadingAi>();
  useEffect(() => {
    const read = () => void loadAiSettings().then(readingAiHere).then(setReading, () => setReading(undefined));
    read();
    return platform().storage.watch(aiWatch(), read);
  }, []);
  /** Keeps queued to be read, as the background has them. */
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(() => new Set());
  const loadWaiting = useCallback(
    () =>
      void (browser.runtime.sendMessage({ type: "gonnakeepthis/enrich-status" } satisfies EnrichStatusRequest) as Promise<EnrichStatusResponse | undefined>)
        .then((s) => setWaiting(new Set((s?.jobs ?? []).filter((j) => j.status !== "failed").map((j) => j.id))))
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    if (readShow === "waiting") loadWaiting();
  }, [readShow, loadWaiting]);
  const [sort, setSort] = useState<Sort>(readSort);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAbout, setShowAbout] = useState(() => location.hash === "#about");
  const [showRemoved, setShowRemoved] = useState(() => location.hash === "#removed");
  const removedCount = useRemovedCount();
  // Look elsewhere: the pictures a search outside should start from.
  const [looking, setLooking] = useState<Facts[]>();
  const [seenPane, setSeenPane] = useState(false);
  const [commandBar, setCommandBar] = useState(false);
  const [exporting, setExporting] = useState(false);
  useHoldUpdate(exporting, "export");
  // The card focus goes back to when the drawer closes: the item last shown,
  // or its neighbour once it is deleted.
  const focusAfterDetail = useRef<string>(undefined);
  const lastDeleted = useRef<Deleted>(undefined);
  const [showNsfw, setShowNsfw] = useState(() => readQuery().showNsfw);
  const [selectedId, setSelectedId] = useState<string>();
  const [toast, toasts] = useToasts();
  const searchRef = useRef<HTMLInputElement>(null);
  // Open with no files (picker) or with files dropped on the page.
  const [importing, setImporting] = useState<{ initial?: ImportSource[] }>();
  // New Reddit saves, if that is on and the last look was a while ago (lib/reddit-import.ts).
  useEffect(() => {
    void platform().messages.send({ type: REDDIT_FOLLOW_MESSAGE }).catch(() => undefined);
  }, []);
  // library.html#import (the welcome page's "Bring it in") opens the import.
  useEffect(() => {
    const open = () => {
      if (location.hash !== "#import") return;
      history.replaceState(null, "", `${location.pathname}${location.search}`);
      setImporting({});
    };
    open();
    addEventListener("hashchange", open);
    return () => removeEventListener("hashchange", open);
  }, []);
  const [dropping, setDropping] = useState(false);
  // On a read-only shelf: which pictures are already in the personal library ("Kept").
  const [keptHashes, setKeptHashes] = useState<Set<string>>(new Set());
  const readOnly = !!shelf?.readOnly;

  const [unreadable, setUnreadable] = useState(0);
  // The search index is updated in place on edits and rebuilt only when the
  // stored library changed underneath (a save from a tab, sync, import).
  const indexRef = useRef(new LibraryIndex());
  // Starts unset so an empty library still counts as a change and renders.
  const signatureRef = useRef<string>(undefined);
  const [indexVersion, setIndexVersion] = useState(0);
  // Bumped when the page comes back into view: the one moment the order may
  // change under the user. A copy or a favourite on this page never moves cards.
  const [orderEpoch, setOrderEpoch] = useState(0);
  const frozenOrder = useRef<FrozenOrder>(undefined);
  const [limit, setLimit] = useState(FIRST);
  const sentinelRef = useRef<HTMLLIElement>(null);

  const reloadKept = useCallback(async () => {
    if (!readOnly) return;
    setKeptHashes(new Set((await getStorage().listCaptures()).map((c) => c.contentHash)));
  }, [readOnly]);
  useEffect(() => void reloadKept(), [reloadKept]);

  const reload = useCallback(async () => {
    const { captures: list, unreadable } = await storage.readAll();
    setUnreadable(unreadable.length);
    const signature = librarySignature(list);
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    const index = new LibraryIndex(list);
    indexRef.current = index;
    setCaptures(list);
    setIndexVersion((v) => v + 1);
    // The grid shows first; the text index is built once the page is idle.
    (
      window.requestIdleCallback ??
      ((f: () => void) => window.setTimeout(f, 200))
    )(() => index.warm());
  }, [storage]);

  /** Reads only these records again and patches the list and the index; a full reload when there is nothing to patch yet. */
  const reread = useCallback(
    async (ids: ReadonlySet<string>) => {
      const index = indexRef.current;
      if (!index) return reload();
      // A read that failed says nothing about the record: it stays as shown, and only a record that is gone leaves.
      const read = await Promise.all([...ids].map(async (id) => [id, await storage.getCapture(id).then((c) => c ?? null, () => false as const)] as const));
      const fresh = new Map(read.flatMap(([id, c]) => (c === false ? [] : [[id, c ?? undefined] as const])));
      const list = capturesRef.current;
      if (!list) return reload();
      let changed = false;
      const known = new Set(list.map((c) => c.id));
      let next = list.flatMap((c) => {
        if (!fresh.has(c.id)) return [c];
        const now = fresh.get(c.id);
        // The whole record, not its updatedAt: a sync that joins another device's older edit (a tag added
        // there before a favourite here) leaves updatedAt as it was and still changes what is shown.
        if (now && same(now, c)) return [c];
        changed = true;
        return now ? [now] : [];
      });
      const added = [...fresh.values()].filter((c): c is Capture => !!c && !known.has(c.id));
      if (added.length) {
        changed = true;
        next = [...added, ...next].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0));
      }
      if (!changed || indexRef.current !== index) return;
      for (const [id, c] of fresh) {
        if (c) index.upsert(c);
        else index.remove(id);
      }
      signatureRef.current = librarySignature(next);
      capturesRef.current = next;
      setCaptures(next);
      setIndexVersion((v) => v + 1);
    },
    [storage, reload],
  );

  useEffect(() => {
    void reload();
    // Items that arrived by import or sync get their thumbnail and variant
    // hash here, a batch at a time until none are left.
    let stopped = false;
    void (async () => {
      for (let round = 0; round < 200 && !stopped; round++) {
        const done = (await browser.runtime
          .sendMessage({
            type: "gonnakeepthis/hash-missing",
          } satisfies HashMissingRequest)
          .catch(() => 0)) as number;
        if (!done) break;
        await reload();
      }
      // Lesser copies that are due for another look get their originals now; the library reloads on the change.
      if (!stopped)
        void browser.runtime
          .sendMessage({
            type: FIND_ORIGINALS_MESSAGE,
          } satisfies FindOriginalsRequest)
          .catch(() => undefined);
    })();
    // Saves from tabs, AI tags, sync and the picker are announced by the
    // context that wrote them; re-reading is cheap when nothing differs.
    let pendingReload: number | undefined;
    // Changes are gathered for a moment, then only the records they name are read again:
    // the text reader alone writes twenty records every few seconds for a long while after an import.
    let gathered: Set<string> | "all" = new Set();
    const offChange = onLibraryChange((change) => {
      if (change.kind === "reset" || gathered === "all") gathered = "all";
      else for (const id of change.ids) gathered.add(id);
      window.clearTimeout(pendingReload);
      pendingReload = window.setTimeout(() => {
        const ids = gathered;
        gathered = new Set();
        void (ids === "all" || ids.size > REREAD_MAX ? reload() : reread(ids));
      }, 150);
    });
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setOrderEpoch((e) => e + 1);
      void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      offChange();
      window.clearTimeout(pendingReload);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [reload, reread]);

  useEffect(() => {
    try {
      // "Biggest" is a visit, not a habit: the next opening is back on the usual order.
      if (sort !== "biggest") localStorage.setItem(SORT_KEY, sort);
    } catch {
      // Private windows: remembered for this page only.
    }
  }, [sort]);

  useEffect(() => {
    const q = new URLSearchParams();
    if (text.trim()) q.set("q", text);
    for (const t of tags) q.append("tag", t);
    if (favouritesOnly) q.set("fav", "1");
    if (format) q.set("format", format);
    if (site) q.set("site", site);
    if (page) q.set("page", page);
    if (activityId) q.set("activity", activityId);
    if (around) q.set("around", around);
    if (readShow) q.set("ai", readShow);
    if (showNsfw) q.set("nsfw", "1");
    if (shelf) q.set("shelf", shelf.id);
    const search = q.size ? `?${q}` : "";
    if (search !== location.search)
      history.replaceState(
        history.state,
        "",
        `${location.pathname}${search}${location.hash}`,
      );
  }, [text, tags, favouritesOnly, format, site, page, activityId, around, readShow, showNsfw]);

  useEffect(() => {
    if (selectedId) focusAfterDetail.current = selectedId;
  }, [selectedId]);

  // ?item=<id> (the address bar's "gk" search, "Show in library" after a GIF is made, a page's Kept! sticker):
  // open that one once the library is in. Read on the first render, since the address is rewritten from the filters right away.
  const openItem = useRef(new URLSearchParams(location.search).get("item") ?? undefined);
  useEffect(() => {
    const item = openItem.current;
    if (!captures || !item) return;
    openItem.current = undefined;
    if (captures.some((c) => c.id === item)) setSelectedId(item);
  }, [captures]);

  // A picture and what was made from it are one tile (versions.ts); a post counts them once.
  const roots = useMemo(() => versionRoots(captures ?? []), [captures]);
  const perPage = useMemo(() => pageCounts(captures ?? [], roots), [captures, roots]);
  /** The version a tile shows in place of its top one: flipped to with V or the pointer. `held`: stays when the pointer leaves. */
  const [flip, setFlip] = useState<{ root: string; id: string; held: boolean }>();
  const pivots = !!(page || around || activityId || readShow);
  const { results: found, sections: foundSections } = useMemo(() => {
    const now = Date.now();
    const query = { text, tags, favouritesOnly, format, site, page };
    const anchor = around ? indexRef.current.get(around) : undefined;
    const sectioned = sort === "top" && !text.trim() && !activity && !anchor;
    const only = activity ? new Set(activity.ids) : undefined;
    const found = indexRef.current.search({ ...query, sort: sectioned ? "newest" : sort, now: new Date(now) });
    const moment = only ? found.filter((c) => only.has(c.id)) : found;
    const shown = readShow ? moment.filter((c) => inShow(c, readShow, waiting)) : moment;
    const list = addedBy ? shown.filter((c) => (c.added?.by ?? EARLIER) === addedBy) : shown;
    const key = JSON.stringify([query, sort, orderEpoch, activity?.id, around, readShow, addedBy]);
    const ids = list.map((c) => c.id).sort().join(",");
    const frozen = frozenOrder.current;
    // Same view, same items: keep the order the user is looking at, with fresh records.
    if (frozen && frozen.key === key && frozen.ids === ids) {
      const byId = new Map(list.map((c) => [c.id, c]));
      const sections = frozen.sections.map((s) => ({ ...s, items: s.items.map((c) => byId.get(c.id)!) }));
      return { results: sections.flatMap((s) => s.items), sections: frozen.sectioned ? sections : undefined };
    }
    const noun = anchor ? pageNounOf(anchor) : "post";
    const unstacked: GridSection[] = anchor
      ? aroundSections(anchor, list, indexRef.current.all()).map((s) => ({ id: `around-${s.id}`, items: s.items, ...aroundWords(s.id, anchor, noun) }))
      : sectioned
        ? topSections(list, now)
        : [{ id: "rest", items: list }];
    const sections = unstacked;
    const headed = sectioned || !!anchor;
    frozenOrder.current = { key, ids, sections, sectioned: headed };
    return { results: sections.flatMap((s) => s.items), sections: headed ? sections : undefined };
    // indexVersion stands for the index's contents.
  }, [indexVersion, text, tags, favouritesOnly, format, site, page, sort, orderEpoch, activity, around, readShow, waiting, addedBy]);
  // One tile per picture: its versions fold under the one used last (the best match, when words were typed).
  const { results, sections, versionsAt } = useMemo(() => {
    const folded = versionSections(foundSections ?? [{ id: "rest", items: found }], roots, !!text.trim());
    const versionsAt = new Map<string, Capture[]>();
    const show = (c: Capture) => {
      const all = folded.versions.get(c.id);
      if (!all) return c;
      const flipped = flip && flip.root === roots.get(c.id) ? all.find((v) => v.id === flip.id) : undefined;
      versionsAt.set((flipped ?? c).id, all);
      return flipped ?? c;
    };
    const sections = folded.sections.map((s) => ({ ...s, items: s.items.map(show) }));
    return { results: sections.flatMap((s) => s.items), sections: foundSections ? sections : undefined, versionsAt };
  }, [found, foundSections, roots, text, flip]);
  const rootOf = (id: string) => roots.get(id) ?? id;
  const pictureCount = useMemo(() => new Set(roots.values()).size, [roots]);
  /** Every version of a picture in the library, the original first; undefined when it is the only one. */
  const versionsOf = (c: Capture | undefined) => {
    if (!c || !captures) return undefined;
    const root = rootOf(c.id);
    const all = captures.filter((o) => rootOf(o.id) === root);
    return all.length > 1 ? { all: inVersionOrder(all, root), root } : undefined;
  };
  // The first card of each section, when there is more than one section.
  // Which section each card sits in, for its badge.
  const sectionAt = useMemo(
    () => new Map(sections && sections.length > 1 ? sections.map((s) => [s.items[0]!.id, s] as const) : []),
    [sections],
  );
  // A new query starts at the top with a screenful of cards; the sentinel below brings the rest.
  useEffect(
    () => setLimit(FIRST),
    [text, tags, favouritesOnly, format, site, page, sort, activity, around, readShow],
  );
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries.some((e) => e.isIntersecting) && setLimit((l) => l + PAGE),
      { rootMargin: "1200px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [results, limit]);
  const allTagCounts = useMemo(() => tagCounts(captures ?? []), [captures]);
  const pageChip = useMemo(() => (page && captures ? { ...pageLabel(page, captures), count: perPage.get(page) ?? 0 } : undefined), [page, captures, perPage]);
  const showPage = (key: string) => {
    setSelectedId(undefined);
    setText("");
    setTags([]);
    setFormat(undefined);
    setSite(undefined);
    setFavouritesOnly(false);
    setPage(key);
    window.scrollTo({ top: 0 });
  };
  // The strip shows the tags of what is on screen, chosen ones first, and not the AI's long phrases.
  const stripTags = useMemo(() => {
    const counts = stripTagCounts(
      text.trim() || tags.length || favouritesOnly || format || site
        ? results
        : (captures ?? []),
    );
    const chosen = tags.map(
      (t) => counts.find(([x]) => x === t) ?? ([t, 0] as [string, number]),
    );
    return [...chosen, ...counts.filter(([t]) => !tags.includes(t))];
  }, [captures, results, text, tags, favouritesOnly, format, site]);
  const [allTagsShown, setAllTagsShown] = useState(false);
  const anyNsfw = useMemo(
    () => (captures ?? []).some((c) => c.source.nsfw),
    [captures],
  );
  const [theme, cycleTheme] = useLook();
  // Counts per format and the sites present, over the whole shelf, so a chip never hides itself.
  const formatCounts = useMemo(() => {
    const n: Record<MediaFormat, number> = { picture: 0, gif: 0, video: 0 };
    for (const c of captures ?? []) n[mediaFormat(c)]++;
    return n;
  }, [captures]);
  const sites = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of captures ?? [])
      n.set(c.source.site, (n.get(c.source.site) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }, [captures]);
  const selected = captures?.find((c) => c.id === selectedId);
  // Only the open item's group is needed, so nothing compares every pair up front.
  const selectedVariants = useMemo(
    () => (selected ? variantsOf(selected, captures ?? []).filter((v) => roots.get(v.id) !== roots.get(selected.id)) : []),
    [selected, captures, roots],
  );
  const selectedSamePage = useMemo(() => {
    const c = selectedId ? captures?.find((x) => x.id === selectedId) : undefined;
    if (!c || !captures) return undefined;
    const variantIds = new Set(selectedVariants.map((v) => v.id));
    const main = mainPage(c, perPage);
    return { items: fromSamePage(c, captures).filter((o) => !variantIds.has(o.id) && roots.get(o.id) !== roots.get(c.id)), key: main?.key, noun: main ? pageNoun(main.key) : "page" };
  }, [selectedId, captures, perPage, selectedVariants, roots]);

  const shownFormats = FORMATS.filter(
    (f) => formatCounts[f.id] > 0 || format === f.id,
  );
  const folderFile = useFolderFiles();

  // The pane beside the grid (Inspector.tsx): the selected picture, at once. On wide windows only;
  // ] folds it away and the choice is remembered. Narrower, a click opens the big view as before.
  const [wide, setWide] = useState(() => window.innerWidth >= PANE_MIN_WIDTH);
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= PANE_MIN_WIDTH);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [paneFolded, setPaneFolded] = useState(() => readFlag(PANE_FOLDED));
  const foldPane = (folded: boolean) => {
    setPaneFolded(folded);
    writeFlag(PANE_FOLDED, folded);
  };
  const paneShown = wide && !paneFolded && !!captures?.length;
  latestFoldPane.current = () => wide && foldPane(!paneFolded);
  /** The picture the pane shows: the one last focused or clicked; until then the first shown, as a still. */
  const [paneId, setPaneId] = useState<string>();
  // The pane's picture is a tile, or a version of one (chosen in the big view's strip).
  const paneCapture =
    (paneId ? (results.find((c) => c.id === paneId) ?? (results.some((c) => rootOf(c.id) === rootOf(paneId)) ? captures?.find((c) => c.id === paneId) : undefined)) : undefined) ?? results[0];
  /** Brings one version of a picture to the front of its tile, and keeps it there. */
  const showVersion = (id: string) => {
    setFlip({ root: rootOf(id), id, held: true });
    setPaneId(id);
  };
  const goAround = (id: string, at?: AroundId) => {
    aroundAt.current = at;
    setSelectedId(undefined);
    setText("");
    setPage(undefined);
    setActivityId(undefined);
    setAround(id);
    setPaneId(id);
  };
  // Opening the around view brings its group into view: the door that was pressed, else the top.
  useEffect(() => {
    if (!around) return;
    const at = aroundAt.current;
    aroundAt.current = undefined;
    requestAnimationFrame(() => {
      const head = at ? document.querySelector<HTMLElement>(`.section-head[data-section="around-${at}"]`) : undefined;
      if (head) head.scrollIntoView({ block: "start" });
      else window.scrollTo({ top: 0 });
      cardButton(around)?.focus({ preventScroll: !!head });
    });
  }, [around]);

  const flash = (message: string, kind?: ToastKind) =>
    toast(
      message,
      kind ??
        (/fail|could not|missing/i.test(message)
          ? "error"
          : /^(copied|exported|imported|added)/i.test(message)
            ? "ok"
            : "info"),
    );

  const save = async (
    id: string,
    change: (current: Capture) => Capture,
    use?: {
      from: "library" | "detail";
      action: "copied" | "downloaded" | "dragged";
    },
  ) => {
    const before = captures?.find((c) => c.id === id);
    let next: Capture | undefined;
    try {
      next = await updateCapture(storage, id, change);
    } catch (error) {
      flash(
        `Could not store that: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    if (!next) return void reload();
    const stored = next;
    if (shelf) shelfChanged(shelf.id);
    void diaryKeepsWords().then((keepWords) =>
      Promise.all(
        editEntries(before, stored, {
          from: use?.from ?? "detail",
          action: use?.action,
          text,
          keepWords,
          now: new Date(),
        }).map((e) => record(e)),
      ),
    );
    indexRef.current.upsert(stored);
    setCaptures((list) => {
      const updated = list?.map((c) => (c.id === stored.id ? stored : c));
      if (updated) signatureRef.current = librarySignature(updated);
      return updated;
    });
    setIndexVersion((v) => v + 1);
  };

  /**
   * Unkeeps (deletes) at once and offers Undo instead of asking first, and
   * ⌘/Ctrl+Z works too. From the person's own library the picture goes to
   * Recently removed for 30 days (lib/trash.ts); a shelf's is held in memory
   * until the next delete.
   */
  const remove = async (id: string) => {
    if (readOnly) return flash(`“${shelf!.name}” is read-only here. Press Keep to put a picture in your own library.`, "info");
    const capture = await storage.getCapture(id);
    if (!capture) return;
    const file = shelf
      ? await storage.getFile(capture.contentHash).catch(() => undefined)
      : undefined;
    // Focus moves to the card that takes its place, else the one before it.
    const shown = results.slice(0, limit);
    const at = shown.findIndex((c) => c.id === id);
    const neighbour =
      at >= 0 ? (shown[at + 1] ?? shown[at - 1])?.id : undefined;
    const fromGrid = !selectedId;
    focusAfterDetail.current = neighbour;
    try {
      if (shelf) await deleteCaptureAndFile(storage, id, removedPictures());
      else await removeToTrash(storage, id, libraryTrash(), new Date(), removedPictures());
    } catch (error) {
      flash(
        `Could not unkeep: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return;
    }
    lastDeleted.current = { capture, file };
    // A removal from a shelf reaches everyone in it, so it goes on only once
    // the Undo window has passed; Undo before then means nobody ever saw it go.
    if (shelf) shelfChanged(shelf.id, UNDO_WINDOW_MS);
    void record({ kind: "library", action: "delete", count: 1 });
    setSelectedId(undefined);
    indexRef.current.remove(id);
    setCaptures((list) => {
      const updated = list?.filter((c) => c.id !== id);
      if (updated) signatureRef.current = librarySignature(updated);
      return updated;
    });
    setIndexVersion((v) => v + 1);
    if (fromGrid) focusCard(neighbour, searchRef.current);
    toast(
      shelf ? `Unkept from “${shelf.name}”, for everyone in it.` : moment("unkept"),
      "info",
      { label: "Undo", run: () => void undo() },
    );
  };

  const undo = async () => {
    const last = lastDeleted.current;
    if (!last) return;
    lastDeleted.current = undefined;
    try {
      if (!shelf) {
        const back = await restoreFromTrash(storage, [last.capture.id], libraryTrash(), new Date(), removedPictures());
        // Put back already (Recently removed, another tab) or past saving: say so, and go nowhere.
        if (!back) return void flash("Nothing to undo: it is not in Recently removed any more.", "info");
      } else {
        if (last.file && !(await storage.getFile(last.capture.contentHash)))
          await storage.putFile(last.capture.contentHash, last.file);
        await storage.putCapture(last.capture);
        // Back in the shelf: no longer a picture this person removed, so a later import takes it again.
        await removedPictures().forget?.([last.capture.contentHash]);
      }
    } catch (error) {
      flash(
        `Could not undo: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return;
    }
    await reload();
    if (shelf) shelfChanged(shelf.id, 500);
    void record({ kind: "library", action: "undo" });
    toast("Restored.", "ok");
    focusCard(last.capture.id);
  };

  const latestUndo = useRef(undo);
  latestUndo.current = undo;
  /**
   * Escape on the library itself, once no menu, sheet or panel is open: one
   * step back towards the whole library each time. Typed search first, then
   * every chosen filter at once (tags, favourites, format, site, page,
   * activity). Says whether it did anything.
   */
  const stepBack = (): boolean => {
    if (text) {
      setText("");
      return true;
    }
    if (tags.length || favouritesOnly || format || site || page || activityId || around || readShow) {
      clearFilters();
      window.scrollTo({ top: 0 });
      return true;
    }
    return false;
  };
  const latestCaptures = useRef(captures);
  latestCaptures.current = captures;
  const latestStepBack = useRef(stepBack);
  latestStepBack.current = stepBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k" && !hasOpenLayer()) {
        e.preventDefault();
        setCommandBar(true);
        return;
      }
      // The search box has focus on open, so "/" (the search key) would
      // otherwise land in it as the first character of the query.
      if (
        e.key === "/" &&
        !mod &&
        e.target === searchRef.current &&
        !searchRef.current?.value
      ) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape" && !mod && !e.altKey && !hasOpenLayer() && (!isTyping(e) || e.target === searchRef.current)) {
        if (latestStepBack.current()) e.preventDefault();
        else if (e.target === searchRef.current) searchRef.current?.blur();
        return;
      }
      // F1 is help everywhere; here it is About and contact. (Where the browser
      // keeps F1 for its own help, or a Mac's F1 is the brightness key, the
      // More menu and the ? sheet are the way in.)
      if (e.key === "F1" && !mod && !e.altKey && !hasOpenLayer()) {
        e.preventDefault();
        setShowAbout(true);
        return;
      }
      if (isTyping(e)) return;
      if (
        mod &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z" &&
        lastDeleted.current
      ) {
        e.preventDefault();
        void latestUndo.current();
      } else if (mod || e.altKey || hasOpenLayer()) {
        return;
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts(true);
      } else if (e.key === "]") {
        e.preventDefault();
        latestFoldPane.current();
      } else if (e.key.toLowerCase() === "e" && !e.shiftKey) {
        // Look elsewhere, from the card the keyboard is on (Seen lately answers the key itself).
        const id = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".card")?.dataset.id;
        const capture = id ? latestCaptures.current?.find((c) => c.id === id) : undefined;
        if (!capture) return;
        e.preventDefault();
        setLooking([captureFacts(capture)]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleTag = (tag: string) =>
    setTags((current) =>
      current.includes(tag)
        ? current.filter((t) => t !== tag)
        : [...current, normalizeTag(tag)],
    );

  /** The whole library, or `ids` only (Export these: what the search and filters show), as a zip Import takes back. */
  const onExport = async (ids?: readonly string[]) => {
    if (exporting) return;
    setExporting(true);
    flash("Exporting…");
    let exported: Awaited<ReturnType<typeof exportLibrary>>;
    try {
      exported = await exportLibrary(storage, ids ? { ids } : {});
    } catch (error) {
      flash(
        `Export failed: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return;
    } finally {
      setExporting(false);
    }
    const { zip, captures: count, missingFiles } = exported;
    void record({ kind: "library", action: "export", count });
    const date = new Date().toISOString().slice(0, 10);
    downloadBlob(zip, `gonnakeepthis-${ids ? exportWords(text, tags) : "library"}-${date}.zip`);
    flash(
      `Exported ${count} item${count === 1 ? "" : "s"}.` +
        (missingFiles.length
          ? ` ${missingFiles.length} had no file and were exported without one.`
          : ""),
    );
  };
  const onSeed = async () => {
    await seedLibrary(storage, renderDemo, DEMO_SPECS);
    await reload();
    flash("Added demo items.");
  };

  const filtering =
    !!text.trim() || tags.length > 0 || favouritesOnly || !!format || !!site || !!page || !!activity || !!around || !!readShow || !!addedBy;
  /** What the search and filters show, when that is a part of the library, every version of each picture: Export these. */
  const exportable = useMemo(() => {
    if (!filtering || !captures || !results.length || results.length >= pictureCount) return undefined;
    const shown = new Set(results.map((c) => rootOf(c.id)));
    return { count: results.length, ids: captures.filter((c) => shown.has(rootOf(c.id))).map((c) => c.id) };
    // rootOf reads roots.
  }, [filtering, captures, results, pictureCount, roots]);

  // The diary: a visit, and each search or filter once it settles (not every keystroke).
  useEffect(() => void record({ kind: "library", action: "open" }), []);
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false;
      if (!filtering) return;
    }
    if (!filtering) return;
    const timer = window.setTimeout(() => {
      const t = text.trim();
      void diaryKeepsWords().then((keepWords) =>
        record({
          kind: "library",
          action: t
            ? "search"
            : tags.length
              ? "filter-tag"
              : format
                ? "filter-format"
                : site
                  ? "filter-site"
                  : page
                    ? "filter-page"
                    : "filter-favourites",
          words: t ? t.split(/\s+/).length : 0,
          results: results.length,
          count: tags.length,
          filtered: favouritesOnly,
          ...(t && keepWords ? { text: t.slice(0, 200) } : {}),
        }),
      );
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [text, tags, favouritesOnly, format, site, page]);
  const firstSort = useRef(true);
  useEffect(() => {
    if (firstSort.current) return void (firstSort.current = false);
    void record({ kind: "library", action: "sort", value: sort });
  }, [sort]);

  const quickCopy = async (c: Capture, _at?: HTMLElement) => {
    const got = await fileForUse(c);
    if ("error" in got) {
      flash(got.error, "error");
      // The failed fetch may have marked a link-only item's source gone.
      return void reload();
    }
    try {
      await copyImage(got.file);
      await save(c.id, (x) => withUse(x), {
        from: "library",
        action: "copied",
      });
      flash("Copied. Paste it anywhere.", "ok");
    } catch (err) {
      flash(
        `Copy failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  };

  const quickDownload = async (c: Capture) => {
    const got = await fileForUse(c);
    if ("error" in got) {
      flash(got.error, "error");
      return void reload();
    }
    downloadBlob(got.file, downloadName(c));
    await save(c.id, (x) => withUse(x), { from: "library", action: "downloaded" });
  };

  /** A card dropped somewhere outside the library counts as a use, like a copy. */
  const dragged = async (c: Capture, outcome: DragResult) => {
    if (outcome === "not-ready")
      return flash("Still reading that one. Try the drag again.");
    if (outcome === "dropped")
      await save(c.id, (x) => withUse(x), {
        from: "library",
        action: "dragged",
      });
  };

  const onAddToShelf = async (id: string, shelfId: string) => {
    const target = shelves.find((s) => s.id === shelfId);
    const add = extras.shelves?.add;
    if (!target || !add) return;
    try {
      const outcome = await add(shelfId, id);
      if (outcome === "already") return flash(`Already in “${target.name}”.`);
      if (outcome === "missing")
        return flash("This item is no longer in the library.", "error");
    } catch (error) {
      return flash(
        `Could not add it: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
    const added = extras.shelves?.diary?.add;
    if (added) void record({ kind: "library", action: added });
    shelfChanged(shelfId, 500);
    flash(
      `Added to “${target.name}”. Your favourite, notes and uses stay with you.`,
      "ok",
    );
  };

  const onKeepInLibrary = async (id: string) => {
    const keep = extras.shelves?.keep;
    if (!shelf || !keep) return;
    try {
      const outcome = await keep(shelf.id, id);
      if (outcome === "already") return flash("Already in your library.");
      if (outcome === "missing")
        return flash(`This item is no longer in “${shelf.name}”.`, "error");
    } catch (error) {
      return flash(
        `Could not keep it: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
    const kept = extras.shelves?.diary?.keep;
    if (kept) void record({ kind: "library", action: kept });
    void reloadKept();
    flash(
      `Kept in your library. It stays there even if it leaves “${shelf.name}”.`,
      "ok",
    );
  };

  /** Brings the shelf on show up to date, and reads it again. */
  const refreshShelf = async () => {
    if (!shelf) return;
    flash(readOnly ? "Checking for new pictures…" : `Syncing “${shelf.name}”…`);
    await extras.shelves?.refresh?.(shelf.id).catch(() => undefined);
    await reload();
    flash(readOnly ? "Up to date." : `“${shelf.name}” synced.`, "ok");
  };

  // The command bar (⌘K): what can be done here, what can be shown, and every Settings page.
  const [recentActivity, setRecentActivity] = useState<ActivityEvent[]>([]);
  useEffect(() => {
    if (commandBar) void loadActivity(browser.storage.local).then(setRecentActivity).catch(() => undefined);
    if (commandBar && reading) loadWaiting();
  }, [commandBar, reading, loadWaiting]);
  const findPictures = useCallback(
    (t: string) => indexRef.current.search({ text: t, tags: [], favouritesOnly: false, sort: "newest", now: new Date() }),
    // indexVersion stands for the index's contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [indexVersion],
  );
  const barCommands = useMemo<BarCommand[]>(() => {
    const show = (patch: () => void) => () => {
      clearFilters();
      patch();
      window.scrollTo({ top: 0 });
    };
    const settings = (hash: string) => () => void browser.tabs.create({ url: browser.runtime.getURL(`/options.html#${hash}`) });
    const fromFeature = (id: string): BarCommand => {
      const c = featureCommand(id);
      return { ...c, run: () => void c.run(platform()) };
    };
    const arrived = recentActivity.find((e) => e.kind === "arrived");
    const kept = recentActivity.find((e) => e.kind === "kept");
    const list: (BarCommand | false)[] = [
      { id: "import", group: "Do", icon: "upload", label: "Import Reddit saved posts, folders, zips", keywords: "add upload files drop reddit saved", run: () => setImporting({}) },
      !!captures?.length && { id: "export", group: "Do", icon: "download", label: "Export everything as a zip", keywords: "backup download save", run: () => void onExport() },
      !!exportable && { id: "export-these", group: "Do", icon: "download", label: `Export these ${exportable.count.toLocaleString()} as a zip`, keywords: "backup download save selection shown", run: () => void onExport(exportable.ids) },
      removedCount > 0 && { id: "removed", group: "Do", icon: "trash", label: `Recently removed (${removedCount.toLocaleString()})`, keywords: "trash bin deleted unkept undo restore put back", run: () => setShowRemoved(true) },
      { id: "maker", group: "Do", icon: "scissors", label: "Make something from a video", keywords: "cut clip editor caption", run: () => void (location.href = makerHref()) },
      { id: "theme", group: "Do", icon: lookIcon(theme), label: lookLabel(theme), keywords: "look theme day night dark light mode system", run: cycleTheme },
      { id: "keys", group: "Do", icon: "keyboard", label: "Keyboard shortcuts", hint: "?", keywords: "keys help", run: () => setShowShortcuts(true) },
      !!arrived && { id: "arrived", group: "Show", icon: "cloud", label: `What arrived from your other devices (${arrived.count})`, keywords: "sync new synced", run: show(() => setActivityId(arrived.id)) },
      !!kept && { id: "kept", group: "Show", icon: "check", label: `What you kept last${kept.site ? ` on ${kept.site}` : ""} (${kept.count})`, keywords: "recent new today latest", run: show(() => setActivityId(kept.id)) },
      { id: "favourites", group: "Show", icon: "star", label: "Favourites", keywords: "starred", run: show(() => setFavouritesOnly(true)) },
      // What an AI read and did not: offered only while one is connected, and only where there is something to show.
      ...(reading && captures ? showEntries(captures, waiting) : []).map(
        (s): BarCommand => ({ id: `ai-${s}`, group: "Show", icon: "sparkle", label: showLabel(s), keywords: "ai read tags tagging sent marked", run: show(() => setReadShow(s)) }),
      ),
      ...FORMATS.map((f): BarCommand => ({ id: `format-${f.id}`, group: "Show", icon: f.id === "video" ? "film" : f.id === "gif" ? "play" : "home", label: `Only ${f.label.toLowerCase()}`, keywords: "format filter", run: show(() => setFormat(f.id)) })),
      { id: "all", group: "Show", icon: "home", label: "Everything", keywords: "clear reset all filters", run: show(() => undefined) },
      { id: "map", group: "Settings", icon: "box", label: "Where your stuff lives", keywords: "storage map check everything history happened", run: settings("check") },
      // Ported features declare their own entries (lib/features).
      fromFeature("sync"),
      fromFeature("link"),
      fromFeature("ai"),
      fromFeature("connect-ai"),
      fromFeature("folder"),
      fromFeature("buttons"),
      // Rows that left the Control Center (lib/parked.ts) leave here too.
      isRowShown("sites") && fromFeature("sites"),
      fromFeature("picker"),
      isRowShown("keeping") && fromFeature("saving"),
      // Rows a build's extras add, while they show here.
      ...ROWS()
        .filter((r) => r.sheet && !hiddenRows.has(r.id))
        .flatMap((r) => r.feature.commands.map((c): BarCommand => ({ ...c, run: () => void c.run(platform()) }))),
      !isParked("diary") && fromFeature("diary"),
    ];
    return list.filter((c): c is BarCommand => !!c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captures, recentActivity, theme, reading, waiting, hiddenRows, exportable, removedCount]);

  const clearFilters = () => {
    setText("");
    setTags([]);
    setFavouritesOnly(false);
    setFormat(undefined);
    setSite(undefined);
    setPage(undefined);
    setActivityId(undefined);
    setAround(undefined);
    setReadShow(undefined);
    setAddedBy(undefined);
  };

  return (
    <div
      // NSFW pictures stay blurred wherever they show (pane, big view, its strips) until the switch is on.
      className={showNsfw ? "app" : "app hide-nsfw"}
      // Dropping files or folders anywhere on the library imports them.
      // (Files dropped outside the panel while it is open are ignored rather
      // than opened by the browser, which would leave the library.)
      onDragOver={(e) => {
        // A card dragged out of the grid is not an import.
        if (readOnly || isOwnDrag() || !dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        if (!importing) setDropping(true);
      }}
      onDragLeave={(e) => e.relatedTarget === null && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (readOnly || isOwnDrag() || !dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        if (!importing)
          void sourcesFromDrop(e.dataTransfer).then((initial) =>
            setImporting({ initial }),
          );
      }}
    >
      <header className="bar">
        <Logo />
        <label className="search">
          <Icon name="search" />
          <span className="gk-visually-hidden">Search</span>
          {/* Pivots: where the grid stands now (a moment, around a picture, one post), as tokens; ⌫ takes the last one off. */}
          {activity && (
            <button
              type="button"
              className="token"
              title={`${chipLabel(activity)}, ${activity.count}: the pictures of this moment. × or ⌫ shows everything again.`}
              onClick={() => setActivityId(undefined)}
            >
              <b>{chipLabel(activity)}</b>
              <span className="count">{activity.count}</span>
              <Icon name="close" />
            </button>
          )}
          {readShow && (
            <button type="button" className="token" title={`${showLabel(readShow)}. × or ⌫ shows everything again.`} onClick={() => setReadShow(undefined)}>
              <b>{showLabel(readShow)}</b>
              <span className="count">{results.length}</span>
              <Icon name="close" />
            </button>
          )}
          {around && captures && (
            <button
              type="button"
              className="token"
              title="Everything in order of closeness to one picture. × or ⌫ shows everything again."
              onClick={() => setAround(undefined)}
            >
              Around <b>“{aroundTitle(captures.find((c) => c.id === around))}”</b>
              <Icon name="close" />
            </button>
          )}
          {pageChip && (
            <button
              type="button"
              className="token"
              title={`${pageChip.title}${pageChip.where ? ` · ${pageChip.where}` : ""} · ${pageChip.count} kept or cut from it. × or ⌫ shows everything again.`}
              onClick={() => setPage(undefined)}
            >
              From <b>“{pageChip.title.length > 48 ? `${pageChip.title.slice(0, 46)}…` : pageChip.title}”</b>
              {pageChip.where && <span className="where">{pageChip.where}</span>}
              <span className="count">{pageChip.count}</span>
              <Icon name="close" />
            </button>
          )}
          <input
            ref={searchRef}
            type="search"
            placeholder={pivots ? "Search in these…" : "Search the vibe: sarcasm, facepalm, r/funny…"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !text && e.currentTarget.selectionStart === 0 && pivots) {
                e.preventDefault();
                if (page) setPage(undefined);
                else if (around) setAround(undefined);
                else if (readShow) setReadShow(undefined);
                else setActivityId(undefined);
                return;
              }
              // Down from the search box goes into the grid.
              if (
                e.key === "ArrowDown" ||
                (e.key === "Enter" && !e.nativeEvent.isComposing)
              ) {
                const first =
                  document.querySelector<HTMLElement>(".grid .card-open");
                if (!first) return;
                e.preventDefault();
                first.focus();
              }
            }}
            autoFocus
          />
          {!text && !pivots && <Kbd>/</Kbd>}
        </label>
        <span className="spacer" />
        <div className="tools">
          <SyncLine />
          <a
            className="gk-btn small"
            href={makerHref()}
            title="Cut a GIF out of a video"
          >
            <Icon name="scissors" /> Make
          </a>
          <SetupRing />
          <Menu
            label="More"
            entries={[
              {
                label: TERMS.controlCenter,
                icon: "gear",
                run: () => void platform().pages.openSettings(),
              },
              "-",
              {
                label: "Import Reddit saved posts, folders, zips…",
                icon: "upload",
                run: () => setImporting({}),
              },
              {
                label: "Export everything as a zip",
                icon: "download",
                disabled: !captures?.length || exporting,
                run: () => void onExport(),
              },
              ...(exportable
                ? [
                    {
                      label: `Export these ${exportable.count.toLocaleString()} as a zip`,
                      icon: "download" as const,
                      disabled: exporting,
                      run: () => void onExport(exportable.ids),
                    },
                  ]
                : []),
              ...(removedCount
                ? [
                    {
                      label: "Recently removed",
                      icon: "trash" as const,
                      hint: removedCount.toLocaleString(),
                      run: () => setShowRemoved(true),
                    },
                  ]
                : []),
              "-",
              {
                label: "Keyboard shortcuts",
                icon: "keyboard",
                hint: "?",
                run: () => setShowShortcuts(true),
              },
              {
                label: lookLabel(theme),
                icon: lookIcon(theme),
                stay: true,
                run: cycleTheme,
              },
              {
                label: "About and contact",
                icon: "info",
                hint: "F1",
                run: () => setShowAbout(true),
              },
            ]}
          />
          <ControlCenterPill />
        </div>
        {import.meta.env.DEV && (
          <button
            type="button"
            className="gk-btn small"
            onClick={() => void onSeed()}
          >
            Add demo items
          </button>
        )}
      </header>

      {shelves.length > 0 && (
        <nav className="shelves" aria-label="Libraries">
          <a
            className={shelf ? "gk-chip" : "gk-chip on"}
            aria-current={shelf ? undefined : "page"}
            href={shelfHref()}
          >
            <Icon name="star" filled={!shelf} /> My library
          </a>
          {shelves.map((s) => (
            <a
              key={s.id}
              className={`gk-chip${s.look ? ` ${s.look}` : ""}${shelf?.id === s.id ? " on" : ""}`}
              aria-current={shelf?.id === s.id ? "page" : undefined}
              href={shelfHref(s.id)}
              title={s.title}
            >
              {s.icon && <Icon name={s.icon} />}
              {s.name}
              {s.mark && <Icon name={s.mark.icon} aria-label={s.mark.label} />}
            </a>
          ))}
          {shelf && <Slot name="library.shelf.note" shelf={shelf} refresh={() => void refreshShelf()} notice={flash} />}
          {shelf && !readOnly && adders.length > 0 && (
            <span className="added-filter" role="group" aria-label={TERMS.addedBy}>
              <span className="gk-muted">{TERMS.addedBy}</span>
              {adders.length > 5 ? (
                // Up to 20 people: a list, so the shelf row stays one row.
                <select aria-label={TERMS.addedBy} value={addedBy ?? ""} onChange={(e) => setAddedBy(e.target.value || undefined)}>
                  <option value="">Everyone</option>
                  {adders.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.count})
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <button type="button" className={addedBy ? "gk-chip" : "gk-chip on"} aria-pressed={!addedBy} onClick={() => setAddedBy(undefined)}>
                    Everyone
                  </button>
                  {adders.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className={addedBy === a.id ? "gk-chip on" : "gk-chip"}
                      aria-pressed={addedBy === a.id}
                      aria-label={`${a.name}, ${a.count} picture${a.count === 1 ? "" : "s"}`}
                      title={a.id === EARLIER ? "Added before names were kept" : adderNames?.title?.(a.id)}
                      onClick={() => setAddedBy(addedBy === a.id ? undefined : a.id)}
                    >
                      {a.name} <span className="count">{a.count}</span>
                    </button>
                  ))}
                </>
              )}
            </span>
          )}
          {shelf && <span className="spacer" />}
          {shelf && <Slot name="library.shelf.actions" shelf={shelf} refresh={() => void refreshShelf()} notice={flash} />}
        </nav>
      )}

      {captures && captures.length > 0 && (
        <nav
          className={allTagsShown ? "tags open" : "tags"}
          aria-label="Filters"
        >
          {shownFormats.length > 1 && (
            <span className="format-chips" role="group" aria-label="Format">
              {shownFormats.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={format === f.id ? "gk-chip on" : "gk-chip"}
                  aria-pressed={format === f.id}
                  onClick={() =>
                    setFormat((v) => (v === f.id ? undefined : f.id))
                  }
                >
                  {f.label} <span className="count">{formatCounts[f.id]}</span>
                </button>
              ))}
            </span>
          )}
          {(sites.length > 1 || site) && (
            <select
              className="gk-select"
              value={site ?? ""}
              onChange={(e) => setSite(e.target.value || undefined)}
              title="Where it was kept from"
              aria-label="Site"
            >
              <option value="">All sites</option>
              {sites.map(([id, n]) => (
                <option key={id} value={id}>
                  {siteName(id)
                    .replace(/^the /, "")
                    .replace(/^./, (ch) => ch.toUpperCase())}{" "}
                  ({n})
                </option>
              ))}
              {site && !sites.some(([id]) => id === site) && (
                <option value={site}>{siteName(site)}</option>
              )}
            </select>
          )}
          {anyNsfw && (
            <label className="gk-switch">
              <input
                type="checkbox"
                checked={showNsfw}
                onChange={(e) => setShowNsfw(e.target.checked)}
              />
              <span>NSFW</span>
            </label>
          )}

          {(shownFormats.length > 1 || anyNsfw || sites.length > 1 || site) &&
            stripTags.length > 0 && (
              <span className="tags-sep" aria-hidden="true" />
            )}
          {tags.length > 0 && (
            <button
              type="button"
              className="gk-chip clear"
              onClick={() => setTags([])}
            >
              <Icon name="close" /> clear
            </button>
          )}
          {stripTags
            .slice(0, allTagsShown ? 60 : TAGS_SHOWN)
            .map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                className={tags.includes(tag) ? "gk-chip on" : "gk-chip"}
                aria-pressed={tags.includes(tag)}
                onClick={() => toggleTag(tag)}
              >
                {tag} <span className="count">{count}</span>
              </button>
            ))}
          {stripTags.length > TAGS_SHOWN && (
            <button
              type="button"
              className="gk-chip more"
              aria-expanded={allTagsShown}
              onClick={() => setAllTagsShown((v) => !v)}
            >
              {allTagsShown ? "Fewer" : `+${stripTags.length - TAGS_SHOWN} more`}
            </button>
          )}
        </nav>
      )}

      {unreadable > 0 && (
        <div className="banner" role="status">
          {unreadable} kept item{unreadable === 1 ? "" : "s"} could not be read
          by this version and {unreadable === 1 ? "is" : "are"} kept untouched.
          Updating the extension usually fixes this.
        </div>
      )}

      {captures && captures.length > 0 && (
        <TemporaryInstall onBackup={() => void onExport()} />
      )}
      <FolderAccess />
      {!shelf && captures && <CopyNote count={captures.length} />}
      {!shelf && <HeldDeletesBanner captures={captures} />}
      {!shelf && <WhatChanged />}
      {!shelf && captures && captures.length > 0 && <OwnModelOffer once />}

      {toasts}

      <main>
        {captures === undefined ? (
          <Skeleton />
        ) : captures.length === 0 ? (
          shelf ? (
            <div className="no-results">
              <p className="big">Nothing in “{shelf.name}” yet.</p>
              <p className="gk-muted">
                {readOnly
                  ? "Its pictures arrive with the next update."
                  : `Open a picture in your library and add it to “${shelf.name}”, or drop files here. What others add arrives with the next sync.`}
              </p>
              <a className="gk-btn" href={shelfHref()}>
                Go to my library
              </a>
            </div>
          ) : shelves.length > 0 ? (
            // The other shelves hold pictures you can see: "empty" would not be true of what is here.
            <div className="no-results">
              <p className="big">Nothing in My library yet.</p>
              <p className="gk-muted">Your other libraries are in the chips above. Keep a picture on Reddit and it lands here.</p>
            </div>
          ) : (
            <Empty
              onSeed={import.meta.env.DEV ? () => void onSeed() : undefined}
              onImport={() => setImporting({})}
            />
          )
        ) : results.length === 0 ? (
          <div className="no-results">
            <p className="big">
              Nothing for {text.trim() ? <q>{text.trim()}</q> : "these filters"}
              .
            </p>
            <p className="gk-muted">
              Try one word, a feeling (“smug”, “panic”) or a subreddit.
            </p>
            <button type="button" className="gk-btn" onClick={clearFilters}>
              Show everything
            </button>
          </div>
        ) : (
          <>
            <p className="meta">
              <span className="count-pill">
                {/* Pictures, not files: the versions of one count once, as in the grid. */}
                {filtering ? `${results.length} of ${pictureCount}` : `${pictureCount} kept`}
              </span>
              <span className="filters">
                <span className="order" role="group" aria-label="Order">
                  {(sort === "biggest" ? [...SORTS, BIGGEST] : SORTS).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className={sort === o.id ? "on" : undefined}
                      aria-pressed={sort === o.id}
                      disabled={!!text.trim()}
                      title={text.trim() ? "Search results are ordered by how well they match" : o.title}
                      onClick={() => setSort(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </span>
                <button
                  type="button"
                  className={favouritesOnly ? "gk-chip on fav" : "gk-chip fav"}
                  aria-pressed={favouritesOnly}
                  onClick={() => setFavouritesOnly((v) => !v)}
                >
                  <Icon name="star" filled={favouritesOnly} /> Favourites
                </button>
              </span>
              {text.trim() && indexRef.current.lastWasLoose && (
                <span className="gk-muted loose">
                  Nothing for every word as typed. These come close.
                </span>
              )}
              {/* Each picture's keys are in its card; every key on the page is one press away. */}
              <span className="keys gk-muted">
                <button type="button" className="linkish" title="Every key on this page (?)" onClick={() => setShowShortcuts(true)}>
                  <Kbd>?</Kbd> keys
                </button>
              </span>
            </p>
            <div className={paneShown && !seenPane ? "browse with-pane" : "browse"}>
            <ul
              className="grid"
              // The pane follows the keyboard as it follows the mouse.
              onFocus={(e) => {
                const id = (e.target as HTMLElement).closest<HTMLElement>(".card")?.dataset.id;
                if (id && paneShown) setPaneId(id);
                // A flipped tile goes back to its top version once another tile has the keys.
                if (id && flip && rootOf(id) !== flip.root) setFlip(undefined);
              }}
              onKeyDown={(e) => {
                onGridKey(e, results.slice(0, limit), {
                  around: goAround,
                  quickCopy,
                  quickDownload,
                  save,
                  open: setSelectedId,
                  version: (c, step) => {
                    const all = versionsAt.get(c.id);
                    if (!all) return;
                    const next = all[(all.indexOf(c) + step + all.length) % all.length]!;
                    setFlip({ root: rootOf(c.id), id: next.id, held: true });
                    if (paneShown) setPaneId(next.id);
                  },
                  remove,
                  showFile: (c) => {
                    const show = folderFile(c.contentHash);
                    if (show) show();
                    else flash("No file for this one in the folder. Folder in the Control Center keeps one for each picture.");
                  },
                });
              }}
            >
              {/* One flat, keyed list, so a card keeps its element (and focus) when the ones before it change. */}
              {results.slice(0, limit).flatMap((c, i) => [
                ...(sectionAt.has(c.id)
                  ? [<SectionHead key={`head-${sectionAt.get(c.id)!.id}`} section={sectionAt.get(c.id)!} onAllUsed={() => setSort("most-used")} />]
                  : []),
                <Tile key={rootOf(c.id)} capture={c} index={i}>
                  <Card
                    capture={c}
                    blur={c.source.nsfw && !showNsfw}
                    onSelect={paneShown ? () => setPaneId(c.id) : undefined}
                    versions={versionsAt.get(c.id)}
                    onFlip={(id, held) => {
                      const root = rootOf(c.id);
                      if (id) {
                        // The selected tile keeps what it was flipped to: the pane shows the same one.
                        const selectedHere = paneShown && !!paneId && rootOf(paneId) === root;
                        setFlip({ root, id, held: held || selectedHere });
                        if (selectedHere) setPaneId(id);
                      } else if (flip?.root === root && !flip.held) setFlip(undefined);
                    }}
                    onOpen={() => {
                      setSelectedId(c.id);
                      void record({
                        kind: "library",
                        action: "open-item",
                        rank: results.indexOf(c) + 1,
                        filtered: filtering,
                      });
                    }}
                    onCopy={
                      canCopy(c) ? (el) => void quickCopy(c, el) : undefined
                    }
                    onFavourite={() =>
                      void save(c.id, (x) =>
                        withFavourite(x, !x.user.favourite),
                      )
                    }
                    onUnkeep={() => void remove(c.id)}
                    onShowFile={folderFile(c.contentHash)}
                    {...(readOnly ? { keep: { kept: keptHashes.has(c.contentHash), run: () => void onKeepInLibrary(c.id) } } : {})}
                    onDragOut={(outcome) => void dragged(c, outcome)}
                    page={page ? undefined : mainPage(c, perPage)}
                    onPage={showPage}
                    added={added(c)?.short}
                  />
                </Tile>,
              ])}
              {results.length > limit && <li ref={sentinelRef} className="sentinel" aria-hidden="true" />}
            </ul>
            {paneShown && !seenPane && paneCapture && captures && (
              <Inspector
                capture={paneCapture}
                reading={reading}
                captures={captures}
                perPage={perPage}
                pageNoun={pageNoun}
                live={!!paneId}
                readOnly={readOnly}
                onOpen={() => setSelectedId(paneCapture.id)}
                onCopy={() => void quickCopy(paneCapture, cardButton(paneCapture.id) ?? undefined)}
                onFavourite={() => void save(paneCapture.id, (x) => withFavourite(x, !x.user.favourite))}
                onNsfw={readOnly ? undefined : () => void save(paneCapture.id, (x) => withNsfw(x, !x.source.nsfw))}
                onUnkeep={() => void remove(paneCapture.id)}
                onShowFile={folderFile(paneCapture.contentHash)}
                onAround={goAround}
                onPage={showPage}
                onPickTag={(tag) => setTags([normalizeTag(tag)])}
                onFold={() => foldPane(true)}
                onLook={() => setLooking([captureFacts(paneCapture)])}
                versions={versionsOf(paneCapture)}
                onVersion={showVersion}
                added={added(paneCapture)?.long}
              />
            )}
            </div>
          </>
        )}
        {/* Under the person's own pictures, never among them, and only in their own library as it stands or as searched. */}
        {captures !== undefined && !shelf && !pivots && !favouritesOnly && !format && !site && tags.length === 0 && (
          <SeenLately query={text} showNsfw={showNsfw} toast={toast} onLook={setLooking} onPane={setSeenPane} />
        )}
      </main>

      {selected && (
        <Detail
          capture={selected}
          {...neighbours(results, selected.id, (id, index) => {
            setLimit((l) => Math.max(l, index + 1));
            setSelectedId(id);
          })}
          returnFocus={() => cardButton(focusAfterDetail.current)}
          knownTags={allTagCounts.map(([t]) => t)}
          onChange={save}
          onDelete={remove}
          onClose={() => setSelectedId(undefined)}
          onNotice={flash}
          onReload={reload}
          variants={selectedVariants}
          samePage={selectedSamePage}
          onShowPage={showPage}
          {...(captures ? { around: { captures, perPage, pageNoun, go: goAround } } : {})}
          versions={versionsOf(selected)}
          onSelect={(id) => {
            // Another version of the same picture comes to the front of its tile; anything else is just opened.
            if (rootOf(id) === rootOf(selected.id)) showVersion(id);
            setSelectedId(id);
          }}
          onPickTag={(tag) => {
            setSelectedId(undefined);
            setTags([normalizeTag(tag)]);
          }}
          readOnly={readOnly}
          added={added(selected)?.long}
          addedAt={adderNames ? selected.added?.at : undefined}
          {...(shelf
            ? { onKeepInLibrary: (id: string) => void onKeepInLibrary(id) }
            : shelves.length
              ? {
                  shelfTargets: shelves.filter((s) => !s.readOnly).map((s) => ({ id: s.id, name: s.name })),
                  onAddToShelf: (id: string, shelfId: string) =>
                    void onAddToShelf(id, shelfId),
                }
              : {})}
        />
      )}

      {showShortcuts && <Shortcuts onClose={() => setShowShortcuts(false)} />}
      {looking && <LookElsewhere picked={looking} library={(captures ?? []).map(captureFacts)} onClose={() => setLooking(undefined)} />}
      {showRemoved && (
        <RemovedSheet
          onClose={() => {
            setShowRemoved(false);
            if (location.hash === "#removed") history.replaceState(null, "", location.pathname + location.search);
          }}
          onPutBack={() => void reload()}
        />
      )}
      {showAbout && (
        <About
          onClose={() => {
            setShowAbout(false);
            if (location.hash === "#about") history.replaceState(null, "", location.pathname + location.search);
          }}
          onShortcuts={() => {
            setShowAbout(false);
            setShowShortcuts(true);
          }}
        />
      )}
      {commandBar && (
        <CommandBar
          commands={barCommands}
          findPictures={findPictures}
          onOpen={(c) => setSelectedId(c.id)}
          onCopy={(c) => void quickCopy(c)}
          onClose={() => setCommandBar(false)}
        />
      )}
      <Slot name="library.page" notice={flash} />

      {importing && (
        <ImportPanel
          initial={importing.initial}
          onClose={() => setImporting(undefined)}
          onReload={reload}
        />
      )}
      {dropping && !importing && (
        <div className="drop-hint" aria-hidden="true">
          <p>
            <Icon name="folder" />{" "}
            {shelf
              ? `Drop to add to “${shelf.name}”`
              : "Drop to add to your library"}
          </p>
        </div>
      )}
    </div>
  );
}

/** A run of cards under one heading: the top view's sections, or the groups around a picture. */
type GridSection = TopSection | { id: string; items: Capture[]; title: string; hint: string; more?: undefined };

interface FrozenOrder {
  key: string;
  ids: string;
  sections: GridSection[];
  sectioned: boolean;
}


/** A full-width row in the grid naming the section that starts after it. */
function SectionHead({ section, onAllUsed }: { section: GridSection; onAllUsed: () => void }) {
  const { title, hint } =
    "title" in section ? section : { title: SECTION_TEXT[section.id].title, hint: sectionHelp(section.id) };
  return (
    <li className="section-head" data-section={section.id}>
      {/* How the section is filled is in its help card, not beside the heading. */}
      <h2 data-help={hint} data-help-title={title}>
        {title}
      </h2>
      {section.more ? (
        <button type="button" className="linkish" onClick={onAllUsed}>
          All {section.items.length + section.more} used, most first →
        </button>
      ) : null}
    </li>
  );
}

/** ← and → in the drawer walk the current results. */
function neighbours(
  results: Capture[],
  id: string,
  go: (id: string, index: number) => void,
) {
  const index = results.findIndex((c) => c.id === id);
  if (index < 0) return {};
  const prev = results[index - 1];
  const next = results[index + 1];
  return {
    position: { index, total: results.length },
    onPrev: prev ? () => go(prev.id, index - 1) : undefined,
    onNext: next ? () => go(next.id, index + 1) : undefined,
  };
}

/** Shown only if the library takes a moment to read, so quick loads never flash it. */
function Skeleton() {
  return (
    <ul className="grid skeleton" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => (
        <li key={i}>
          <span className="ghost-card" />
        </li>
      ))}
    </ul>
  );
}

/** Cards mounted per scroll step. */
const TAGS_SHOWN = 12;
const PAGE = 120;
/** From this wide the pane sits beside the grid. */
const PANE_MIN_WIDTH = 1100;
const PANE_FOLDED = "gk-library-pane-folded";
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // Private windows: forgotten with the page.
  }
}
/** A picture's name in the "Around …" chip. */
function aroundTitle(c: Capture | undefined): string {
  const t = c?.ai?.meme?.name ?? c?.context.postTitle ?? "this picture";
  return t.length > 40 ? `${t.slice(0, 38)}…` : t;
}
/** Enough cards to fill a large screen; drawing fewer first is what makes the first screen quick. */
const FIRST = 48;

/** More changed records than this at once (an import, a sync) are read as a whole library. */
const REREAD_MAX = 200;

/**
 * Changes whenever any record is added, removed or edited. updatedAt alone
 * misses a sync that joins in another device's older edit (the merge keeps
 * the later updatedAt), so each field's stamp counts, and so do the parts no
 * stamp covers: uses, tags, and a link-only item's source found gone.
 */
const librarySignature = (list: readonly Capture[]) =>
  list
    .map((c) => `${c.id}@${c.updatedAt}${c.clock ? `~${Object.values(c.clock).join("~")}` : ""}#${c.usage.count}#${c.user.tags.length}${c.media.sourceGoneAt ? "!" : ""}`)
    .join(",");

/**
 * Rows hold different numbers of cards, so ↑ and ↓ go to the card in the
 * row above or below whose middle is nearest this one's. Past the first or
 * last row it steps out of range, which the caller clamps (↑ goes to search).
 */
function verticalStep(
  buttons: HTMLElement[],
  index: number,
  dir: 1 | -1,
): number {
  // The grid cell, not the card: a lifted or tilted card's box no longer lines up with its row.
  const box = (el: HTMLElement) => (el.closest("li") ?? el).getBoundingClientRect();
  const here = box(buttons[index]!);
  const mid = here.left + here.width / 2;
  let row: number | undefined;
  let best = dir === 1 ? buttons.length - index : -index - 1;
  let bestDistance = Infinity;
  for (let i = index + dir; i >= 0 && i < buttons.length; i += dir) {
    const r = box(buttons[i]!);
    if (Math.abs(r.top - here.top) < 2) continue;
    if (row === undefined) row = r.top;
    else if (Math.abs(r.top - row) >= 2) break;
    const distance = Math.abs(r.left + r.width / 2 - mid);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i - index;
    }
  }
  return best;
}

/** Width over height, kept to a range where a card still reads as a card. */
const clampRatio = (r: number) => Math.min(3, Math.max(0.5, r));

/** Proportions learnt from pictures that loaded without stored dimensions (videos, link-only items). */
const measuredRatios = new Map<string, number>();

/**
 * One grid cell sized to its picture's proportions. Stored dimensions are
 * used up front so nothing jumps; items without them start square and take
 * their real shape when the first picture or video frame loads.
 */
function Tile({
  capture: c,
  index,
  children,
}: {
  capture: Capture;
  index: number;
  children: ReactNode;
}) {
  const stored =
    c.media.width && c.media.height
      ? c.media.width / c.media.height
      : undefined;
  const [measured, setMeasured] = useState(() => measuredRatios.get(c.id));
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (stored || !el) return;
    const learn = (e: Event) => {
      const t = e.target;
      const w =
        t instanceof HTMLImageElement
          ? t.naturalWidth
          : t instanceof HTMLVideoElement
            ? t.videoWidth
            : 0;
      const h =
        t instanceof HTMLImageElement
          ? t.naturalHeight
          : t instanceof HTMLVideoElement
            ? t.videoHeight
            : 0;
      if (!w || !h) return;
      measuredRatios.set(c.id, w / h);
      setMeasured(w / h);
    };
    // load and loadedmetadata do not bubble, but they do pass ancestors on the way down.
    el.addEventListener("load", learn, true);
    el.addEventListener("loadedmetadata", learn, true);
    return () => {
      el.removeEventListener("load", learn, true);
      el.removeEventListener("loadedmetadata", learn, true);
    };
  }, [c.id, stored]);
  const ratio = clampRatio(stored ?? measured ?? 1);
  return (
    <li
      ref={ref}
      style={{ "--i": index % 24, "--r": ratio.toFixed(4) } as CSSProperties}
    >
      {children}
    </li>
  );
}

/** Arrow keys move between cards; the rest comes from the shared key map (ui/keymap.ts). */
function onGridKey(
  e: ReactKeyboardEvent<HTMLUListElement>,
  shown: Capture[],
  act: {
    quickCopy: (c: Capture, at?: HTMLElement) => Promise<void>;
    quickDownload: (c: Capture) => Promise<void>;
    save: (id: string, change: (c: Capture) => Capture) => Promise<void>;
    open: (id: string) => void;
    remove: (id: string) => Promise<void>;
    showFile: (c: Capture) => void;
    around: (id: string) => void;
    version: (c: Capture, step: 1 | -1) => void;
  },
) {
  const target = e.target as HTMLElement;
  if (!target.classList.contains("card-open")) return;
  const buttons = [
    ...e.currentTarget.querySelectorAll<HTMLElement>(".card-open"),
  ];
  const index = buttons.indexOf(target);
  const capture = shown[index];
  if (index < 0 || !capture) return;
  const move: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: verticalStep(buttons, index, -1),
    ArrowDown: verticalStep(buttons, index, 1),
    Home: -index,
    End: buttons.length - 1 - index,
  };
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  if (plain && e.key in move) {
    const next = index + move[e.key]!;
    e.preventDefault();
    if (next < 0 && e.key === "ArrowUp")
      document.querySelector<HTMLElement>(".search input")?.focus();
    else buttons[Math.min(Math.max(next, 0), buttons.length - 1)]?.focus();
    return;
  }
  const run: Partial<Record<ItemAction, () => void>> = {
    open: () => act.open(capture.id),
    copy: () => void (canCopy(capture) && act.quickCopy(capture, target)),
    download: () => void act.quickDownload(capture),
    favourite: () =>
      void act.save(capture.id, (x) => withFavourite(x, !x.user.favourite)),
    file: () => act.showFile(capture),
    unkeep: () => void act.remove(capture.id),
    around: () => act.around(capture.id),
    version: () => act.version(capture, e.shiftKey ? -1 : 1),
  };
  const action = actionFor("library", e);
  const go = action && run[action];
  if (!go) return;
  e.preventDefault();
  go();
}

type DragResult = "dropped" | "cancelled" | "not-ready";

function Card({
  capture: c,
  blur,
  onSelect,
  onOpen,
  onCopy,
  onFavourite,
  onUnkeep,
  onShowFile,
  keep,
  onDragOut,
  page,
  onPage,
  versions,
  onFlip,
  added,
}: {
  capture: Capture;
  blur: boolean;
  /** On a shared shelf: who added it and when ("ana · 3 Dec"), in place of where it came from. */
  added?: string | undefined;
  /** It is one of several versions of a picture (all of them, the original first): drawn as a pile, flipped through by moving across it. */
  versions?: Capture[] | undefined;
  /** Show this version in its place; none: back to the top one, unless a click or a key chose it. */
  onFlip?: (id: string | undefined, held: boolean) => void;
  /** Beside the pane: a click selects (the pane shows it) and a double click opens it big. */
  onSelect: (() => void) | undefined;
  onOpen: () => void;
  onCopy: ((at: HTMLElement) => void) | undefined;
  onFavourite: () => void;
  onUnkeep: () => void;
  /** Its copy in the folder (Settings, Folder copy), when there is one. */
  onShowFile: (() => void) | undefined;
  /** On a read-only shelf: Keep copies the picture into the personal library instead of Unkeep. */
  keep?: { kept: boolean; run: () => void };
  onDragOut: (outcome: DragResult) => void;
  /** The page it shares with other kept items: "4 from this post", one click to see them all. */
  page: { key: string; count: number } | undefined;
  onPage: (key: string) => void;
}) {
  const [live, setLive] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const leaveWatch = useRef<() => void>(undefined);
  /** The latest onFlip, for a leave noticed after this render. */
  const flipNow = useRef(onFlip);
  flipNow.current = onFlip;
  const stopWatch = () => {
    leaveWatch.current?.();
    leaveWatch.current = undefined;
  };
  useEffect(() => stopWatch, []);
  const label = c.ai?.meme?.name ?? c.context.postTitle;
  const at = versions ? versions.indexOf(c) : -1;
  return (
    <div
      ref={ref}
      className={["card", blur ? "nsfw" : "", versions ? "stacked" : ""].filter(Boolean).join(" ")}
      data-id={c.id}
      data-card={`library:${c.id}`}
      onPointerEnter={() => {
        setLive(true);
        prepareDrag(c);
      }}
      onPointerLeave={() => {
        stopWatch();
        setLive(false);
        onFlip?.(undefined, false);
      }}
      // Also where no pointerleave comes (re-rendered, scrolled away, window left): a card never keeps playing.
      onPointerOver={() => {
        if (leaveWatch.current || !ref.current) return;
        leaveWatch.current = watchLeave(ref.current, () => {
          leaveWatch.current = undefined;
          setLive(false);
          flipNow.current?.(undefined, false);
        });
        // Back after the window lost focus with the pointer still here: play again.
        if (!live) setLive(true);
      }}
      // Drag the card out to drop the whole file (animation included) into a chat, Finder or another app.
      draggable
      onPointerDown={() => prepareDrag(c)}
      onDragStart={(e) => {
        if (fillDrag(e.dataTransfer, c) === "none") {
          e.preventDefault();
          return onDragOut("not-ready");
        }
        const img = ref.current?.querySelector(".thumb .version-face.on :is(img, video)") ?? ref.current?.querySelector(".thumb img, .thumb video");
        if (img) e.dataTransfer.setDragImage(img, 24, 24);
      }}
      onDragEnd={(e) => {
        endDrag();
        onDragOut(
          e.dataTransfer.dropEffect === "none" ? "cancelled" : "dropped",
        );
      }}
    >
      <button
        type="button"
        className="card-open"
        onClick={() => {
          // The version under the pointer is the one chosen: it stays when the pointer leaves.
          if (versions) onFlip?.(c.id, true);
          (onSelect ?? onOpen)();
        }}
        onDoubleClick={onSelect ? onOpen : undefined}
        onFocus={() => setLive(true)}
        onBlur={() => setLive(false)}
        aria-label={`Open ${label ?? "kept item"}${versions ? `, version ${at + 1} of ${versions.length}` : ""}`}
      >
        <span
          className="thumb"
          // Moving across a pile flips through its versions, like scrubbing a film strip.
          onPointerMove={
            versions && onFlip
              ? (e) => {
                  if (e.pointerType !== "mouse" || e.buttons) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  const i = Math.min(versions.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * versions.length)));
                  if (i !== at) onFlip(versions[i]!.id, false);
                }
              : undefined
          }
        >
          {/* Every version of a pile stays loaded, so flipping never shows an empty frame. */}
          {versions ? (
            versions.map((v) => (
              <span key={v.id} className={v === c ? "version-face on" : "version-face"}>
                <Thumb capture={v} live={v === c && live && !blur} />
              </span>
            ))
          ) : (
            <Thumb capture={c} live={live && !blur} />
          )}
          {versions && (
            <span className="version-ticks" aria-hidden="true">
              {versions.map((v) => (
                <i key={v.id} className={v === c ? "on" : undefined} />
              ))}
            </span>
          )}
          {blur && <span className="nsfw-label">NSFW</span>}
        </span>
        <span className="caption">
          <span className="where-row">
            <span className="where" {...(added ? { title: `Added by ${added}` } : {})}>
              {added ?? placeLabel(c.source)}
            </span>
            {/* Only what changes a choice stays on the card: VIDEO. The rest is in its hover card. */}
            {tileBadge(c.media) && <span className="type-badge">{tileBadge(c.media)}</span>}
            {versions && (
              <span className="page-badge versions-badge" title={`${versions.length} versions of one picture. Move across it, or press V, to flip through them.`}>
                {versions.length} versions
              </span>
            )}
            {page && !versions && (
              <span
                className="page-badge"
                onClick={(e) => {
                  e.stopPropagation();
                  onPage(page.key);
                }}
              >
                <span className="long">{page.count} from this {pageNoun(page.key)}</span>
                <span className="short">{page.count} in {pageNoun(page.key)}</span>
              </span>
            )}
          </span>
        </span>
      </button>
      <span className="quick" aria-hidden={!live}>
        {onCopy && (
          <button
            type="button"
            tabIndex={-1}
            className="quick-btn copy"
            title="Copy (C)"
            aria-label="Copy"
            onClick={() => ref.current && onCopy(ref.current)}
          >
            <Icon name="copy" />
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          className={c.user.favourite ? "quick-btn star on" : "quick-btn star"}
          title={c.user.favourite ? "Unfavourite (F)" : "Favourite (F)"}
          aria-label={c.user.favourite ? "Unfavourite" : "Favourite"}
          onClick={onFavourite}
        >
          <Icon name="star" filled={c.user.favourite} />
        </button>
        {onShowFile && (
          <button type="button" tabIndex={-1} className="quick-btn file" title="Show the file in its folder (S)" aria-label="Show file" onClick={onShowFile}>
            <Icon name="folder" />
          </button>
        )}
        {keep ? (
          !keep.kept && (
            <button type="button" tabIndex={-1} className="quick-btn keep" title="Keep in my library" aria-label="Keep in my library" onClick={keep.run}>
              <Icon name="plus" /> Keep
            </button>
          )
        ) : (
          <button
            type="button"
            tabIndex={-1}
            className="quick-btn unkeep"
            title="Unkeep (Del). You can undo it."
            aria-label="Unkeep"
            onClick={onUnkeep}
          >
            <Icon name="close" />
          </button>
        )}
      </span>
      {keep?.kept && (
        <span className="kept-flag">
          <Icon name="check" /> Kept
        </span>
      )}
      {c.user.favourite && (
        <span className="star-flag" aria-label="favourite">
          ★
        </span>
      )}
    </div>
  );
}

function Empty({
  onSeed,
  onImport,
}: {
  onSeed: (() => void) | undefined;
  onImport: () => void;
}) {
  return (
    <div className="empty">
      <img
        className="empty-logo"
        src={logoUrl}
        alt=""
        width={120}
        height={120}
      />
      <h2>{moment("libraryEmpty")}</h2>
      <p className="gk-muted">
        Three moves and you’ll never screenshot a meme again.
      </p>
      <ol className="steps">
        <li>
          <span className="step-n">1</span>
          <span>
            <b>Hover</b> any picture or GIF on Reddit.
          </span>
        </li>
        <li>
          <span className="step-n">2</span>
          <span>
            Hit <span className="keep-chip">Keep</span>.
          </span>
        </li>
        <li>
          <span className="step-n">3</span>
          <span>
            In any reply box, press <PickerShortcut /> and paste.
          </span>
        </li>
      </ol>
      <div className="empty-actions">
        <a
          className="gk-btn primary"
          href="https://www.reddit.com/r/reactiongifs/"
          target="_blank"
          rel="noreferrer"
        >
          Go find a reaction <Icon name="external" />
        </a>
        <button type="button" className="gk-btn" onClick={onImport}>
          <Icon name="folder" /> Import your memes
        </button>
        {onSeed && (
          <button type="button" className="gk-btn" onClick={onSeed}>
            Add demo items
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * A temporary Firefox add-on is removed when Firefox quits, and its library
 * with it unless Firefox was told to keep add-on data. Said plainly, with a
 * backup button, until the extension is installed for good.
 */
/**
 * "Not now" on the temporary add-on banner holds until Firefox quits or the
 * temporary add-on is loaded again: session storage is cleared by both.
 */
const TEMPORARY_NOT_NOW_KEY = "gonnakeepthis:temporary-not-now";
/** What a search outside can go on for a kept picture. */
const captureFacts = (c: Capture): Facts => ({
  name: c.ai?.meme?.name,
  texts: [c.context.mediaText, c.context.postTitle, c.ai?.imageText, c.context.parentText, c.context.caption, c.context.flair],
  tags: c.user.tags,
  community: c.source.community,
  site: c.source.site,
});

const sessionArea = () => (browser.storage as unknown as { session?: typeof browser.storage.local }).session;

/** Test builds carry an id of their own, so their library is not the installed copy's (wxt.config.ts). */
declare const __GK_TEST_ID__: string | undefined;
const TEST_BUILD_ID = typeof __GK_TEST_ID__ === "string" ? __GK_TEST_ID__ : "";

function TemporaryInstall({ onBackup }: { onBackup: () => void }) {
  const [shown, setShown] = useState(false);
  const testBuild = browser.runtime.id === TEST_BUILD_ID;
  useEffect(() => {
    if (!navigator.userAgent.includes("Firefox")) return;
    void (async () => {
      if ((await installType()) !== "development") return;
      const dismissed = await sessionArea()
        ?.get(TEMPORARY_NOT_NOW_KEY)
        .then((got) => got[TEMPORARY_NOT_NOW_KEY] === true)
        .catch(() => false);
      if (dismissed) return;
      setShown(true);
      void record({ kind: "library", action: "backup-nudge" });
    })();
  }, []);
  const notNow = () => {
    setShown(false);
    void sessionArea()?.set({ [TEMPORARY_NOT_NOW_KEY]: true }).catch(console.warn);
  };
  if (!shown) return null;
  return (
    <div
      className="banner temporary"
      role="status"
      data-testid="temporary-install"
    >
      {testBuild ? (
        <p>
          This is a test build, with a library of its own. Your everyday
          library stays with the installed GonnaKeepThis: turn that one off
          while testing, never remove it. Firefox removes this test build when
          it quits, and its library goes with it.
        </p>
      ) : (
        <p>
          This is a temporary add-on. Firefox removes it when it quits, and your
          library goes with it unless Firefox keeps add-on data.
        </p>
      )}
      <details>
        <summary>{testBuild ? "Bring your library here" : "Keep the library"}</summary>
        <ol>
          {testBuild && (
            <li>
              Connect the same sync in the Control Center, Sync, or drop the
              folder your library is copied to onto this page.
            </li>
          )}
          <li>
            For good: install the signed file (gonnakeepthis-….xpi) from Add-ons
            and themes, gear menu, Install Add-on From File. It stays across
            restarts and updates install over it.
          </li>
          <li>
            Until then: in about:config set{" "}
            <code>extensions.webextensions.keepStorageOnUninstall</code> and{" "}
            <code>extensions.webextensions.keepUuidOnUninstall</code> to true,
            so the temporary add-on finds its library again.
          </li>
        </ol>
      </details>
      <div className="banner-actions">
        <button type="button" className="gk-btn small" onClick={onBackup}>
          Back up now
        </button>
        <button
          type="button"
          className="gk-btn small ghost"
          onClick={notNow}
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/** The picked folder for the folder copy waits for Chrome's OK again (lib/folder-handle.ts). */
function FolderAccess() {
  const [name, setName] = useState<string>();
  useEffect(() => {
    const read = async () => {
      const got = await browser.storage.local.get([
        FOLDER_KEY,
        FOLDER_ACCESS_KEY,
      ]);
      const settings = parseFolderSettings(got[FOLDER_KEY]);
      setName(
        got[FOLDER_ACCESS_KEY] === true &&
          settings.enabled &&
          settings.place === "directory"
          ? settings.directoryName || "the folder"
          : undefined,
      );
    };
    void read().catch(() => undefined);
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (
        area === "local" &&
        (FOLDER_KEY in changes || FOLDER_ACCESS_KEY in changes)
      )
        void read().catch(() => undefined);
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, []);
  if (!name) return null;
  const allow = () =>
    void allowFolderAgain().then(async (ok) => {
      if (!ok) return;
      await platform().storage.set({ [FOLDER_ACCESS_KEY]: false });
      void browser.runtime.sendMessage({ type: FOLDER_MIRROR_MESSAGE });
    });
  return (
    <div className="banner" role="status" data-testid="folder-access">
      <p>
        Folder is paused: Chrome wants your OK again before writing
        into {name}.
      </p>
      <div className="banner-actions">
        <button type="button" className="gk-btn small primary" onClick={allow}>
          Allow
        </button>
      </div>
    </div>
  );
}

/** What to call a page in "4 from this …". */
/** The noun of the page an item shares with the most others ("post", "video"), for "From the same …". */
/**
 * The library's one door to the Control Center, top right: a status pill
 * saying whether anything needs the person (the same line the Control Center
 * shows), which opens it in a tab, on the sheet that needs them if one does.
 */
function ControlCenterPill() {
  const [overall, setOverall] = useState<Overall>();
  useEffect(() => {
    const p = platform();
    let live = true;
    const read = () => void readStatuses(p).then((rows) => live && setOverall(overallStatus(rows)));
    read();
    // The same triggers as the Control Center, so the two never disagree: a
    // stored change, a permission granted elsewhere, coming back to this tab.
    const stops = [p.storage.watch(watchKeys(), read), p.permissions.onAdded(read)];
    window.addEventListener("focus", read);
    return () => {
      live = false;
      stops.forEach((s) => s());
      window.removeEventListener("focus", read);
    };
  }, []);
  const first = overall?.needs[0];
  return (
    <StatusPill
      state={overall?.state ?? "ready"}
      onClick={() => void (first ? platform().pages.open(`${CONTROL_CENTER_PATH}#${sheetHash({ sheet: first })}`) : platform().pages.openSettings())}
    >
      {overall && overall.state !== "needs-you" ? (
        <>
          <Icon name="gear" /> {TERMS.controlCenter}
        </>
      ) : (
        (overall?.line ?? TERMS.controlCenter)
      )}
    </StatusPill>
  );
}

/** A file name's words for an export of what is shown: the search and the tags, or "selection". */
function exportWords(text: string, tags: readonly string[]): string {
  const words = [text, ...tags]
    .join(" ")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
    .replace(/-$/, "");
  return words || "selection";
}
