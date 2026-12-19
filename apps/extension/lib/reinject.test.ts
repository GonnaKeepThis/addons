import { describe, expect, it } from "vitest";
import { reinjectOpenTabs } from "./reinject";

const tabs = [
  { id: 1, url: "https://www.reddit.com/r/a/" },
  { id: 2, url: "https://discord.com/channels/1" },
  { id: 3, url: "https://www.reddit.com/r/b/", discarded: true },
  { id: 4, url: "https://www.reddit.com/r/c/" },
  { id: 5, url: "https://www.reddit.com/r/d/", status: "loading" },
  { id: 6, url: "https://www.reddit.com/r/e/" },
];
/** Tab 6 already runs this copy's Reddit script; every other tab has none (or one an update cut off). */
const sendMessage = async (id: number, m: unknown) => {
  if (id === 6 && (m as { script?: string }).script === "/content-scripts/reddit.js") return true;
  throw new Error("Could not establish connection. Receiving end does not exist.");
};
const matching = (patterns: string[]) => tabs.filter((t) => patterns.some((p) => new URL(t.url).hostname.endsWith(p.split("://")[1]!.split("/")[0]!.replace(/^\*\./, ""))));

describe("reinjectOpenTabs", () => {
  it("puts each script into the open, loaded tabs it matches that lack a live copy (Chrome)", async () => {
    const ran: string[] = [];
    const n = await reinjectOpenTabs(
      {
        tabs: { query: async (q) => matching(q.url), sendMessage },
        scripting: {
          executeScript: async ({ target, files }) => {
            if (target.tabId === 4) throw new Error("Frame with ID 0 is showing error page");
            ran.push(`${target.tabId}:${files[0]}`);
          },
        },
      },
      [
        { file: "/content-scripts/reddit.js", matches: ["*://*.reddit.com/*"] },
        { file: "/content-scripts/sites.js", matches: ["https://discord.com/*"] },
      ],
    );
    expect(ran).toEqual(["1:/content-scripts/reddit.js", "2:/content-scripts/sites.js"]);
    expect(n).toBe(2);
  });

  it("uses tabs.executeScript in Firefox and survives a failing query", async () => {
    const ran: number[] = [];
    let first = true;
    const n = await reinjectOpenTabs(
      {
        tabs: {
          query: async (q) => {
            if (first) {
              first = false;
              throw new Error("no");
            }
            return matching(q.url);
          },
          executeScript: async (id) => void ran.push(id),
          sendMessage,
        },
      },
      [
        { file: "/content-scripts/bluesky.js", matches: ["https://bsky.app/*"] },
        { file: "/content-scripts/reddit.js", matches: ["*://*.reddit.com/*"] },
      ],
    );
    expect(ran).toEqual([1, 4]);
    expect(n).toBe(2);
  });
});
