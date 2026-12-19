/**
 * The repository's CHANGELOG.md, built into the pages that show it (never the
 * worker): empty where the build has none. Read with lib/what-changed.ts.
 */
const built = import.meta.glob("../../../CHANGELOG.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
export const CHANGELOG = Object.values(built)[0] ?? "";
