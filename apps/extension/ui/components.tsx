import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { watchLeave } from "./hover";
import { useLayer } from "./layers";
import logoUrl from "./logo.svg?inline";
import { platform } from "../lib/platform";
import { prettyShortcut } from "../lib/shortcut-label";
import { holdUpdate } from "../lib/update-wait";
import { cachedLook, currentTheme, followLook, type Theme, type Look, LOOK_KEY, lookLabel, nextLook, parseLook, readLook, setLook } from "./look/look";

export { logoUrl };

/** The sticker mark, optionally with the wordmark next to it. */
export function Logo({ wordmark = true, href }: { wordmark?: boolean; href?: string }) {
  const body = (
    <>
      <img src={logoUrl} alt="" width={36} height={36} />
      {wordmark && (
        <span className="gk-wordmark">
          Gonna<b>Keep</b>This
        </span>
      )}
    </>
  );
  return href ? (
    <a className="gk-logo" href={href} aria-label="GonnaKeepThis">
      {body}
    </a>
  ) : (
    <span className="gk-logo" aria-label={wordmark ? undefined : "GonnaKeepThis"}>
      {body}
    </span>
  );
}

/**
 * One plain line per feature on what leaves this browser: what is sent, to
 * whom, and when. `to` empty means it stays here.
 */
export function Leaves({ to, children }: { to?: string; children: ReactNode }) {
  return (
    <p className={`gk-leaves${to ? " out" : ""}`} data-testid="leaves">
      <Icon name={to ? "cloud" : "lock"} aria-hidden="true" />
      <span>
        <b>{to ? `Leaves this device, to ${to}:` : "Stays on this device:"}</b> {children}
      </span>
    </p>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="gk-kbd">{children}</kbd>;
}

/** Splits "Alt+Shift+K" into keycaps; on a Mac one cap of symbols ("⌃⇧K"), as Chrome writes it there. */
export function Shortcut({ keys }: { keys: string }) {
  const mac = /Mac/.test(navigator.platform);
  const parts = mac ? [prettyShortcut(keys, true)] : keys.split("+").filter(Boolean);
  return (
    <span className="gk-shortcut">
      {parts.map((k, i) => (
        <span key={i}>
          {i > 0 && <span aria-hidden="true"> + </span>}
          <Kbd>{k}</Kbd>
        </span>
      ))}
    </span>
  );
}

// ---- look -------------------------------------------------------------------

/**
 * Call before the first render: the page paints in the look it last knew,
 * then follows the stored setting live (ui/look/look.ts).
 */
export function applyTheme(): void {
  followLook();
}

/** The Look setting, live, and a way to step it (Night, Day, System). For a menu entry. */
export function useLook(): [Look, () => void] {
  const [look, setLookState] = useState<Look>(cachedLook);
  useEffect(() => {
    void readLook().then(setLookState);
    try {
      return platform().storage.watch([LOOK_KEY], (c) => setLookState(parseLook(c[LOOK_KEY]?.newValue)));
    } catch {
      return undefined;
    }
  }, []);
  return [look, () => void setLook(nextLook(look))];
}
/** The theme showing now (day or night), live: for moment lines that must follow a switch without a reload. */
export function useShownTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  useEffect(() => {
    const root = document.documentElement;
    const obs = new MutationObserver(() => setTheme(currentTheme(root)));
    obs.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return theme;
}
export const lookIcon = (l: Look): IconName => (l === "system" ? "auto" : l === "day" ? "sun" : "moon");
export { lookLabel };

// ---- the look's components (classes in ui/base.css) ----------------------------

/**
 * Mono is for the terse fact only (Off, "R2 · synced 5 min ago", a count, a
 * date). A status line joins its parts with " · "; a part that is a clause or a
 * sentence is set in the prose face, at the same size, in the same ink.
 */
export const isFact = (part: string): boolean => part.length <= 22 && !/[,.;:!?]/.test(part);

/**
 * A status line as facts and clauses: "Off · every picture as a real file".
 * Callers that know their parts pass them; a plain string falls back to a
 * guess per " · " part (isFact).
 */
export function StatusLine({ text, parts }: { text?: string; parts?: readonly { text: string; kind: "fact" | "clause"; help?: string }[] }) {
  const list: readonly { text: string; kind: "fact" | "clause"; help?: string }[] = parts ?? (text ?? "").split(" · ").map((t) => ({ text: t, kind: isFact(t) ? ("fact" as const) : ("clause" as const) }));
  return (
    <>
      {list.map((part, i) => (
        <span key={i} className={part.kind === "fact" ? "gk-fact" : "gk-say"}>
          {i > 0 && <span className="gk-fact">{" · "}</span>}
          {part.help ? <span data-help={part.help}>{part.text}</span> : part.text}
        </span>
      ))}
    </>
  );
}

/**
 * A row with one status line: the Control Center's and the sheets' unit. The
 * title is one glossary word; `control` sits at the right (an ON/OFF box, a
 * link, a count). With `onOpen` the whole row is a button that opens its sheet.
 */
export function Row({ title, line, control, state, ai, onOpen }: { title: ReactNode; line?: ReactNode; control?: ReactNode; state?: "off" | "ready" | "needs-you"; ai?: boolean; onOpen?: () => void }) {
  const className = ["gk-row", state === "needs-you" && "needs", ai && "ai"].filter(Boolean).join(" ");
  const body = (
    <>
      <span className="gk-row-title">{title}</span>
      {line != null && <span className="gk-row-line">{typeof line === "string" ? <StatusLine text={line} /> : line}</span>}
    </>
  );
  if (!onOpen) return <div className={className}>{body}{control != null && <span className="gk-row-ctl">{control}</span>}</div>;
  // The control stays its own target: a row button may not hold another button.
  return (
    <div className={className}>
      <button type="button" className="gk-row-open" onClick={onOpen}>
        {body}
      </button>
      {control != null && <span className="gk-row-ctl">{control}</span>}
    </div>
  );
}

/** An ON/OFF box. Same shape in both looks. */
export function OnOff({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="gk-switch">
      <input type="checkbox" checked={on} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.currentTarget.checked)} />
    </label>
  );
}

