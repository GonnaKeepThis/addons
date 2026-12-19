import { extras } from "#gk-extras";
import { useHiddenRows } from "../../ui/useShown";
import { isParked } from "../../lib/parked";
import { isEnrichedBy, type AiSettings } from "@gonnakeepthis/ai";
import { exportLibrary } from "@gonnakeepthis/library";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { leavesDevice, unreadNow } from "../../lib/ai-core/reads";
import { providerOf, taggingCardOf, type TaggingOffer, type Tagging } from "../../lib/ai-features";
import {
  CONTROL_CENTER_PATH,
  GROUPS,
  overallStatus,
  type LinePart,
  rowLineParts,
  readStatus,
  ROWS,
  type RowDecl,
  type RowId,
  type RowStatus,
  type SheetTarget,
  sheetFromHash,
  sheetHash,
} from "../../lib/control-center";
import { aiFeature, watchedKeys } from "../../lib/features";
import type { Requirement } from "../../lib/features/define";
import { requestAccess } from "../../lib/permissions";
import { hasSlot, Slot } from "../../ui/Slot";
import { record } from "../../lib/diary";
import { downloadBlob } from "../library/files";
import { changeOverlay } from "../../lib/overlay-settings";
import { readPasted } from "../../lib/pasted-code";
import { platform } from "../../lib/platform";
import { getStorage, onLibraryChange } from "../../lib/storage";
import { TERMS } from "../../ui/copy";
import { Logo, OnOff, Row, StatusLine, StatusPill, useHoldUpdate } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { LOOK_NAMES, LOOKS, type Look, parseLook, LOOK_KEY, setLook } from "../../ui/look/look";
import { openShortcutSettings } from "../../ui/PickerShortcut";
import { AiSection } from "./AiSection";
import { ButtonsSection } from "./ButtonsSection";
import { CheckEverything } from "./CheckEverything";
import { DiarySection } from "./DiarySection";
import { FolderSection } from "./FolderSection";
import { PickerSection } from "./PickerSection";
import { SavingSection } from "./SavingSection";
import { ConnectAi, Sheet } from "./Setup";
import { SitesSection } from "./SitesSection";
import { StorageSection } from "./StorageSection";
import { SyncSheet } from "./SyncSheet";
import "./control-center.css";
import { ReportProblem } from "./ReportProblem";
import type { CheckLine } from "../../lib/report";

/**
 * The Control Center: every power of the product, on or off, in three groups,
 * each one row with one status line. A row opens one sheet; the sheets hold
 * the sections that used to stack on the Settings page, unchanged inside.
 * It is the only settings page: the old stacked one went on 2026-12-07.
 */
