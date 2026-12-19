import { extras } from "#gk-extras";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { syncFeature } from "../../lib/features";
import type { SyncHere } from "../../lib/features/sync";
import { platform } from "../../lib/platform";
import { codeFromHash, JOIN_HASH, joinHash } from "../../lib/device-link";
import { REMOVED_KEY } from "../../lib/devices";
import { chooseHeld, HELD_KEY, type HeldDeletes, loadHeld } from "../../lib/held-deletes";
import { carryOnAfterRestore } from "../../lib/older-library";
import { isBucket, type RemoteSettings, SETTINGS_KEY, STATUS_KEY, type SyncStatus } from "../../lib/remote-settings";
import { leavesTo, lineKeys, providerName, syncLineView } from "../../lib/sync-line";
import { Tabs, useToasts } from "../../ui/components";
import { TERMS } from "../../ui/copy";
import { Slot } from "../../ui/Slot";
import { DevicesSection } from "./DevicesSection";
import { SyncChoice } from "./SyncChoice";
import { RecentlyRemoved } from "../../ui/RecentlyRemoved";
import { BucketManage, ConnectBucket, LinkMaker } from "./Setup";
import { WhatHappened } from "./WhatHappened";
import "./sync-sheet.css";

/**
 * The one Sync sheet: Storage (where the library syncs, stop, change, link
 * a device), Devices (what syncs it, rename, remove) and History (what
 * happened, held-back deletes, Recently removed, and a way to Check everything in Help).
 * A build's extras may show a page of their own in Storage ("sync.page").
 *
 * Content only: the caller supplies the sheet frame titled "Sync". The flows
 * inside are the ones Settings had before; nothing here syncs by itself.
 */

export type SyncTab = "storage" | "devices" | "history";

const TABS = [
  { id: "storage", label: extras.ui?.syncTabLabel ?? "Storage" },
  { id: "devices", label: TERMS.devices },
  { id: "history", label: "History" },
] as const satisfies readonly { id: SyncTab; label: string }[];

const TAB_HASH: Record<SyncTab, string> = { storage: "connect-sync", devices: "devices", history: "sync-history" };

