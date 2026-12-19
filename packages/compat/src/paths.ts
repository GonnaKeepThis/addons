import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const COMPAT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Saved libraries, one folder per format version. History: never edited, only added to. */
export const FIXTURES = join(COMPAT_ROOT, "fixtures");
export const LOCK = join(FIXTURES, "fixtures.lock.json");