/** The status pill: all in order, or what needs you. */
export function StatusPill({ state = "ready", children, onClick, href }: { state?: "off" | "ready" | "needs-you"; children: ReactNode; onClick?: () => void; href?: string }) {
  const className = `gk-pill${state === "needs-you" ? " needs" : state === "off" ? " off" : ""}`;
  if (href) return <a className={className} href={href}>{children}</a>;
  return (
    <button type="button" className={className} onClick={onClick}>
      {children}
    </button>
  );
}

/** Tabs inside a sheet (Sync: Storage, Devices, History). */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="gk-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            const i = tabs.findIndex((x) => x.id === value);
            const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            onChange(tabs[(i + step + tabs.length) % tabs.length]!.id);
          }}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** The mark of a moment: a stamp by day, a cut-out label by night. Once per screen at most. */
export function Stamp({ children }: { children: ReactNode }) {
  return <span className="gk-stamp">{children}</span>;
}

// ---- menu ---------------------------------------------------------------------

export interface MenuEntry {
  label: string;
  icon?: IconName;
  /** Shown at the end of the row, like a shortcut. */
  hint?: string;
  /** A second line saying what the entry does, for the ones that need it. */
  note?: string;
  disabled?: boolean;
  /** Keeps the menu open (a toggle that shows its new state). */
  stay?: boolean;
  run: () => void;
}

/**
 * A "more" button with a small menu: arrow keys move, Enter runs, Escape or a
 * click elsewhere closes. For the things a page needs now and then, so they
 * stay out of the header until asked for.
 */
export function Menu({
  label,
  entries,
  icon = "more",
  trigger,
  className = "gk-btn ghost icon",
  head,
}: {
  label: string;
  entries: Array<MenuEntry | "-">;
  icon?: IconName;
  /** What the button shows instead of the icon. */
  trigger?: ReactNode;
  className?: string;
  /** A line at the top of the menu. */
  head?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <span className="gk-menu-wrap">
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger ?? <Icon name={icon} />}
      </button>
      {open && <MenuList entries={entries} head={head} onClose={() => setOpen(false)} opener={button} />}
    </span>
  );
}

