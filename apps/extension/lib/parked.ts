/**
 * Features that are set aside. A parked feature has no surface: no Control
 * Center row, no button, no line of copy, no background work,
 * and its stored data is left exactly as it was. Its code stays and its unit
 * tests keep running, so it comes back by taking its name out of PARKED.
 *
 * A build can bring parked features back without touching this file:
 * GONNAKEEPTHIS_UNPARK=all (or a comma list, "diary,omnibox") at build time.
 * `pnpm e2e:parked` builds that way to run the parked features' own checks.
 */
export type ParkedFeature =
  /** Reply suggestions: the picker reordering itself for the comment being answered. */
  | "suggestions"
  /** The on-device usage diary. Parked means it records nothing; what it holds stays. */
  | "diary"
  /** Keep buttons on bsky.app. */
  | "bluesky"
  /** "gk" in the address bar searches the library. */
  | "omnibox"
  /** Keeping a link instead of the file. Every keep keeps the file. */
  | "keepLink";

export const PARKED: readonly ParkedFeature[] = ["suggestions", "diary", "omnibox", "keepLink"];

declare const __GK_UNPARK__: string | undefined;
declare const __GK_STORE__: boolean | undefined;

/** The build's GONNAKEEPTHIS_UNPARK, when the bundler defined it (WXT does; plain Node and Vitest do not). */
const unparkedByBuild = (): string => {
  try {
    return typeof __GK_UNPARK__ === "string" ? __GK_UNPARK__ : "";
  } catch {
    return "";
  }
};

/** True in a store build (GONNAKEEPTHIS_STORE=1). */
export const isStoreBuild = (): boolean => {
  try {
    return typeof __GK_STORE__ === "boolean" ? __GK_STORE__ : false;
  } catch {
    return false;
  }
};

/** The names a GONNAKEEPTHIS_UNPARK value brings back ("all" stands for every one). */
const namesIn = (unpark: string): Set<string> =>
  new Set(
    unpark
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

export function parkedIn(unpark: string): Set<ParkedFeature> {
  const back = namesIn(unpark);
  return new Set(back.has("all") ? [] : PARKED.filter((f) => !back.has(f)));
}

const parkedNow = parkedIn(unparkedByBuild());

/** True while a feature is parked in this build. */
export const isParked = (f: ParkedFeature): boolean => parkedNow.has(f);

/**
 * Whether this build's GONNAKEEPTHIS_UNPARK brings back `name` (or "all"),
 * for a feature a build's extras keep parked by a name of their own.
 */
export const unparkedByName = (name: string): boolean => {
  const back = namesIn(unparkedByBuild());
  return back.has("all") || back.has(name);
};