export function ControlCenter() {
  const [rows, setRows] = useState<Record<string, RowStatus>>({});
  const [target, setTarget] = useState<SheetTarget | undefined>(() => sheetFromHash(location.hash));
  const [facts, setFacts] = useState<{ items: number; bytes?: number }>();
  // Rows a build's extras add may hide themselves on this device (lib/extras/types.ts ExtraRow).
  const hiddenRows = useHiddenRows();
  // A hidden row's sheet still opens for someone who arrived with an address for it (a code), for the page's life.
  const [arrived, setArrived] = useState<ReadonlySet<string>>(arrivals);
  useEffect(() => {
    const onHash = () => setArrived((before) => new Set([...before, ...arrivals()]));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const p = platform();
    let alive = true;
    const readRow = (r: RowDecl) =>
      void readStatus(p, r).then((s) => {
        if (alive) setRows((all) => ({ ...all, [s.id]: s }));
      });
    // Each row arrives on its own: a slow feature never holds the others back.
    for (const r of ROWS()) readRow(r);
    const stops = ROWS().map((r) => p.storage.watch(watchedKeys(r.feature), () => readRow(r)));
    // Allowing a site or a provider can make a row ready.
    stops.push(p.permissions.onAdded(() => ROWS().forEach(readRow)));
    // The count and size follow the library: a first sync fills it while this page is open.
    const readFacts = async () => {
      const items = (await getStorage().listCaptures().catch(() => [])).length;
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
      if (alive) setFacts({ items, ...(estimate?.usage ? { bytes: estimate.usage } : {}) });
    };
    void readFacts();
    // Gathered: an import or a first sync announces every record, and this reads the whole library.
    let factsTimer: ReturnType<typeof setTimeout> | undefined;
    stops.push(onLibraryChange(() => {
      clearTimeout(factsTimer);
      factsTimer = setTimeout(() => void readFacts(), 1000);
    }));
    stops.push(() => clearTimeout(factsTimer));
    const onFocus = () => {
      ROWS().forEach(readRow);
      void readFacts();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      stops.forEach((s) => s());
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // The address names the open sheet: links from anywhere open it, Back closes it.
  useEffect(() => {
    const onHash = () => setTarget(sheetFromHash(location.hash));
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);

  // A link code, or a code the extras know, pasted anywhere on the page (outside a field) opens what it is for.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable]")) return;
      const pasted = readPasted(e.clipboardData?.getData("text") ?? "");
      if (!pasted) return;
      e.preventDefault();
      if (pasted.path.startsWith(`${CONTROL_CENTER_PATH}#`)) location.hash = pasted.path.split("#")[1]!;
      else void platform().pages.open(pasted.path);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const open = (t: SheetTarget) => {
    history.pushState(null, "", `#${sheetHash(t)}`);
    setTarget(t);
  };
  const close = () => {
    history.replaceState(null, "", location.pathname + location.search);
    setTarget(undefined);
  };

  const shownNow = (r: RowDecl) => !hiddenRows.has(r.id);
  const list = ROWS().filter(shownNow).map((r) => rows[r.id] ?? { id: r.id, title: r.title });
  const overall = overallStatus(list);
  const loaded = ROWS().filter(shownNow).every((r) => rows[r.id]);
  const targetRow = target && ROWS().find((r) => r.id === target.sheet);
  const opens = !!targetRow && (shownNow(targetRow) || arrived.has(targetRow.id));
  const firstNeed = overall.needs[0];
  const library = platform().pages.url("/library.html");

  return (
    <div className="cc">
      <header className="cc-top">
        <Logo href={library} />
        <span className="spacer" />
        <a className="gk-btn small" href={library}>
          {TERMS.library}
        </a>
      </header>
      <div className="cc-head">
        <h1 id="cc-title">{TERMS.controlCenter}</h1>
        {loaded &&
          (firstNeed ? (
            <StatusPill state="needs-you" onClick={() => open({ sheet: firstNeed })}>
              {overall.line}
            </StatusPill>
          ) : (
            // Nothing to open while all is in order: a status, not a button.
            <span className="gk-pill is-ok" role="status">
              {overall.line}
            </span>
          ))}
      </div>

      <div className="cc-groups">
        {GROUPS().map((g) => ({ ...g, rows: g.rows.filter(shownNow) })).filter((g) => g.rows.length > 0).map((g) => (
          <section className="cc-group" key={g.title} aria-labelledby={`cc-${g.rows[0]!.id}-group`}>
            <h2 className="cc-group-title" id={`cc-${g.rows[0]!.id}-group`}>
              {g.title}
            </h2>
            {g.rows.map((r) => (
              <ControlRow key={r.id} row={r} status={rows[r.id]} onOpen={() => open({ sheet: r.id })} />
            ))}
          </section>
        ))}
      </div>

      <footer className="cc-foot">
        {/* Three facts, each its own: terse words in the facts face, never a run of them. */}
        <span className="cc-facts">
          {[facts ? `${facts.items.toLocaleString()} kept` : "", facts?.bytes ? formatBytes(facts.bytes) : "", `version ${platform().system.version()}`]
            .filter(Boolean)
            .map((fact, i) => (
              <span key={fact}>
                {i > 0 ? " · " : ""}
                {fact}
              </span>
            ))}
        </span>
        <span className="spacer" />
        <ExportAll count={facts?.items} />
        <a href={platform().pages.url("/welcome.html")}>Quick tour</a>
        <a href={`${platform().pages.url("/library.html")}#about`}>About and contact</a>
      </footer>

      {target && opens && <ControlSheet target={target} status={rows[target.sheet]} onClose={close} onView={(v) => open({ sheet: target.sheet, ...(v ? { view: v } : {}) })} />}
    </div>
  );
}

/** The rows whose sheet the address is for even while they hide (lib/extras/types.ts ExtraRow.opensFrom). */
const arrivals = (): ReadonlySet<string> => new Set(ROWS().filter((r) => r.opensFrom?.(location.hash)).map((r) => r.id));

/** The Help row's line while the extras have something to say there (HelpExtras.line); undefined: the usual one. */
function useHelpLine(on: boolean): readonly LinePart[] | undefined {
  const [parts, setParts] = useState<readonly LinePart[]>();
  useEffect(() => {
    const line = on ? extras.help?.line : undefined;
    if (!line) return;
    const read = () => void line.read().then(setParts, () => setParts(undefined));
    read();
    return platform().storage.watch([...line.watch], read);
  }, [on]);
  return parts;
}

/** One row: its title, the registry's status line, and a switch where one switch is the whole feature. */
function ControlRow({ row, status, onOpen }: { row: RowDecl; status: RowStatus | undefined; onOpen: () => void }) {
  const r = status?.readiness;
  const extraLine = useHelpLine(row.id === "lab");
  const parts = extraLine ?? rowLineParts(status);
  return (
    <div className={`cc-row${r ? ` is-${r.state}` : " is-loading"}`} data-row={row.id}>
      <Row
        title={row.title}
        line={parts.length ? <StatusLine parts={parts} /> : "\u00a0"}
        {...(r?.state === "needs-you" ? { state: r.state } : {})}
        control={
          <span className="cc-ctl">
            <RowControl id={row.id} status={status} />
            {/* Every row opens its sheet; the mark says so. */}
            <button type="button" className="cc-open" tabIndex={-1} aria-hidden="true" onClick={onOpen}>
              <Icon name="right" />
            </button>
          </span>
        }
        onOpen={onOpen}
      />
    </div>
  );
}

/**
 * The control at a row's right. Only where flipping it in place is the whole
 * job: Buttons (one switch), Look (three choices), Picker (its keys live in the
 * browser). Everything that needs a step (a folder, a key, a passphrase) opens
 * its sheet from the row instead of a switch that would say one thing and do another.
 */
function RowControl({ id, status }: { id: RowId; status: RowStatus | undefined }) {
  if (id === "buttons" && status?.readiness) return <ButtonsSwitch on={status.readiness.state !== "off"} />;
  if (id === "look") return <LookChoice />;
  // Where the browser can't open its shortcut page, the sheet says where to go instead.
  if (id === "picker" && platform().commands.canOpenSettings()) {
    const unset = status?.readiness?.state === "needs-you";
    return (
      <button type="button" className={unset ? "gk-btn small primary" : "gk-btn small"} onClick={openShortcutSettings}>
        {unset ? "Set keys" : "Keys"}
      </button>
    );
  }
  return null;
}

function ButtonsSwitch({ on }: { on: boolean }) {
  // Shows the flip at once; the row's line follows when storage says so.
  const [shown, setShown] = useState(on);
  useEffect(() => setShown(on), [on]);
  const flip = async (next: boolean) => {
    setShown(next);
    // Turning on from "off on every site" shows them everywhere again.
    await changeOverlay(platform().storage, (s) => (next ? { ...s, enabled: true, hiddenOn: on ? s.hiddenOn : [] } : { ...s, enabled: false }));
  };
  return <OnOff on={shown} label={`${TERMS.buttons} on every site`} onChange={(v) => void flip(v)} />;
}

function useStoredLook(): Look | undefined {
  const [look, set] = useState<Look>();
  useEffect(() => {
    const p = platform();
    void p.storage.get(LOOK_KEY).then((g) => set(parseLook(g[LOOK_KEY])));
    return p.storage.watch([LOOK_KEY], (c) => set(parseLook(c[LOOK_KEY]?.newValue)));
  }, []);
  return look;
}

/** Day, Night or System, in place. Same words in both looks. */
function LookChoice() {
  const look = useStoredLook();
  return (
    <div className="cc-seg" role="radiogroup" aria-label={TERMS.look}>
      {(["day", "night", "system"] as const satisfies readonly Look[]).map((l) => (
        <button key={l} type="button" role="radio" aria-checked={look === l} onClick={() => void setLook(l)}>
          {LOOK_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

/** The one sheet a row opens. Its content is the section that held the feature before, unchanged. */
function ControlSheet({ target, status, onClose, onView }: { target: SheetTarget; status: RowStatus | undefined; onClose: () => void; onView: (view?: "details") => void }) {
  const row = ROWS().find((r) => r.id === target.sheet)!;
  let body: ReactNode;
  switch (target.sheet) {
    case "keeping":
      body = <SavingSection />;
      break;
    case "folder":
      body = <FolderSection />;
      break;
    case "sync":
      body =
        target.view === "details" ? (
          <>
            <button type="button" className="linkish cc-back" onClick={() => onView(undefined)}>
              ← {TERMS.sync}
            </button>
            <StorageSection />
          </>
        ) : (
          <SyncSheet onClose={onClose} onDetails={() => onView("details")} />
        );
      break;
    case "buttons":
      body = <ButtonsSection />;
      break;
    case "picker":
      body = <PickerSection />;
      break;
    case "sites":
      body = <SitesSection />;
      break;
    case "ai":
      body = <AiSheet details={target.view === "details"} onClose={onClose} onView={onView} />;
      break;
    case "look":
      body = <LookSheet />;
      break;
    case "lab":
      body = <LabSheet />;
      break;
    default:
      // A row the extras add brings its own sheet.
      body = row.sheet ? <row.sheet onClose={onClose} /> : null;
  }
  return (
    <Sheet title={row.title} onClose={onClose} focusField={target.sheet === "sync" || (target.sheet === "ai" && !target.view)}>
      <div className={`cc-sheet cc-sheet-${target.sheet}`} data-sheet={target.sheet}>
        {status?.readiness?.state === "needs-you" && status.readiness.why && <NeedsYou why={status.readiness.why} missing={status.readiness.missing ?? []} sync={target.sheet === "sync"} />}
        {body}
      </div>
    </Sheet>
  );
}

/** Host names of match patterns, for a button that says what it allows. */
const hostsOf = (origins: readonly string[]) => [...new Set(origins.map((o) => o.replace(/^[a-z*]+:\/\/(\*\.)?/, "").replace(/\/.*$/, "")))];

/**
 * What a sheet needs from this device, with the button that gives it. A
 * needs-you line never stands alone when the fix is one press: access to an
 * address is asked for right here, inside the click.
 */
function NeedsYou({ why, missing, sync }: { why: string; missing: readonly Requirement[]; sync: boolean }) {
  const [refused, setRefused] = useState(false);
  const access = missing.filter((r): r is Extract<Requirement, { kind: "origins" }> => r.kind === "origins" && r.origins.length > 0);
  const origins = [...new Set(access.flatMap((r) => r.origins))];
  const consent = access.find((r) => r.consent)?.consent;
  const theirs = missing.find((r): r is Extract<Requirement, { kind: "extra" }> => r.kind === "extra" && !!r.fix);
  // A need the extras fix themselves is theirs to offer (their "needs.extra" place).
  if (theirs && hasSlot("needs.extra")) return <Slot name="needs.extra" why={capitalise(why)} need={theirs} />;
  const allow = () => {
    setRefused(false);
    void requestAccess(origins, consent ?? [])
      .catch(() => false)
      .then((ok) => {
        if (!ok) setRefused(true);
        // Sync allowed again: run it now rather than at the next alarm.
        else if (sync) void browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" }).catch(() => undefined);
      });
  };
  return (
    <div className="cc-needs" data-testid="cc-needs">
      <p>
        {capitalise(why)}.{refused ? " The browser said no; press again to see its question." : ""}
      </p>
      {origins.length > 0 && (
        <button type="button" className="gk-btn small primary" onClick={allow}>
          Allow {hostsOf(origins).join(", ")}
        </button>
      )}
    </div>
  );
}

/** AI: connecting and its keys first; the tagging settings one step in, inside the same sheet. */
function AiSheet({ details, onClose, onView }: { details: boolean; onClose: () => void; onView: (view?: "details") => void }) {
  const [ai, setAi] = useState<{ settings: AiSettings; tagging: Tagging; offer: TaggingOffer | undefined; unread: number }>();
  useEffect(() => {
    const p = platform();
    const read = async () => {
      const h = await aiFeature.here(p);
      const provider = h.tagging.state === "ready" ? providerOf(h.settings, h) : undefined;
      // What "read the ones not read yet" would send: only keeps from sources that are switched on, none the person marked.
      const unread = provider
        ? unreadNow(await getStorage().listCaptures().catch(() => []), h.settings.reads, (c) => isEnrichedBy(c, provider), leavesDevice(taggingCardOf(h.settings))).length
        : 0;
      setAi({ settings: h.settings, tagging: h.tagging, offer: h.offer, unread });
    };
    void read();
    const stop = p.storage.watch(watchedKeys(aiFeature), () => void read());
    const stopGranted = p.permissions.onAdded(() => void read());
    return () => {
      stop();
      stopGranted();
    };
  }, []);
  if (details)
    return (
      <>
        <button type="button" className="linkish cc-back" onClick={() => onView(undefined)}>
          ← {TERMS.ai}
        </button>
        <AiSection />
      </>
    );
  if (!ai) return null;
  return <ConnectAi current={ai.settings} tagging={ai.tagging} offer={ai.offer} unread={ai.unread} onDone={onClose} onDetails={() => onView("details")} />;
}

const LOOK_TEXT: Record<Look, string> = {
  day: "The Archive: a catalogue on paper, titles in a serif.",
  night: "Xerox: a soft black page, thin rules, titles in bold type.",
  system: "Day while your computer is light, Night while it is dark.",
};

function LookSheet() {
  const look = useStoredLook();
  return (
    <div className="cc-looks" role="radiogroup" aria-label={TERMS.look}>
      {LOOKS.map((l) => (
        <button key={l} type="button" role="radio" aria-checked={look === l} className="cc-look" data-look={l} onClick={() => void setLook(l)}>
          <span className="cc-look-name">{LOOK_NAMES[l]}</span>
          <span className="cc-look-text">{LOOK_TEXT[l]}</span>
        </button>
      ))}
      <p className="cc-note">Pictures keep their own colours in every look. This device only: each of your devices picks its own.</p>
    </div>
  );
}

/** Help: the usage diary first (while it is not parked), then Check everything, then Report a problem. Nothing else moves in here. */
function LabSheet() {
  const [checks, setChecks] = useState<{ at: Date; lines: CheckLine[] }>();
  const check = useRef<HTMLHeadingElement>(null);
  // #check opens Help straight at Check everything (the Sync sheet's History links here).
  useEffect(() => {
    if (location.hash.replace(/^#/, "").split("?")[0] !== "check") return;
    const id = window.setTimeout(() => check.current?.scrollIntoView({ block: "start" }), 120);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <>
      <Slot name="help.top" />
      {!isParked("diary") && <DiarySection />}
      <h3 className={isParked("diary") ? "cc-sub cc-sub-first" : "cc-sub"} id="check" ref={check}>
        Check everything
      </h3>
      <CheckEverything auto onResults={setChecks} />
      <ReportProblem checks={checks} />
    </>
  );
}

/** Leave with everything: the whole library as one zip, from here. */
function ExportAll({ count }: { count: number | undefined }) {
  const [busy, setBusy] = useState(false);
  useHoldUpdate(busy, "export");
  const [done, setDone] = useState<string>();
  const run = async () => {
    setBusy(true);
    setDone(undefined);
    try {
      const { zip, captures } = await exportLibrary(getStorage());
      downloadBlob(zip, `gonnakeepthis-library-${new Date().toISOString().slice(0, 10)}.zip`);
      void record({ kind: "library", action: "export", count: captures });
      setDone(`${captures.toLocaleString()} in the zip`);
    } catch (e) {
      setDone(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {done && <span className="cc-facts" role="status">{done}</span>}
      <button type="button" className="linkish" disabled={busy || !count} onClick={() => void run()}>
        {busy ? "Exporting…" : "Export everything"}
      </button>
    </>
  );
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