function MenuList({
  entries,
  onClose,
  opener,
  head,
}: {
  entries: Array<MenuEntry | "-">;
  onClose: () => void;
  opener: RefObject<HTMLButtonElement | null>;
  head?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useLayer(root, { onEscape: onClose, modal: false, initialFocus: first, returnFocus: () => opener.current });
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !opener.current?.contains(t)) onClose();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [onClose, opener]);
  const move = (e: React.KeyboardEvent) => {
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
    if (to === null) {
      if (e.key === "Tab") onClose();
      return;
    }
    e.preventDefault();
    items[(to + items.length) % items.length]?.focus();
  };
  // A menu that has no room under its button opens above it (the popup's footer), and never runs off the window:
  // where neither side holds it whole, it takes the roomier one and scrolls.
  const [fit, setFit] = useState<{ up: boolean; max?: number }>({ up: false });
  useLayoutEffect(() => {
    const menu = root.current?.getBoundingClientRect();
    const button = opener.current?.getBoundingClientRect();
    if (!menu || !button) return;
    const below = window.innerHeight - button.bottom - 12;
    const above = button.top - 12;
    if (menu.height <= below) return;
    const up = above > below;
    const room = up ? above : below;
    setFit({ up, ...(menu.height > room ? { max: Math.max(120, room) } : {}) });
  }, [opener]);
  let firstSet = false;
  return (
    <div ref={root} className={fit.up ? "gk-menu up" : "gk-menu"} role="menu" onKeyDown={move} style={fit.max ? { maxHeight: fit.max, overflowY: "auto" } : undefined}>
      {head && <div className="gk-menu-head">{head}</div>}
      {entries.map((entry, i) => {
        if (entry === "-") return <hr key={i} />;
        const isFirst = !firstSet && !entry.disabled;
        if (isFirst) firstSet = true;
        return (
          <button
            key={i}
            ref={isFirst ? first : undefined}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              // Focus goes back to the menu button first, so a dialog the entry opens returns there too.
              if (!entry.stay) {
                opener.current?.focus({ preventScroll: true });
                onClose();
              }
              entry.run();
            }}
          >
            {entry.icon ? <Icon name={entry.icon} /> : <span className="gk-ico" />}
            <span>
              {entry.label}
              {entry.note && <small>{entry.note}</small>}
            </span>
            {entry.hint && <kbd className="gk-kbd">{entry.hint}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

export function LookToggle() {
  const [look, step] = useLook();
  const label = lookLabel(look);
  return (
    <button type="button" className="gk-btn ghost icon" onClick={step} title={label} aria-label={label}>
      <Icon name={lookIcon(look)} />
    </button>
  );
}

// ---- unsaved changes ----------------------------------------------------------

/** While `active`, a new version of the add-on waits instead of closing this page (lib/update-wait.ts). */
export function useHoldUpdate(active: boolean, why: string): void {
  useEffect(() => (active ? holdUpdate(why) : undefined), [active, why]);
}

/**
 * While `dirty`, leaving or reloading the page asks first (the browser's own
 * prompt). Inside `scope`, ⌘/Ctrl+S and Enter in a one-line field run `save`.
 */
export function useUnsavedChanges(dirty: boolean, save: () => void, scope?: RefObject<HTMLElement | null>): void {
  const latest = useRef(save);
  latest.current = save;
  useHoldUpdate(dirty, "unsaved");
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty]);
  useEffect(() => {
    const el = scope?.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      const field = t instanceof HTMLInputElement && ["text", "password", "number", "url", "email", "search"].includes(t.type);
      if (((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") || (e.key === "Enter" && field && !e.isComposing)) {
        e.preventDefault();
        latest.current();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  });
}

/** "Not applied yet" next to an Apply button. */
export function UnsavedMark({ dirty }: { dirty: boolean }) {
  return dirty ? (
    <span className="gk-unsaved" role="status">
      Not applied yet
    </span>
  ) : null;
}

// ---- toasts -----------------------------------------------------------------

export type ToastKind = "info" | "ok" | "error";
export interface ToastAction {
  label: string;
  run: () => void;
}
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
  action?: ToastAction | undefined;
}
export type PushToast = (message: string, kind?: ToastKind, action?: ToastAction) => void;

const TOAST_MS = { info: 3500, ok: 3500, error: 7000 } as const;
/** Long enough to read the message and reach the button. */
const ACTION_TOAST_MS = 8000;

/**
 * A small stack of toasts at the bottom of the page. A toast can carry one
 * action (Undo). Pointing at or focusing the stack holds every timer, so a
 * toast never vanishes under the cursor.
 */
export function useToasts(): [PushToast, ReactNode] {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, { left: number; started: number; handle?: number }>());
  const held = useRef(false);
  const stack = useRef<HTMLDivElement>(null);

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t?.handle) window.clearTimeout(t.handle);
    timers.current.delete(id);
    setItems((list) => list.filter((x) => x.id !== id));
    // The closed toast may have held the focus, and a removed element sends no blur: let go if nothing holds the stack now.
    window.setTimeout(() => {
      const el = stack.current;
      if (held.current && el && !el.matches(":hover") && !el.contains(el.ownerDocument.activeElement)) hold(false);
    });
  }, []);

  const arm = useCallback(
    (id: number) => {
      const t = timers.current.get(id);
      if (!t || held.current) return;
      t.started = Date.now();
      t.handle = window.setTimeout(() => dismiss(id), t.left);
    },
    [dismiss],
  );

  const leaveWatch = useRef<() => void>(undefined);
  useEffect(() => () => leaveWatch.current?.(), []);
  const hold = (on: boolean) => {
    if (held.current === on) return;
    held.current = on;
    // A toast closed under the pointer takes the stack's pointerleave with it: let go once the pointer is elsewhere.
    // With focus still inside, keep watching: the stack lets go when both have gone.
    leaveWatch.current?.();
    leaveWatch.current = undefined;
    const watch = () => {
      if (!stack.current) return;
      leaveWatch.current = watchLeave(stack.current, () => {
        leaveWatch.current = undefined;
        if (stack.current?.contains(stack.current.ownerDocument.activeElement)) watch();
        else hold(false);
      });
    };
    if (on) watch();
    for (const [id, t] of timers.current) {
      if (on) {
        if (t.handle) window.clearTimeout(t.handle);
        t.handle = undefined;
        t.left = Math.max(1200, t.left - (Date.now() - t.started));
      } else arm(id);
    }
  };

  const push = useCallback<PushToast>(
    (message, kind = "info", action) => {
      const id = ++seq.current;
      setItems((list) => {
        // A repeat replaces the older copy instead of stacking; three at most.
        const kept = list.filter((t) => t.message !== message);
        for (const old of [...list.filter((t) => t.message === message), ...kept.slice(0, Math.max(0, kept.length - 2))]) {
          const t = timers.current.get(old.id);
          if (t?.handle) window.clearTimeout(t.handle);
          timers.current.delete(old.id);
        }
        return [...kept.slice(-2), { id, message, kind, action }];
      });
      timers.current.set(id, { left: action ? ACTION_TOAST_MS : TOAST_MS[kind], started: Date.now() });
      arm(id);
    },
    [arm],
  );

  const node = (
    <div
      ref={stack}
      className="gk-toasts"
      role="status"
      aria-live="polite"
      data-gk-layer-free=""
      onPointerEnter={() => hold(true)}
      onPointerLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && hold(false)}
    >
      {items.map((t) => (
        <div key={t.id} className={`gk-toast ${t.kind}`}>
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="gk-toast-action"
              onClick={() => {
                t.action?.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          {(t.kind === "error" || t.action) && (
            <button type="button" className="gk-toast-close" aria-label="Dismiss" title="Dismiss" onClick={() => dismiss(t.id)}>
              <Icon name="close" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
  return [push, node];
}
