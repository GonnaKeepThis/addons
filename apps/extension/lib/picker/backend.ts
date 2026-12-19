import { bytesToBase64 } from "@gonnakeepthis/ai";
import { type Capture, loadMedia, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { INTENT_VOCABULARY } from "@gonnakeepthis/ai/vocabulary";
import {
  allTags,
  aroundCounts,
  aroundSections,
  type DiaryEntry,
  sendName,
  stripMetadata,
  itemSummary,
  LibraryIndex,
  pageKey,
  stripTagCounts,
  topSections,
  matchedFields,
  situationOf,
  SuggestModel,
  type Suggestion,
  withUse,
  wordCount,
  versionRoots,
  versionSections,
  versionTiles,
  versionWord,
} from "@gonnakeepthis/library";
import { placeLabel } from "../site-labels";
import { aroundWords, pageNounOf } from "../around-words";
import { SCOPE_ALL, SCOPE_MINE, type PickerScopes } from "./scopes";
import { type SentHere, stepAside } from "./sent-here";
import { memoryOrder, type PickerOrder, type PickerOrderStore } from "./order";
import { aiFact, type ReadingAi } from "../ai-core/reads-words";
import type {
  FinderSection,
  PickerAroundRequest,
  PickerAroundResponse,
  PickerFileRequest,
  PickerFileResponse,
  PickerItem,
  PickerRequest,
  PickerScope,
  PickerSearchRequest,
  PickerSearchResponse,
  PickerUsedRequest,
  PickerUsedResponse,
} from "./messages";

export interface PickerImages {
  /**
   * A small still as a data: URL, or undefined if the file cannot be decoded
   * here. The file is loaded only when no stored thumbnail exists.
   */
  thumbnail(capture: Capture, loadFile: () => Promise<Blob | undefined>): Promise<string | undefined>;
  /** A PNG of the picture, the first frame for animations. */
  toPng(file: Blob, capture: Capture): Promise<Blob>;
  /** A GIF as a short muted MP4, for a chat that would make a pasted GIF still. */
  toVideo?(gif: Blob): Promise<Blob>;
}

const MAX_LIMIT = 60;
/** The in-page picker's sections when nothing is typed: Recent is one row of its grid. */
const PICKER_SECTIONS = { recent: 4, goTos: 8, justKept: 4 };
/** In the reply-suggested order, what was sent here goes after the first two rows. */
const SUGGESTED_KEEP_FIRST = 8;
/** The popup's "Recent" row, and how many tags its chip row offers. */
const RECENT_SHOWN = 5;
const TAGS_SHOWN = 16;
const isMoving = (c: Capture) => c.media.animated === true || c.media.mimeType.startsWith("video/") || c.media.mimeType === "image/gif";
const THUMB_CACHE = 300;
/** Pictures made on the device have no address of their own: their source is what they were made from. */
export const madeKind = (c: Capture): PickerItem["made"] => (c.made ? "cut" : c.edited ? "edit" : undefined);
/**
 * Larger originals are not sent to the page just to play on hover; the tile
 * keeps its still. Big enough for what the GIF maker makes (its size meter
 * goes to 16 MB), so a cut plays like any GIF. The popup and sidebar read
 * the library themselves and have no cap.
 */
export const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;

const VOCABULARY: ReadonlySet<string> = new Set(INTENT_VOCABULARY);

/** Where the picker's suggestions get their switch and report their picks. */
export interface PickerSuggestHooks {
  enabled(): Promise<boolean>;
  /** A pick while replying: its 1-based rank in the suggested order and in plain frecency order. */
  picked(suggestedRank: number, plainRank: number): Promise<void>;
}

/** The usage diary (lib/diary.ts). `keepWords`: whether the user allowed their search words in it. */
export interface PickerDiary {
  record(entry: DiaryEntry): Promise<void>;
  keepWords(): Promise<boolean>;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Answers the in-page picker. The library is read once and then kept while
 * the worker lives: libraryChanged() (every context's writes, see
 * lib/storage.ts onLibraryChange) updates it, and a new picker session
 * checks the count, so a missed change is read again instead of shown
 * stale. Reading 5,000 records costs ~150 ms, which a picker that opens in
 * under 200 ms cannot pay on every open. Thumbnails are cached in memory;
 * MV3 may drop them with the worker, which only costs a re-read.
 */
export class PickerBackend {
  #index: LibraryIndex | undefined;
  #session = "";
  #scope = SCOPE_ALL;
  /** The shelves the index was built with; another set is another library. */
  #shelfKey = "";
  /** Changed records not yet read again, or "all" when the index must be rebuilt. */
  #dirty: Set<string> | "all" = new Set();
  /** The read in progress, so a search arriving during prepare() waits for it instead of reading twice. */
  #building: Promise<LibraryIndex> | undefined;
  #warmTimer: ReturnType<typeof setTimeout> | undefined;
  /** Stored records and indexed ones when the index was built; see #countMatches. */
  #counted: { stored: number; indexed: number } | undefined;
  #shelvesOf = new Map<string, string[]>();
  #addedBy = new Map<string, string>();
  /** Built from the index on the first reply-aware request of a session; dropped when a use changes it. */
  #model: SuggestModel | undefined;
  readonly #thumbs = new Map<string, string | undefined>();

  constructor(
    private readonly storage: StorageProvider,
    private readonly images: PickerImages,
    private readonly now: () => Date = () => new Date(),
    /** Whether a link-only item's file is kept once it is used (Settings > Saving). */
    private readonly keepOnUse: () => Promise<boolean> = async () => false,
    private readonly suggestions: PickerSuggestHooks = { enabled: async () => true, picked: async () => {} },
    private readonly diary?: PickerDiary,
    /** The shelves (lib/picker/scopes.ts); without them the picker searches `storage` alone. */
    private readonly scopes?: PickerScopes,
    /** What was sent in which conversation today. */
    private readonly sentHere?: SentHere,
    /** The order last chosen in any picker. */
    private readonly orders: PickerOrderStore = memoryOrder(),
    /** The connected AI that reads keeps somewhere else, for the picture card's AI row; none: no such row. */
    private readonly reading: () => Promise<ReadingAi | undefined> = async () => undefined,
  ) {}

  #readingAt = 0;
  #readingNow: Promise<ReadingAi | undefined> | undefined;
  /** Asked once for a screenful of cards, not once per card. */
  #reading(): Promise<ReadingAi | undefined> {
    const now = Date.now();
    if (!this.#readingNow || now - this.#readingAt > 2000) {
      this.#readingAt = now;
      this.#readingNow = this.reading().catch(() => undefined);
    }
    return this.#readingNow;
  }

  handle(request: PickerRequest): Promise<PickerSearchResponse | PickerFileResponse | PickerUsedResponse | PickerAroundResponse> {
    switch (request.type) {
      case "gonnakeepthis/picker-around":
        return this.around(request);
      case "gonnakeepthis/picker-search":
        return this.search(request);
      case "gonnakeepthis/picker-file":
        return this.file(request);
      case "gonnakeepthis/picker-used":
        return this.used(
          request.id,
          {
            ...(request.site ? { site: request.site } : {}),
            ...(request.replyTo ? { replyTo: request.replyTo } : {}),
            // The words that found it: search weighs them like the person's own tags.
            ...(request.text?.trim() ? { query: request.text.trim() } : {}),
          },
          request,
        );
    }
  }

  /** The doors around one picture, with how many each leads to, for the Peek. */
  async around(request: PickerAroundRequest): Promise<PickerAroundResponse> {
    try {
      const { scope } = await this.#scopeFor({ type: "gonnakeepthis/picker-search", text: "", limit: 1, have: [], session: request.session, ...(request.scope ? { scope: request.scope } : {}) });
      const index = await this.#indexFor(request.session, scope);
      const anchor = index.get(request.id);
      if (!anchor) return { ok: false, error: "It is not in the library any more." };
      const counts = aroundCounts(anchor, index.all());
      const noun = pageNounOf(anchor);
      const doors = (["like", "page", "place", "tags"] as const)
        .filter((id) => counts[id] > 0)
        .map((id) => ({ id, count: counts[id], title: aroundWords(id, anchor, noun).title }));
      return { ok: true, doors };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  async search(request: PickerSearchRequest): Promise<PickerSearchResponse> {
    try {
      return await this.#search(request);
    } finally {
      // The text index (~120 ms at 5,000) is built once this answer is on its way, before the first key usually comes.
      clearTimeout(this.#warmTimer);
      this.#warmTimer = setTimeout(() => this.#index?.warm(), 20);
    }
  }

  async #search(request: PickerSearchRequest): Promise<PickerSearchResponse> {
    try {
      const { scope, chips } = await this.#scopeFor(request);
      const index = await this.#indexFor(request.session, scope);
      const extra = chips ? { scopes: chips, scope } : {};
      const limit = Math.max(1, Math.min(MAX_LIMIT, request.limit));
      const have = new Set(request.have);
      const order = await this.#orderFor(request, request.browse?.sort);
      // Around a picture comes before browsing: the popup's doors ask for it too.
      if (request.browse && !request.around) return { ok: true, ...(await this.#browse(index, request, request.browse, order, limit, have)), order, ...extra };
      const offset = request.offset ?? request.browse?.offset ?? 0;
      /** One page of `list`, from where the picker's grid ends. */
      const page = <T,>(list: readonly T[]) => list.slice(offset, offset + limit);
      // Sections and the reply order describe the whole list: sent with the first page only.
      const first = offset === 0;
      const now = this.now();
      const sent = request.chat && this.sentHere ? await this.sentHere.recent(request.chat, now).catch(() => new Map<string, string>()) : new Map<string, string>();
      const isSent = (c: Capture) => sent.has(c.id);
      // A picture and what was made from it are one tile (versions.ts): the list is folded before it is paged.
      const roots = versionRoots(index.all());
      const versionsAt = new Map<string, Capture[]>();
      const fold = <S extends { items: Capture[] }>(sections: S[], ranked = false): S[] => {
        const folded = versionSections(sections, roots, ranked);
        for (const [id, all] of folded.versions) versionsAt.set(id, all);
        return folded.sections;
      };
      const flat = (list: Capture[], ranked = false) => fold([{ items: list }], ranked)[0]?.items ?? [];
      const item = (c: Capture, why?: string) => this.#tile(c, have, versionsAt.get(c.id), roots, why, sent);
      const anchor = request.around ? index.get(request.around.id) : undefined;
      if (request.around && anchor) {
        // Around one picture: closest first, or one group of it; the rest in the order chosen.
        const only = request.around.only;
        let groups = aroundSections(anchor, index.search({ sort: order === "top" ? "newest" : order, now }), index.all());
        if (only) groups = [{ id: only, items: [anchor, ...(groups.find((g) => g.id === only)?.items ?? []).filter((c) => c.id !== anchor.id)] }];
        // The picture it is around leads, so in its own pile it is the one on top.
        groups = fold(groups, true);
        const results = groups.flatMap((g) => g.items);
        const items = await Promise.all(page(results).map((c) => item(c)));
        const noun = pageNounOf(anchor);
        const sections = first && groups.length > 1 ? groups.map((g) => ({ id: g.id, count: g.items.length, title: aroundWords(g.id, anchor, noun).title })) : undefined;
        return { ok: true, items, total: results.length, order, ...(sections ? { sections } : {}), ...extra };
      }
      const text = request.text.trim();
      if (text) {
        // Typed: what matches, as it matches; sent ones only marked.
        // The best match of a picture's versions is the one on top.
        const results = flat(index.search({ text: request.text, sort: "frecent", now }), true);
        const close = index.lastWasLoose;
        const items = await Promise.all(page(results).map((c) => item(c)));
        return { ok: true, items, total: results.length, order, ...(close ? { close } : {}), ...extra };
      }
      if (order !== "top") {
        // An order chosen by hand: just that order; sent ones only marked.
        const results = flat(index.search({ sort: order, now }));
        const items = await Promise.all(page(results).map((c) => item(c)));
        return { ok: true, items, total: results.length, order, ...extra };
      }
      const suggested = request.replyTo ? await this.#suggest(request.replyTo) : undefined;
      // What was kept from this very page comes first when nothing is typed: answering in the thread it came from.
      const here = keptHere(index, request.page);
      const hereIds = new Set(here.map((c) => c.id));
      const notHere = (c: Capture) => !hereIds.has(c.id);
      if (suggested) {
        const ordered = stepAside(suggested, (s) => isSent(s.capture), SUGGESTED_KEEP_FIRST).filter((s) => notHere(s.capture));
        // Why a picture was suggested holds for its pile: the reason of the first of its versions.
        const whys = new Map<string, string>();
        for (const s of ordered) if (s.fromContext && !whys.has(roots.get(s.capture.id) ?? s.capture.id)) whys.set(roots.get(s.capture.id) ?? s.capture.id, s.why);
        const parts = fold([
          { id: "here" as const, items: here },
          { id: "rest" as const, items: ordered.map((s) => s.capture) },
        ]);
        const all = parts.flatMap((p) => p.items);
        const items = await Promise.all(page(all).map((c) => item(c, parts[0]?.id === "here" && parts[0].items.includes(c) ? undefined : whys.get(roots.get(c.id) ?? c.id))));
        const sections = parts[0]?.id === "here" && first ? { sections: parts.map((p) => ({ id: p.id, count: p.items.length })) } : {};
        return { ok: true, items, total: all.length, suggested: true, order, ...sections, ...extra };
      }
      // Nothing typed: Recent, your go-tos, just kept, everything else; in each, what was sent here goes last.
      let top: Array<{ id: FinderSection["id"]; items: Capture[] }> = topSections(index.search({ sort: "newest" }).filter(notHere), now.getTime(), PICKER_SECTIONS).map((t) => ({
        ...t,
        items: stepAside(t.items, isSent, Infinity),
      }));
      if (here.length) top.unshift({ id: "here", items: here });
      top = fold(top);
      const results = top.flatMap((t) => t.items);
      const items = await Promise.all(page(results).map((c) => item(c)));
      const sections = top.length > 1 && first ? top.map((t) => ({ id: t.id, count: t.items.length })) : undefined;
      return { ok: true, items, total: results.length, order, ...(sections ? { sections } : {}), ...extra };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  /** The popup and sidebar: an order, filters, pages, and sections on the first page of "top". */
  async #browse(index: LibraryIndex, request: PickerSearchRequest, browse: NonNullable<PickerSearchRequest["browse"]>, order: PickerOrder, limit: number, have: Set<string>) {
    const now = this.now();
    const everything = index.search({});
    const text = request.text.trim();
    let list = index.search({
      ...(text ? { text } : {}),
      ...(browse.tag ? { tags: [browse.tag] } : {}),
      ...(browse.favourites ? { favouritesOnly: true } : {}),
      sort: text ? "frecent" : order === "top" ? "newest" : order,
      now,
    });
    const close = !!text && index.lastWasLoose;
    if (browse.moving) list = list.filter((c) => isMoving(c));
    // One tile per picture: its versions fold under the one used last (the best match, when words were typed).
    const roots = versionRoots(index.all());
    let versionsAt = new Map<string, Capture[]>();
    let sections: FinderSection[] | undefined;
    if (!text && order === "top") {
      // Recent (the last few sent, like a sticker tray), go-tos, just kept, everything else.
      const folded = versionSections(topSections(list, now.getTime(), { recent: browse.recent ?? RECENT_SHOWN }), roots);
      const top = folded.sections;
      versionsAt = folded.versions;
      list = top.flatMap((t) => t.items);
      const all: FinderSection[] = top.map((t) => ({ id: t.id, count: t.items.length }));
      // One plain list needs no headings.
      if (all.length > 1) sections = all;
    } else {
      const folded = versionTiles(list, roots, !!text);
      list = folded.tiles;
      versionsAt = folded.versions;
    }
    const offset = request.offset ?? browse.offset ?? 0;
    const items = await Promise.all(list.slice(offset, offset + limit).map((c) => this.#tile(c, have, versionsAt.get(c.id), roots)));
    return {
      items,
      total: list.length,
      all: everything.length,
      ...(close ? { close } : {}),
      ...(sections && offset === 0 ? { sections } : {}),
      ...(browse.wantTags ? { tags: stripTagCounts(everything).slice(0, TAGS_SHOWN) } : {}),
    };
  }

  /** The order asked for (then remembered for every picker), else an older popup's own, else the one last chosen, else Top. */
  async #orderFor(request: PickerSearchRequest, legacy?: PickerOrder): Promise<PickerOrder> {
    if (legacy && !request.order) return legacy;
    if (request.order) {
      if (request.order !== (await this.orders.read().catch(() => undefined))) await this.orders.write(request.order).catch(() => undefined);
      return request.order;
    }
    return (await this.orders.read().catch(() => undefined)) ?? "top";
  }

  /** The scope asked for, else the one last used on this site, else the start shelf, else everything; and the chips, when there are shelves. */
  async #scopeFor(request: PickerSearchRequest): Promise<{ scope: string; chips?: PickerScope[] }> {
    const shelves = this.scopes ? await this.scopes.shelves() : [];
    if (!this.scopes || !shelves.length) return { scope: SCOPE_ALL };
    const chips: PickerScope[] = [{ id: SCOPE_ALL, name: "All" }, { id: SCOPE_MINE, name: "Mine" }, ...shelves];
    const known = (s: string | undefined): s is string => !!s && chips.some((c) => c.id === s);
    let scope = request.scope;
    if (known(scope)) {
      if (request.host) await this.scopes.remember(request.host, scope).catch(() => undefined);
    } else {
      const remembered = request.host ? await this.scopes.remembered(request.host).catch(() => undefined) : undefined;
      // Else the shelf chosen to start in ("Picker starts in"), else everything.
      const start = known(remembered) ? undefined : await this.scopes.start().catch(() => undefined);
      scope = known(remembered) ? remembered : known(start) ? start : SCOPE_ALL;
    }
    return { scope, chips };
  }

  /**
   * Something changed the library (any context). Records of the plain
   * library are read again on the next search; with shelves joined, or after
   * a reset, the next search reads everything.
   */
  libraryChanged(change: { kind: "upsert" | "delete"; ids: string[] } | { kind: "reset" }): void {
    if (!this.#index && !this.#building) return;
    if (change.kind === "reset" || this.#shelvesOf.size || this.#scope !== SCOPE_ALL || this.#dirty === "all") this.#dirty = "all";
    else for (const id of change.ids) this.#dirty.add(id);
    this.#model = undefined;
  }

  /** Starts reading the library (the picker is about to open), so the first search finds it ready. */
  prepare(): void {
    void this.#scopeFor({ type: "gonnakeepthis/picker-search", text: "", limit: 1, have: [], session: this.#session })
      .then(({ scope }) => this.#indexFor(this.#session, scope))
      .catch(() => undefined);
  }

  async #indexFor(session: string, scope = SCOPE_ALL): Promise<LibraryIndex> {
    const shelfKey = this.scopes ? (await this.scopes.shelves()).map((p) => p.id).join(" ") : "";
    if (this.#index && scope === this.#scope && shelfKey === this.#shelfKey && this.#dirty !== "all") {
      if (this.#dirty.size) await this.#reread(this.#index, this.#dirty);
      // A new session: a change no one announced (another worker's write, a lost message) shows as a count that differs.
      if (session !== this.#session && !this.#shelvesOf.size && scope === SCOPE_ALL && !(await this.#countMatches(this.#index))) this.#dirty = "all";
      else {
        // The suggestion model weighs by the clock; a new session starts it afresh.
        if (session !== this.#session) this.#model = undefined;
        this.#session = session;
        return this.#index;
      }
    }
    this.#building ??= this.#build(scope, shelfKey).finally(() => (this.#building = undefined));
    const index = await this.#building;
    this.#session = session;
    return index;
  }

  async #build(scope: string, shelfKey: string): Promise<LibraryIndex> {
    // Changes announced while reading are read again afterwards.
    this.#dirty = new Set();
    const counted = await this.#count();
    let index: LibraryIndex;
    if (this.scopes) {
      const listing = await this.scopes.captures(scope);
      index = new LibraryIndex(listing.captures);
      this.#shelvesOf = listing.shelvesOf;
      this.#addedBy = listing.addedBy ?? new Map();
    } else {
      index = new LibraryIndex(await this.storage.listCaptures());
    }
    this.#index = index;
    this.#counted = counted === undefined ? undefined : { stored: counted, indexed: index.size };
    this.#scope = scope;
    this.#shelfKey = shelfKey;
    this.#model = undefined;
    return index;
  }

  async #reread(index: LibraryIndex, ids: Set<string>): Promise<void> {
    const todo = [...ids];
    ids.clear();
    await Promise.all(
      todo.map(async (id) => {
        const capture = await this.storage.getCapture(id);
        if (capture) index.upsert(capture);
        else index.remove(id);
      }),
    );
  }

  /** How many records the plain library has, without reading them (unreadable ones included). */
  async #count(): Promise<number | undefined> {
    const storage = this.storage as StorageProvider & { count?(): Promise<number | undefined> };
    return storage.count ? storage.count().catch(() => undefined) : undefined;
  }

  /** Whether the stored count moved exactly as the index did since it was built. */
  async #countMatches(index: LibraryIndex): Promise<boolean> {
    if (!this.#counted) return true;
    const now = await this.#count();
    return now === undefined || now - this.#counted.stored === index.size - this.#counted.indexed;
  }

  /** The library ordered for this reply, or undefined when suggestions are off or nothing in the comment is usable. */
  async #suggest(replyTo: string): Promise<Suggestion[] | undefined> {
    if (!this.#index || !(await this.suggestions.enabled())) return undefined;
    this.#model ??= new SuggestModel(this.#index.search({ sort: "newest" }), this.now(), VOCABULARY);
    if (!this.#model.read(replyTo).usable) return undefined;
    const ranked = this.#model.suggest(replyTo);
    return ranked.some((s) => s.fromContext) ? ranked : undefined;
  }

  /**
   * Notes where the picked item stood in both orders, before the use itself
   * changes them. When the comment gave suggestions nothing to go on, the
   * picker showed the plain order, and the pick counts with equal ranks:
   * leaving those out would flatter the suggestions.
   */
  async #measure(id: string, replyTo: string): Promise<{ suggested: number; plain: number } | undefined> {
    if (!this.#index || !(await this.suggestions.enabled())) return undefined;
    const p = this.#index.search({ sort: "frecent", now: this.now() }).findIndex((c) => c.id === id) + 1;
    const suggested = await this.#suggest(replyTo);
    const s = suggested ? suggested.findIndex((x) => x.capture.id === id) + 1 : p;
    if (!(s > 0 && p > 0)) return undefined;
    await this.suggestions.picked(s, p);
    return { suggested: s, plain: p };
  }

  async file(request: PickerFileRequest): Promise<PickerFileResponse> {
    try {
      const capture = await this.storage.getCapture(request.id);
      if (!capture) return { ok: false, error: "This item is no longer in the library." };
      // A preview plays while a tile is hovered or selected: not a use, so a link-only file is not kept.
      const preview = request.as === "preview";
      const loaded = await loadMedia(this.storage, capture, { keep: !preview && (await this.keepOnUse()), now: this.now });
      if (!loaded.ok) return { ok: false, error: loaded.reason === "gone" ? `${loaded.error} The thread may still have it.` : loaded.error };
      const file = loaded.file;
      if (preview && (!loaded.verified || file.size > MAX_PREVIEW_BYTES)) return { ok: false, error: "No preview for this one." };
      if (request.as === "video") {
        if (capture.media.mimeType !== "image/gif" || !this.images.toVideo) return { ok: false, error: "Only a GIF can go as a video." };
        const video = await this.images.toVideo(file);
        // Made here from the GIF: nothing to strip, and it is named after it.
        return { ok: true, mimeType: "video/mp4", data: bytesToBase64(new Uint8Array(await video.arrayBuffer())), name: sendName(capture).replace(/\.[^.]+$/, ".mp4") };
      }
      const out = request.as === "png" && file.type !== "image/png" ? await this.images.toPng(file, capture) : file;
      const mimeType = request.as === "png" ? "image/png" : capture.media.mimeType;
      // A clean exit: what goes into a reply has a plain name and no metadata. The kept original is not touched.
      const name = request.as === "png" ? sendName(capture).replace(/\.[^.]+$/, ".png") : sendName(capture);
      const bytes = new Uint8Array(await out.arrayBuffer());
      return { ok: true, mimeType, data: bytesToBase64(preview ? bytes : stripMetadata(bytes, mimeType)), name };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  async used(id: string, where: { site?: string; replyTo?: string; query?: string } = {}, request?: Partial<PickerUsedRequest>): Promise<PickerUsedResponse> {
    try {
      if (request?.chat && this.sentHere) await this.sentHere.add(request.chat, id, this.now()).catch((error) => console.warn("GonnaKeepThis: sent here", error));
      const ranks = where.replyTo
        ? await this.#measure(id, where.replyTo).catch((error) => void console.warn("GonnaKeepThis: suggestion stats", error))
        : undefined;
      if (this.diary) await this.#record(id, where, request ?? {}, ranks ?? undefined).catch((error) => console.warn("GonnaKeepThis: diary", error));
      const updated = await updateCapture(this.storage, id, (c) => withUse(c, this.now(), where));
      if (!updated) return { ok: false, error: "This item is no longer in the library." };
      this.#index?.upsert(updated);
      this.#model = undefined;
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  /** One pick for the diary, described before the use changes the item. No ids, no comment text. */
  async #record(id: string, where: { replyTo?: string }, request: Partial<PickerUsedRequest>, ranks: { suggested: number; plain: number } | undefined) {
    const capture = await this.storage.getCapture(id);
    if (!capture || !this.diary) return;
    const text = request.text?.trim() ?? "";
    const situation = situationOf(where.replyTo);
    // Pages send their hostname as is; the diary writes it without www, like everywhere else.
    const host = request.host?.replace(/^www\./, "").slice(0, 80);
    await this.diary.record({
      kind: "pick",
      from: request.surface ?? "picker",
      action: request.action ?? "copied",
      ...(host ? { host } : {}),
      typed: !!text,
      words: wordCount(text),
      matched: matchedFields(capture, text),
      ...(text && (await this.diary.keepWords()) ? { text: text.slice(0, 200) } : {}),
      ...(ranks ? { suggestedRank: ranks.suggested, plainRank: ranks.plain } : {}),
      ...(request.shownRank ? { shownRank: request.shownRank } : {}),
      ...(situation ? { situation } : {}),
      item: itemSummary(capture, this.now()),
    });
  }

  async #item(c: Capture, have: ReadonlySet<string>, why?: string, sentHere?: string): Promise<PickerItem> {
    const ai = aiFact(c, await this.#reading(), this.now().getTime());
    const item: PickerItem = {
      id: c.id,
      contentHash: c.contentHash,
      mimeType: c.media.mimeType,
      animated: c.media.animated || c.media.mimeType.startsWith("video/"),
      title: c.context.postTitle,
      place: placeLabel(c.source),
      tags: allTags(c).slice(0, 8),
      originalMediaUrl: c.source.originalMediaUrl,
      permalink: c.source.permalink,
      facts: {
        bytes: c.media.byteSize,
        ...(c.media.width ? { width: c.media.width } : {}),
        ...(c.media.height ? { height: c.media.height } : {}),
        ...(c.media.durationMs ? { durationMs: c.media.durationMs } : {}),
        keptAt: c.createdAt,
        uses: c.usage.count,
        ...(c.usage.lastUsedAt ? { lastUsedAt: c.usage.lastUsedAt } : {}),
        ...(ai ? { ai } : {}),
      },
    };
    const made = madeKind(c);
    if (made) item.made = made;
    else if (c.source.originalMediaUrl || c.source.permalink) item.link = c.source.originalMediaUrl || c.source.permalink;
    if (why) item.why = why;
    if (sentHere) item.sentHere = sentHere;
    const shelves = this.#shelvesOf.get(c.contentHash);
    if (shelves?.length) item.shelves = shelves;
    const addedBy = this.#addedBy.get(c.contentHash);
    if (addedBy) item.addedBy = addedBy;
    if (!have.has(c.contentHash)) item.thumb = await this.#thumb(c);
    return item;
  }

  /** A tile: the picture, and when it stands for several versions, all of them with what each is. */
  async #tile(c: Capture, have: ReadonlySet<string>, versions: Capture[] | undefined, roots: ReadonlyMap<string, string>, why?: string, sent?: ReadonlyMap<string, string>): Promise<PickerItem> {
    const item = await this.#item(c, have, why, sent?.get(c.id));
    if (!versions) return item;
    const root = roots.get(c.id) ?? c.id;
    item.versions = await Promise.all(versions.map(async (v) => ({ ...(v === c ? item : await this.#item(v, have, undefined, sent?.get(v.id))), version: versionWord(v, root) })));
    item.version = versionWord(c, root);
    return item;
  }

  async #thumb(c: Capture): Promise<string | undefined> {
    if (this.#thumbs.has(c.contentHash)) return this.#thumbs.get(c.contentHash);
    let thumb: string | undefined;
    try {
      thumb = await this.images.thumbnail(c, async () => {
        const loaded = await loadMedia(this.storage, c);
        return loaded.ok ? loaded.file : undefined;
      });
    } catch (error) {
      console.warn("GonnaKeepThis: no thumbnail for", c.id, error);
    }
    if (this.#thumbs.size >= THUMB_CACHE) this.#thumbs.delete(this.#thumbs.keys().next().value!);
    this.#thumbs.set(c.contentHash, thumb);
    return thumb;
  }
}

/** Items kept from the page the picker is open on, newest first; at most a row or two. */
function keptHere(index: LibraryIndex, page: string | undefined, max = 12): Capture[] {
  const key = page ? pageKey(page) : undefined;
  return key ? index.search({ page: key, sort: "newest" }).slice(0, max) : [];
}
