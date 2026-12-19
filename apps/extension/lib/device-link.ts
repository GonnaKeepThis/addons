import { z } from "zod";

/**
 * "Link another browser": the bucket settings of a browser that syncs, as one
 * code to paste into another, so nobody types endpoint, bucket and keys twice.
 *
 * Everything inside (endpoint, bucket, keys, the browser's name) is encrypted
 * with AES-GCM under a key from PBKDF2-SHA256 and a phrase: the library's own
 * passphrase when it is encrypted end to end (one secret to remember),
 * otherwise six random words shown next to the code. Only the version, salt
 * and nonce are readable. Anyone holding the code can still guess phrases
 * offline, so the words are long enough (about 42 bits) to make that years of
 * GPU time, and the code and phrase should travel apart.
 */

export const LINK_PREFIX = "gkt-link:";
const VERSION = 2;
/** Version 1 codes used fewer rounds; they still open. Version 2 matches the vault's 600k. */
const ITERATIONS: Record<number, number> = { 1: 310_000, 2: 600_000 };

export const LinkedSettings = z.object({
  preset: z.enum(["aws", "r2", "b2", "minio", "custom"]),
  endpoint: z.string().min(1),
  region: z.string().min(1),
  bucket: z.string().min(1),
  prefix: z.string(),
  pathStyle: z.boolean(),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  autoSyncMinutes: z.number().int().min(0),
  /** The phrase is the library's passphrase too. */
  encrypt: z.boolean(),
  /** Where it came from, to show on the other side: "Firefox on Mac". */
  from: z.string().max(80).optional(),
});
export type LinkedSettings = z.infer<typeof LinkedSettings>;

export class LinkError extends Error {}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function keyFor(phrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(phrase.normalize("NFC").trim()), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, material, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encodeLink(settings: LinkedSettings, phrase: string): Promise<string> {
  const valid = LinkedSettings.parse(settings);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(valid));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(phrase, salt, ITERATIONS[VERSION]!), plain));
  const out = new Uint8Array(1 + salt.length + iv.length + sealed.length);
  out[0] = VERSION;
  out.set(salt, 1);
  out.set(iv, 17);
  out.set(sealed, 29);
  return LINK_PREFIX + b64url(out);
}

/** The code part of pasted text, tolerant of line breaks a messenger added. */
export function findLink(text: string): string | undefined {
  const at = text.indexOf(LINK_PREFIX);
  if (at < 0) return undefined;
  // Line breaks a messenger put in are dropped; a space ends the code.
  const body = text.slice(at + LINK_PREFIX.length).replace(/[\r\n]+/g, "").match(/^[A-Za-z0-9_-]+/)?.[0];
  return body ? LINK_PREFIX + body : undefined;
}

export async function decodeLink(text: string, phrase: string): Promise<LinkedSettings> {
  const code = findLink(text);
  if (!code) throw new LinkError("That is not a link code. It starts with gkt-link:");
  let bytes: Uint8Array;
  try {
    bytes = unb64url(code.slice(LINK_PREFIX.length));
  } catch {
    throw new LinkError("This code is damaged. Copy it again, all of it.");
  }
  const rounds = ITERATIONS[bytes[0] ?? 0];
  if (!rounds) throw new LinkError("This code was made by a newer version. Update the extension here first.");
  if (bytes.length < 29 + 16) throw new LinkError("This code is cut off. Copy it again, all of it.");
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(17, 29) }, await keyFor(phrase, bytes.slice(1, 17), rounds), bytes.slice(29));
  } catch {
    throw new LinkError("That phrase does not open this code. Check it, or make a new code.");
  }
  const parsed = LinkedSettings.safeParse(JSON.parse(new TextDecoder().decode(plain)));
  if (!parsed.success) throw new LinkError("This code is incomplete. Make a new one.");
  return parsed.data;
}

const WORDS = (
  "acid amber anchor apple arcade atlas bagel banjo basil beacon bingo biscuit blender blossom bonsai boulder bubble cactus " +
  "camel canyon carrot castle cobalt comet cookie copper coral cosmic crayon cricket dragon drum echo ember falcon fennel fig " +
  "fjord flamingo gadget galaxy garlic gecko ginger glacier gnome gravy harbor hazel hedgehog honey igloo jasmine jelly jigsaw " +
  "kayak kettle kiwi lagoon lantern lemon llama lobster mango maple marble meadow meteor mint mocha moose nacho nebula noodle " +
  "nugget oasis olive onyx orbit otter panda paprika parrot peanut pebble pepper pickle pigeon pixel planet plum pretzel puffin " +
  "quartz quokka radar raven rhubarb robot rocket saffron salsa sardine scooter sequoia shrimp sierra sloth sprout squid sunset " +
  "taco tango thunder tofu topaz tractor tulip tundra turnip velvet violet volcano waffle walrus wasabi yeti yodel zebra zephyr"
).split(" ");

/**
 * Random words, easy to type on a phone. Six of 130 is about 42 bits: with
 * 600k PBKDF2 rounds, years of one GPU's time for someone who got the code.
 */
export function randomPhrase(count = 6): string {
  const pick = crypto.getRandomValues(new Uint32Array(count));
  return [...pick].map((n) => WORDS[n % WORDS.length]).join("-");
}

/** The settings hash that opens "Link this browser", optionally with a code already pasted. */
export const JOIN_HASH = "join-sync";
export function joinHash(code?: string): string {
  return code ? `${JOIN_HASH}?code=${encodeURIComponent(code)}` : JOIN_HASH;
}
/** The code carried by a join hash ("#join-sync?code=…"), if any. */
export function codeFromHash(hash: string): string | undefined {
  const h = hash.replace(/^#/, "");
  if (!h.startsWith(JOIN_HASH)) return undefined;
  const q = new URLSearchParams(h.slice(JOIN_HASH.length).replace(/^\?/, ""));
  return findLink(q.get("code") ?? "");
}
