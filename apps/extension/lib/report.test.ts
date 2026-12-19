import { describe, expect, it } from "vitest";
import { addProblem, parseProblems, scrub, siteLabel } from "./problem-log";
import { browserFacts, reportText } from "./report";
import { problemOf } from "./diary";

const facts = { version: "0.3.0", build: "store", browser: "Firefox 146", os: "macOS" };

describe("problem report", () => {
  it("never carries addresses, emails, paths, keys or the private names it is given", () => {
    const secrets: Array<[string, string]> = [
      ["Memes of Ana Popescu", "the folder"],
      ["https://abc123.r2.cloudflarestorage.com", "the storage address"],
      ["ana-private-bucket", "the storage name"],
      ["ana@example.org", "<email>"],
    ];
    const leaks = [
      "Memes of Ana Popescu",
      "abc123.r2.cloudflarestorage.com",
      "ana-private-bucket",
      "ana@example.org",
      "bob@example.com",
      "https://i.redd.it/x1y2z3.gif",
      "https://www.reddit.com/r/funny/comments/abc/when_the_boss_walks_in/",
      "/Users/ana/Pictures",
      "C:\\Users\\ana",
      "sk-ant-api03-AbCdEfGhIjKlMnOpQrSt",
      "AIzaSyA1b2C3d4E5f6G7h8I9j0KlMnOpQrStUv",
      "AQ.Ab8RN6Jabcdefghijklmnop",
      "eyJhbGciOiJIUzI1NiJ9eyJzdWIiOiIxMjM0NTY3ODkw",
    ];
    let problems = addProblem([], { where: "sync", site: "web.whatsapp.com", text: `PUT https://abc123.r2.cloudflarestorage.com/ana-private-bucket/x failed for ana@example.org` });
    problems = addProblem(problems, { where: "keep", site: "intranet.ana-company.example", text: "Could not fetch https://i.redd.it/x1y2z3.gif" });
    problems = addProblem(problems, { where: "ai", text: "401 with key sk-ant-api03-AbCdEfGhIjKlMnOpQrSt and AIzaSyA1b2C3d4E5f6G7h8I9j0KlMnOpQrStUv and AQ.Ab8RN6Jabcdefghijklmnop" });
    problems = addProblem(problems, { where: "folder", text: "NotAllowedError at /Users/ana/Pictures and C:\\Users\\ana" });
    const text = reportText({
      words: "It broke while I was on https://www.reddit.com/r/funny/comments/abc/when_the_boss_walks_in/",
      facts,
      checks: {
        at: new Date(2026, 11, 7, 23, 41),
        lines: [
          { state: "warn", text: "Memes of Ana Popescu needs your OK again." },
          { state: "warn", text: "Your bucket didn't answer as expected: 403 at https://abc123.r2.cloudflarestorage.com from ana-private-bucket" },
          { state: "ok", text: "Token eyJhbGciOiJIUzI1NiJ9eyJzdWIiOiIxMjM0NTY3ODkw, mail bob@example.com" },
        ],
      },
      problems,
      secrets: secrets.sort((a, b) => b[0].length - a[0].length),
    });
    // The person's own words stay theirs: they see them and may keep a link in. Everything else is scrubbed.
    const generated = text.slice(text.indexOf("GonnaKeepThis 0.3.0"));
    for (const leak of leaks) expect(generated, leak).not.toContain(leak);
    expect(generated).toContain("the folder needs your OK again.");
    expect(generated).toContain("sync · WhatsApp");
    expect(generated).toContain("keep · a site");
    expect(text).toMatch(/^What happened:\nIt broke while I was on https:\/\/www\.reddit\.com/);
  });

  it("folds repeats, keeps the newest first, drops lines older than a week", () => {
    const t0 = new Date(Date.UTC(2026, 11, 1));
    let list = addProblem([], { where: "folder", text: "write failed: NotAllowedError" }, t0);
    list = addProblem(list, { where: "sync", text: "offline" }, new Date(t0.getTime() + 1000));
    list = addProblem(list, { where: "folder", text: "write failed: NotAllowedError" }, new Date(t0.getTime() + 2000));
    expect(list.map((p) => [p.where, p.n])).toEqual([
      ["folder", 2],
      ["sync", 1],
    ]);
    expect(parseProblems(list, t0.getTime() + 8 * 86_400_000)).toEqual([]);
    expect(parseProblems("junk")).toEqual([]);
  });

  it("reads problems out of diary entries whether the diary is on or not", () => {
    expect(problemOf({ kind: "problem", where: "picker", what: "send on whatsapp: no reply box", host: "web.whatsapp.com" } as never)).toEqual({ where: "picker", site: "web.whatsapp.com", text: "send on whatsapp: no reply box" });
    expect(problemOf({ kind: "keep", via: "button", site: "reddit", from: "post", result: "failed", problem: "403" } as never)).toEqual({ where: "keep", site: "reddit", text: "403" });
    expect(problemOf({ kind: "keep", via: "button", site: "reddit", from: "post", result: "saved" } as never)).toBeUndefined();
  });

  it("names browsers and sites plainly", () => {
    expect(browserFacts("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0")).toEqual({ browser: "Firefox 146", os: "macOS" });
    expect(browserFacts("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36")).toEqual({ browser: "Chrome 143", os: "Windows" });
    expect(siteLabel("old.reddit.com")).toBe("Reddit");
    expect(siteLabel("my-company.internal")).toBe("a site");
    expect(scrub("TypeError: x is undefined (background.js)")).toBe("TypeError: x is undefined (background.js)");
  });
});
