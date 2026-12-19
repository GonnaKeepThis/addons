import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BANNED, MOMENTS, moment, PUBLIC_VOICE, setMomentTheme, type MomentId } from "./copy";
import { type Allowed, bannedHits, walk } from "./copy-check";

/**
 * Fails when a banned synonym shows up in anything a person reads (ui/copy-check.ts),
 * across the extension's entrypoints, ui and lib, the manifest config and the store listing.
 */
const EXT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(EXT, "..", "..");

/** Strings that may keep a banned word, and why. Keep this list short. */
const ALLOW: Allowed[] = [
  { file: "ui/copy.ts", text: /./, why: "the glossary itself" },
  { file: "../../store/listing.md", text: /\bstash\b/i, why: "marketing copy may say stash" },
  { file: "../../store/listing.md", text: /^reddit, memes, gifs/, why: "store search keywords, not copy" },
  { file: "lib/seen/look-elsewhere.ts", text: /^the and for you/, why: "a list of English stop words, not copy" },
  // The browsers' own words, quoted so people can find them.
  { file: "", text: /Show in Finder/, why: "the Mac app is called Finder" },
  { file: "", text: /\bReddit saved posts\b|\bsave on Reddit\b|\bsaved on Reddit\b/, why: "Reddit's own name for its Saved list" },
];

function hits(): string[] {
  const files = [
    ...walk(join(EXT, "entrypoints")),
    ...walk(join(EXT, "ui")),
    ...walk(join(EXT, "lib")),
    join(EXT, "wxt.config.ts"),
    // The picture models' lines and refusals are said from the shared package.
    join(ROOT, "packages", "ai", "src", "edit", "models.ts"),
    join(ROOT, "store", "listing.md"),
  ];
  return bannedHits(files, EXT, [...BANNED, ...PUBLIC_VOICE], ALLOW);
}

describe("product words", () => {
  it("uses one word per thing in everything people read", () => {
    expect(hits()).toEqual([]);
  });

  it("catches a banned word in a sample", () => {
    const sample = ["Open the quick picker", "Your stash", "Sync this browser", "Hit the pink Keep sticker"];
    for (const text of sample) expect(BANNED.some((b) => b.pattern.test(text))).toBe(true);
  });

  it("speaks a moment in the theme showing, and falls back to the day line", () => {
    // Night has no lines of its own now (they were harder to grasp), so it reads the day line.
    expect(moment("kept", "night")).toBe(MOMENTS.kept.day);
    expect(moment("kept", "day")).toBe(MOMENTS.kept.day);
    setMomentTheme("night");
    expect(moment("kept")).toBe(MOMENTS.kept.day);
    setMomentTheme("day");
    // A night line, where one exists, wins at night.
    (MOMENTS as Record<string, { day: string; night?: string }>).probe = { day: "x", night: "y" };
    expect(moment("probe" as MomentId, "night")).toBe("y");
    expect(moment("probe" as MomentId, "day")).toBe("x");
    delete (MOMENTS as Record<string, unknown>).probe;
  });

  it("night moment lines are lowercase and dry", () => {
    for (const m of Object.values(MOMENTS) as { night?: string }[]) if (m.night) expect(m.night).toBe(m.night.toLowerCase());
  });
});