/** Which tab a page hash opens, or undefined when the hash isn't the Sync sheet's. */
export function syncTabFromHash(hash: string): SyncTab | undefined {
  const h = hash.replace(/^#/, "").split("?")[0] ?? "";
  if (h === "connect-sync" || h === "sync" || h === "link-browser" || h === JOIN_HASH) return "storage";
  if (h === "devices") return "devices";
  if (h === "recently-removed" || h === "sync-history") return "history";
  return undefined;
}

const FIRST_FIELD =
  'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled])';

/** A link flow asked for by the hash: make a code here, or join with one. */
type Flow = { kind: "link" } | { kind: "join"; code?: string };
function flowFromHash(hash: string): Flow | undefined {
  const h = hash.replace(/^#/, "").split("?")[0];
  if (h === "link-browser") return { kind: "link" };
  if (h === JOIN_HASH) {
    const code = codeFromHash(hash);
    return code ? { kind: "join", code } : { kind: "join" };
  }
  return undefined;
}

export function SyncSheet({
  onClose,
  tab: asked,
  onDetails,
}: {
  onClose: () => void;
  tab?: SyncTab;
  /** "All sync settings": the full sync form. Defaults to the stacked Settings page. */
  onDetails?: () => void;
}) {
  const [tab, setTab] = useState<SyncTab>(() => asked ?? syncTabFromHash(location.hash) ?? "storage");
  const [toast, toasts] = useToasts();
  const [sync, setSync] = useState<Pick<SyncHere, "settings" | "status" | "stored">>();
  // Inside Storage, before sync is on (or to change it): which way was picked. "bucket" and "choose" are built in; the extras name their own.
  const [way, setWay] = useState<string>();
  const [flow, setFlow] = useState<Flow | undefined>(() => flowFromHash(location.hash));

  useEffect(() => {
    if (asked) setTab(asked);
  }, [asked]);

  useEffect(() => {
    const p = platform();
    const read = async () => {
      const h = await syncFeature.here(p);
      setSync({ settings: h.settings, status: h.status, stored: h.stored });
    };
    void read();
    const stop = p.storage.watch([STATUS_KEY, SETTINGS_KEY, ...lineKeys()], () => void read());
    // Links inside the sheet ("Set up sync again", "Paste it") move between tabs and flows.
    const onHash = () => {
      const t = syncTabFromHash(location.hash);
      if (t) setTab(t);
      const f = flowFromHash(location.hash);
      if (f) setFlow(f);
      if (t === "storage" && !f) setWay(undefined);
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      stop();
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const settings = sync?.settings;

  const pick = (t: SyncTab) => {
    // Pressing the open tab again leaves a half-done flow: back to where things stand.
    if (t === tab) {
      setWay(undefined);
      setFlow(undefined);
    }
    setTab(t);
    history.replaceState(null, "", `#${TAB_HASH[t]}`);
  };
  // Typing starts right away: a step's first field takes focus when the sheet's content arrives or the step changes
  // (the frame's own focus runs before this content has loaded). Switching tabs leaves focus on the tabs.
  const panel = useRef<HTMLDivElement>(null);
  const step = `${flow?.kind ?? ""}|${flow?.kind === "join" ? (flow.code ?? "") : ""}|${way ?? ""}|${sync ? "loaded" : ""}`;
  useEffect(() => {
    if (!sync) return;
    let id = 0;
    let tries = 0;
    const tick = () => {
      const root = panel.current;
      if (!root) return;
      const wanted = root.querySelector<HTMLElement>("[data-autofocus]");
      const field = wanted ?? root.querySelector<HTMLElement>(FIRST_FIELD);
      // Focus already in the step stays, unless the step names its own field (a pasted code leaves only the phrase).
      if (field && !wanted && root.contains(document.activeElement) && document.activeElement !== root) return;
      if (wanted && document.activeElement === wanted) return;
      field?.focus({ preventScroll: true });
      if ((!field || document.activeElement !== field) && ++tries < 30) id = window.setTimeout(tick, 16);
    };
    // Timers, not animation frames: frames pause while the browser shows a permission prompt.
    id = window.setTimeout(tick, 16);
    return () => window.clearTimeout(id);
  }, [step]);

  const details = onDetails ?? (() => (location.hash = "sync-settings"));
  const line = settings ? syncLineView(settings, sync.status, new Date(), sync.stored) : undefined;

  return (
    <div className="sync-sheet">
      <div className="sync-head">
        {line ? (
          <p className="sync-where" title={line.title}>
            <span className={`gk-syncdot ${line.dot}`} aria-hidden="true" />
            <b>{line.where}</b>
            <span className="what"> · {line.what}</span>
          </p>
        ) : (
          <p className="sync-where" />
        )}
      </div>
      <Tabs label="Sync" tabs={TABS} value={tab} onChange={pick} />
      <div ref={panel} role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label} className="sync-panel">
        {tab === "storage" && settings?.enabled && sync?.status && sync.status.state !== "ok" && sync.status.older && (
          <OlderLibrary settings={settings} older={sync.status.older} running={sync.status.state === "running"} />
        )}
        {tab === "storage" && settings && (
          <StorageTab settings={settings} status={sync.status} way={way} setWay={setWay} flow={flow} setFlow={setFlow} onClose={onClose} onDetails={details} toast={toast} />
        )}
        {tab === "devices" && settings && <DevicesTab settings={settings} onTurnOn={() => pick("storage")} />}
        {tab === "history" && <HistoryTab />}
      </div>
      {toasts}
    </div>
  );
}

function StorageTab({
  settings,
  status,
  way,
  setWay,
  flow,
  setFlow,
  onClose,
  onDetails,
  toast,
}: {
  settings: RemoteSettings;
  status: SyncStatus | undefined;
  way: string | undefined;
  setWay: (w: string | undefined) => void;
  flow: Flow | undefined;
  setFlow: (f: Flow | undefined) => void;
  onClose: () => void;
  onDetails: () => void;
  toast: (text: string, tone?: "ok" | "error") => void;
}) {
  const syncOn = settings.enabled;
  const onBucket = syncOn && isBucket(settings);

  // Link this device to one that already syncs.
  if (flow?.kind === "join" || (flow?.kind === "link" && !syncOn)) {
    const code = flow.kind === "join" ? flow.code : undefined;
    return (
      <FlowFrame title="Link this device">
        <ConnectBucket key={code ?? ""} current={settings} startJoining {...(code ? { code } : {})} onDone={onClose} onDetails={onDetails} />
      </FlowFrame>
    );
  }
  // Make a code for another device (a link code is for a bucket of one's own).
  if (flow?.kind === "link" && onBucket)
    return (
      <FlowFrame title="Link another device">
        <LinkMaker settings={settings} onBack={() => setFlow(undefined)} />
      </FlowFrame>
    );

  // The extras' own page, for their targets and the ways they offer.
  if (extras.ui?.showsSyncPage?.(settings, way))
    return (
      <FlowFrame title={undefined}>
        <Slot name="sync.page" settings={settings} status={status} way={way} choose={setWay} onClose={onClose} toast={toast} />
      </FlowFrame>
    );

  const title = way === "bucket" ? (!syncOn ? "Connect your own storage" : onBucket ? "Change storage" : "Use your own storage") : undefined;

  const body =
    onBucket && !way ? (
      <BucketManage
        settings={settings}
        {...(status ? { status } : {})}
        onLink={() => setFlow({ kind: "link" })}
        onChange={() => setWay("bucket")}
        choose={setWay}
        onStopped={onClose}
        onDetails={onDetails}
      />
    ) : way === "bucket" || (syncOn && way !== "choose") ? (
      <ConnectBucket
        current={settings}
        onDone={onClose}
        onDetails={onDetails}
        onBack={() => setWay(undefined)}
        backLabel={onBucket ? "← Your own storage" : syncOn ? `← ${capitalise(leavesTo(settings))}` : "← Other ways to sync"}
      />
    ) : (
      <SyncChoice
        onLink={(code) => {
          if (code) location.hash = joinHash(code);
          else setFlow({ kind: "join" });
        }}
        onBucket={() => setWay("bucket")}
        choose={setWay}
      />
    );
  // Always the same wrapper: a flow must not remount (and lose its step) when its title comes or goes mid-way.
  return <FlowFrame title={title}>{body}</FlowFrame>;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function FlowFrame({ title, children }: { title: string | undefined; children: ReactNode }) {
  return (
    <section className="sync-flow" {...(title ? { "aria-label": title } : {})}>
      {title && <h3 className="sync-flow-title">{title}</h3>}
      {children}
    </section>
  );
}

function DevicesTab({ settings, onTurnOn }: { settings: RemoteSettings; onTurnOn: () => void }) {
  const [removed, setRemoved] = useState<boolean>();
  useEffect(() => {
    const p = platform();
    const read = () => void p.storage.get([REMOVED_KEY]).then((got) => setRemoved(!!got[REMOVED_KEY]));
    read();
    return p.storage.watch([REMOVED_KEY], read);
  }, []);
  return (
    <>
      <DevicesSection embedded />
      {!settings.enabled && removed === false && (
        <div className="sync-empty">
          <p>Your devices show up here once sync is on: each one, when it last synced, and a way to remove a lost one.</p>
          <button type="button" className="gk-btn" onClick={onTurnOn}>
            Turn on sync
          </button>
        </div>
      )}
    </>
  );
}

function HistoryTab() {
  return (
    <>
      <HeldBack />
      <RecentlyRemoved embedded />
      <WhatHappened />
      {/* Check everything looks at the whole product, so it lives in Help; History only points there. */}
      <p className="sync-check">
        <a className="linkish" href="#check">
          Check everything
        </a>
      </p>
    </>
  );
}

/**
 * The library that came back is older than this device's (a restored backup):
 * sync stopped, and this is the one way on. It puts back what this device has
 * and deletes nothing, so there is one button and no second question.
 */
function OlderLibrary({ settings, older, running }: { settings: RemoteSettings; older: NonNullable<SyncStatus["older"]>; running: boolean }) {
  const bucket = isBucket(settings);
  const name = providerName(settings);
  const [busy, setBusy] = useState(false);
  const n = older.onlyHere;
  const go = async () => {
    setBusy(true);
    await carryOnAfterRestore().catch(() => undefined);
    setBusy(false);
  };
  const working = busy || running;
  return (
    <section className="in-sheet held-back older-library" aria-labelledby="older-library-title">
      <h3 id="older-library-title">The library {bucket ? "in your bucket" : `on ${leavesTo(settings)}`} is older than the one on this device.</h3>
      <p className="gk-muted">
        That happens when {bucket ? "the bucket was restored" : `${name} was put back`} from a backup. Sync stopped here. Nothing changes until you choose.
      </p>
      <p className="older-facts">
        this device {older.here} · {bucket ? "bucket" : name} {older.there} · only here {n}
      </p>
      <p className="gk-muted small">
        {n ? "Putting them back" : "Carrying on"} deletes nothing, here or on your other devices. Something you deleted since the backup may come back; delete it again and it stays gone.
      </p>
      <div className="sheet-actions">
        <button type="button" className="gk-btn primary" disabled={working} onClick={() => void go()}>
          {working ? (n ? `Putting ${n} back` : "Carrying on") : n ? `Put ${n} back` : "Carry on"}
        </button>
        {!working && (
          <a className="gk-btn ghost" href="#check">
            Report a problem
          </a>
        )}
      </div>
      {!working && <p className="gk-muted small">Not expecting this? Ask first, then carry on.</p>}
    </section>
  );
}

/**
 * Deletes another device made that sync held back: the same choice as the
 * library's banner and sheet (the banner stays the way in; this is its home).
 */
function HeldBack() {
  const [held, setHeld] = useState<HeldDeletes>();
  const [choice, setChoice] = useState<"restore" | "apply">("restore");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const p = platform();
    const read = () => void loadHeld().then(setHeld);
    read();
    return p.storage.watch([HELD_KEY], read);
  }, []);
  if (!held) return null;
  const n = held.ids.length;
  const where = held.byName ?? "another device";
  const go = async () => {
    setBusy(true);
    await chooseHeld(choice).catch(() => undefined);
    setBusy(false);
  };
  return (
    <section className="in-sheet held-back" aria-labelledby="held-back-title">
      <h3 id="held-back-title">
        {n} pictures were deleted on {where}. They are held here.
      </h3>
      <p className="gk-muted">That many at once can be a slip or a lost device. Nothing changes until you choose.</p>
      <div className="held-choices" role="radiogroup" aria-label="What to do with them">
        <label className={choice === "restore" ? "held-choice on" : "held-choice"}>
          <input type="radio" name="held-back" checked={choice === "restore"} onChange={() => setChoice("restore")} />
          <span>
            <b>Put them back on all my devices</b>
            <small>Undoes the delete. {where === "another device" ? "That device" : where} gets them back too, unless you remove that device.</small>
          </span>
        </label>
        <label className={choice === "apply" ? "held-choice on" : "held-choice"}>
          <input type="radio" name="held-back" checked={choice === "apply"} onChange={() => setChoice("apply")} />
          <span>
            <b>Delete them here too</b>
            <small>They wait 30 days in Recently removed, in case.</small>
          </span>
        </label>
      </div>
      {choice === "restore" && (
        <p className="gk-muted small">
          Don't recognise this?{" "}
          <a href="#devices">Remove {where === "another device" ? "that device" : where}</a> first, then put them back.
        </p>
      )}
      <div className="sheet-actions">
        <button type="button" className={choice === "apply" ? "gk-btn danger" : "gk-btn primary"} disabled={busy} onClick={() => void go()}>
          {choice === "restore" ? `Put ${n} back` : `Delete ${n} here too`}
        </button>
        <a className="gk-btn ghost" href={platform().pages.url("/library.html")} target="_blank" rel="noreferrer">
          See them in the library
        </a>
      </div>
    </section>
  );
}
