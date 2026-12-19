import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT_ROUTE, denyList, hostAllowed, publicHits, strangeRoutes, workspacePackages } from "./public-names";

/**
 * This repository is the public edition. What a build adds on top of it
 * comes in through lib/extras (the `#gk-extras` seam), from a folder that
 * lives elsewhere. The public code names only the hosts it talks to (an
 * allow-list in public-names.ts) and only its own workspace packages, so it
 * can be read, built and shipped alone. The store kit (store/) and the pages
 * in site/ describe the public edition only, so they are read too.
 */
const root = join(__dirname, "..", "..");

/** Where the check looks. */
const LOOKED_IN = ["apps/", "packages/", "tools/", "docs/", "store/", "site/", "README.md"];

/** What may still say it, and why. Keep this list short. */
const ALLOWED: Array<{ prefix: string; why: string }> = [
  // Stored data from real installs, kept as it was so reading it never breaks.
  { prefix: "packages/compat/fixtures/", why: "old stored data, byte for byte" },
  { prefix: "apps/extension/licences/", why: "third-party licence texts and their projects' addresses, word for word" },
  { prefix: "tools/lint/public-scrub.test.ts", why: "this check" },
  { prefix: "tools/lint/public-names.ts", why: "the list this check reads" },
];

/** Every public file the check reads. */
function publicFiles(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", ...LOOKED_IN], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((f) => !ALLOWED.some((a) => f.startsWith(a.prefix)))
    .filter((f) => /\.(ts|tsx|js|mjs|json|md|html|css|toml|yaml|yml)$/.test(f));
}

describe("the public edition", () => {
  it("names only the hosts on its list and its own packages", () => {
    const packages = workspacePackages(root);
    const deny = denyList();
    const hits: string[] = [];
    for (const f of publicFiles()) {
      let source: string;
      try {
        source = readFileSync(join(root, f), "utf8");
      } catch {
        continue; // deleted in the working tree, not yet in the index
      }
      hits.push(...publicHits(f, source, packages, deny));
    }
    expect(hits).toEqual([]);
  });

  it("catches each kind, and leaves the listed hosts alone", () => {
    const packages = new Set(["@gonnakeepthis/core"]);
    const hits = (s: string, deny: RegExp[] = []) => publicHits("x.ts", s, packages, deny);
    expect(hits('import { a } from "@gonnakeepthis/core";')).toEqual([]);
    expect(hits('import { a } from "@gonnakeepthis/other";')).toHaveLength(1);
    expect(hits('fetch(base + "/v1/me")')).toHaveLength(1);
    expect(hits("https://somewhere.else.example.net.au")).toHaveLength(1);
    expect(hits("see https://shop.gonnakeepthis.dev")).toHaveLength(2);
    expect(hits("x.gonnakeepthis.dev")).toHaveLength(1);
    expect(hits("https://gonnakeepthis.dev/removed")).toEqual([]);
    expect(hits('fetch("https://api.anthropic.com/v1/messages")')).toEqual([]);
    expect(hits('const base = "https://openrouter.ai/api/v1/";')).toEqual([]);
    expect(hits("https://i.redd.it/a.gif https://cdn.example.com/x http://localhost:8787 http://192.168.1.20/")).toEqual([]);
    expect(hits("a secret word", [/secret/])).toHaveLength(1);
  });

  it("reads hosts with templates and wildcards by what they end in", () => {
    expect(hostAllowed("{account}.r2.cloudflarestorage.com")).toBe(true);
    expect(hostAllowed("s3.{region}.amazonaws.com")).toBe(true);
    expect(hostAllowed("*.bsky.app")).toBe(true);
    expect(hostAllowed("*.elsewhere.net")).toBe(false);
    expect(hostAllowed("reddit.com.elsewhere.net")).toBe(false);
  });

  it("finds a bare route in built code, and skips full addresses and base64", () => {
    expect(strangeRoutes('a.post(`/v1/messages`,b)')).toEqual(["/v1/messages"]);
    expect(strangeRoutes('fetch(`${e}/v1/me`)')).toEqual(["/v1/me"]);
    expect(strangeRoutes('"https://api.anthropic.com/v1/files"')).toEqual([]);
    expect(strangeRoutes("AAAb+/v1/xYzQ")).toEqual([]);
    expect("x/v1/y".match(BUILT_ROUTE)).toBeNull();
  });
});
