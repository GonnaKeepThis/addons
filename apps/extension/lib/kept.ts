import { vReddItId } from "@gonnakeepthis/adapter-reddit";
import { knownOriginal } from "@gonnakeepthis/adapter-web";
import type { Capture } from "@gonnakeepthis/core";
import { z } from "zod";

/**
 * "Is this picture in my library already?", asked by the Keep button each
 * time it shows over a picture, so a kept picture shows Kept on every later
 * hover: after a reload, in other tabs, after the site redraws the post, and
 * whichever way it was kept (button, keyboard, right-click menu, import).
 *
 * Records are keyed by the file's hash, which a hover cannot know, so the
 * worker keeps an index from media addresses to ids: every record's original
 * and sightings, plus the address the user actually pointed at when they
 * kept it (a resized preview, a Giphy rendition), which may differ from the
 * original the save resolved to.
 */
export const KEPT_MESSAGE = "gonnakeepthis/kept";

export interface KeptRequest {
  type: typeof KEPT_MESSAGE;
  /** Addresses that stand for one picture: what the page shows, and the adapter's guesses at the original. */
  urls: string[];
}

/** `id`: the library item the picture is, when it is kept. */
export interface KeptResponse {
  id?: string;
}

export const KeptRequestSchema = z.object({
  type: z.literal(KEPT_MESSAGE),
  urls: z.array(z.string().max(4096)).max(8),
});

/** Hosts that put only sizes and signatures in the query: the same picture at another width is the same picture. */
const SIZED_BY_QUERY = /(^|\.)redd\.it$/;

/**
 * The comparable form of a media address, or undefined if it is not one.
 * preview.redd.it/<slug>-v0-<id>.<ext>?width=… and i.redd.it/<id>.<ext> are
 * the same file; Giphy and Tenor renditions map to their GIF. Every file and
 * stream of a Reddit video (v.redd.it/<id>/…, its packaged MP4s) is the video.
 */
