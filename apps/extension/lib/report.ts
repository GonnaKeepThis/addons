import { extras } from "#gk-extras";
import { loadProblems, type NoticedProblem, scrub } from "./problem-log";
import { FOLDER_KEY, parseFolderSettings } from "./folder-mirror";
import { platform } from "./platform";
import { loadSettings as loadSyncSettings } from "./remote-settings";

/**
 * A problem report: the person's words, then what helps find the cause.
 * It is built here, shown whole before sending, and sent only by the
 * person (Control Center, Help). It never holds pictures, titles, page
 * addresses, folder or bucket names, keys, emails or device names.
 */

export interface CheckLine {
  state: "ok" | "warn" | "off";
  text: string;
}

export interface ReportFacts {
  version: string;
  /** "store" or "dev". */
  build: string;
  browser: string;
  os: string;
}

const MARK = { ok: "✓", warn: "!", off: "–" } as const;
const time = (d: Date) => `${d.getDate()} ${d.toLocaleString("en", { month: "short" })} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** The text exactly as it is shown and sent. Pure: everything it says is passed in. */
export function reportText(input: { words: string; facts: ReportFacts; checks?: { at: Date; lines: CheckLine[] }; problems: NoticedProblem[]; secrets?: Array<[string, string]> }): string {
  const secrets = input.secrets ?? [];
  const { facts } = input;
  const out = ["What happened:", input.words.trim() || "(nothing written)", "", `GonnaKeepThis ${facts.version} (${facts.build}) · ${facts.browser} · ${facts.os}`];
  if (input.checks) {
    out.push("", `Check everything, ${time(input.checks.at)}:`);
    for (const l of input.checks.lines) out.push(`${MARK[l.state]} ${scrub(l.text, secrets)}`);
  }
  out.push("");
  if (input.problems.length) {
    out.push("Problems this device noticed (last 7 days):");
    for (const p of input.problems) out.push(`${time(new Date(p.at))}  ${p.where}${p.site ? ` · ${p.site}` : ""}: ${scrub(p.text, secrets)}${p.n > 1 ? ` (${p.n}×)` : ""}`);
  } else out.push("No problems noticed on this device in the last 7 days.");
  return out.join("\n");
}

/** "Firefox 146", "Chrome 143"; and the OS family. From the user agent: nothing more precise. */
export function browserFacts(ua: string): { browser: string; os: string } {
  const m = ua.match(/Firefox\/(\d+)/) ?? ua.match(/Edg\/(\d+)/) ?? ua.match(/Chrome\/(\d+)/);
  const name = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : "a browser";
  const os = /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "another system";
  return { browser: m ? `${name} ${m[1]}` : name, os };
}

/** This device's facts and the private strings a report must not carry. */
export async function reportContext(): Promise<{ facts: ReportFacts; secrets: Array<[string, string]>; problems: NoticedProblem[] }> {
  const p = platform();
  const install = await p.system.installType().catch(() => undefined);
  const { browser, os } = browserFacts(navigator.userAgent);
  const folder = parseFolderSettings((await p.storage.get([FOLDER_KEY]))[FOLDER_KEY]);
  const sync = await loadSyncSettings().catch(() => undefined);
  const host = (u: string) => {
    try {
      return new URL(u).host;
    } catch {
      return "";
    }
  };
  const secrets: Array<[string, string]> = [
    [folder.directoryName, "the folder"],
    [`Downloads/${folder.folder}`, "Downloads/the folder"],
    ...(sync
      ? ([
          [sync.endpoint, "the storage address"],
          [host(sync.endpoint), "the storage host"],
          [sync.bucket, "the storage name"],
          [sync.accessKeyId, "<key>"],
          ...(extras.help?.secrets?.(sync) ?? []),
        ] as Array<[string, string]>)
      : []),
  ];
  return {
    facts: { version: p.system.version(), build: install === "development" ? "dev" : "store", browser, os },
    // Longest first, so "Downloads/x" goes before "x".
    secrets: secrets.filter(([s]) => s && s.length >= 3).sort((a, b) => b[0].length - a[0].length),
    problems: await loadProblems(),
  };
}