export function mediaKey(address: string): string | undefined {
  const video = vReddItId(address);
  if (video) return `v.redd.it/${video}`;
  let u: URL;
  try {
    u = new URL(knownOriginal(address) ?? address);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  u.hash = "";
  // Discord's uploads: the resized copy and the file share a path; the query is sizes and a signature that changes daily.
  if (/^(?:cdn\.discordapp\.com|media\.discordapp\.net)$/.test(u.hostname) && /^\/(?:ephemeral-)?attachments\//.test(u.pathname)) return `cdn.discordapp.com${u.pathname}`;
  // X's photos: one id, any size or format.
  if (u.hostname === "pbs.twimg.com" && /^\/media\//.test(u.pathname)) return `pbs.twimg.com${u.pathname.replace(/\.(?:jpe?g|png|webp)$/, "")}`;
  if (SIZED_BY_QUERY.test(u.hostname)) {
    u.search = "";
    const file = /^\/([^/]+)\.([a-z0-9]+)$/i.exec(u.pathname);
    if (u.hostname === "preview.redd.it" && file) return `i.redd.it/${file[1]!.split("-").pop()}.${file[2]}`;
  }
  return `${u.host}${u.pathname}${u.search}`.replace(/^www\./, "");
}

/** A cut or an AI edit is not the picture at its source address: that one is not kept by keeping it. */
const keysOf = (capture: Capture) =>
  capture.made || capture.edited
    ? []
    : [capture.source.originalMediaUrl, ...capture.sightings.map((s) => s.source.originalMediaUrl)].flatMap((u) => mediaKey(u) ?? []);

export interface AliasStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const ALIASES_KEY = "gonnakeepthis:kept-aliases";
/** Pointed-at addresses remembered; the oldest go first. Records' own addresses need no alias. */
const ALIAS_LIMIT = 3000;

export interface KeptLibrary {
  listCaptures(): Promise<Capture[]>;
  getCapture(id: string): Promise<Capture | undefined>;
}

/**
 * The worker's address index. A cache only: the MV3 worker may be stopped at
 * any time, and the index is rebuilt from the library on the next question.
 * Library changes from any context (the library page deletes, sync, imports)
 * are fed to `changed`, so answers never lag behind the library.
 */
export class KeptIndex {
  #byKey: Map<string, string> | undefined;
  #ids: Set<string> | undefined;
  #building: Promise<void> | undefined;
  #aliases: Promise<Record<string, string>> | undefined;
  /** Bumped by every change, so a build that raced one is thrown away. */
  #generation = 0;

  constructor(
    private readonly library: KeptLibrary,
    private readonly aliasStore?: AliasStore,
  ) {}

  async #build(): Promise<void> {
    if (this.#byKey) return;
    const generation = this.#generation;
    this.#building ??= this.library
      .listCaptures()
      .then((captures) => {
        if (generation !== this.#generation) return;
        const byKey = new Map<string, string>();
        for (const capture of captures) for (const key of keysOf(capture)) byKey.set(key, capture.id);
        this.#byKey = byKey;
        this.#ids = new Set(captures.map((c) => c.id));
      })
      .finally(() => (this.#building = undefined));
    await this.#building;
    // A change landed during the read: read again.
    if (!this.#byKey) await this.#build();
  }

  #loadAliases(): Promise<Record<string, string>> {
    this.#aliases ??= (this.aliasStore?.get(ALIASES_KEY) ?? Promise.resolve({} as Record<string, unknown>))
      .then((items) => {
        const raw = items[ALIASES_KEY];
        if (!raw || typeof raw !== "object") return {};
        return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string"));
      })
      .catch(() => ({}));
    return this.#aliases;
  }

  /** The id of the kept item any of these addresses stands for. */
  async lookup(urls: readonly string[]): Promise<string | undefined> {
    const keys = urls.flatMap((u) => mediaKey(u) ?? []);
    if (!keys.length) return undefined;
    await this.#build();
    for (const key of keys) {
      const id = this.#byKey?.get(key);
      if (id) return id;
    }
    const aliases = await this.#loadAliases();
    for (const key of keys) {
      const id = aliases[key];
      // An alias of a deleted item says nothing.
      if (id && this.#ids?.has(id)) return id;
    }
    return undefined;
  }

  /** A keep just finished: `id` is kept, and so is the address the user pointed at (the next hover over it finds the item). */
  async remember(address: string | undefined, id: string): Promise<void> {
    // Before the library's own broadcast arrives: the very next hover must already know.
    await this.changed({ kind: "upsert", ids: [id] });
    const key = address ? mediaKey(address) : undefined;
    if (!key) return;
    this.#ids?.add(id);
    if (this.#byKey?.get(key) === id) return;
    const aliases = await this.#loadAliases();
    if (aliases[key] === id) return;
    delete aliases[key];
    aliases[key] = id;
    const entries = Object.entries(aliases);
    const kept = entries.length > ALIAS_LIMIT ? Object.fromEntries(entries.slice(-ALIAS_LIMIT)) : aliases;
    this.#aliases = Promise.resolve(kept);
    await this.aliasStore?.set({ [ALIASES_KEY]: kept }).catch(() => undefined);
  }

  /** A library change, from any context. */
  async changed(change: { kind: "upsert" | "delete"; ids: string[] } | { kind: "reset" }): Promise<void> {
    this.#generation += 1;
    if (!this.#byKey || change.kind === "reset") {
      this.#byKey = undefined;
      this.#ids = undefined;
      return;
    }
    if (change.kind === "delete") {
      for (const id of change.ids) this.#ids?.delete(id);
      for (const [key, id] of this.#byKey) if (change.ids.includes(id)) this.#byKey.delete(key);
      return;
    }
    const byKey = this.#byKey;
    const captures = await Promise.all(change.ids.map((id) => this.library.getCapture(id).catch(() => undefined)));
    // Dropped meanwhile by a reset: the next lookup rebuilds anyway.
    if (this.#byKey !== byKey) return;
    for (const capture of captures) {
      if (!capture) continue;
      this.#ids?.add(capture.id);
      for (const key of keysOf(capture)) byKey.set(key, capture.id);
    }
  }
}
