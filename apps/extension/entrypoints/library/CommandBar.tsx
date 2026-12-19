import type { Capture } from "@gonnakeepthis/core";
import { useMemo, useRef, useState } from "react";
import { type Command, matchCommands } from "../../lib/commands";
import { readPasted } from "../../lib/pasted-code";
import { Kbd } from "../../ui/components";
import { TERMS } from "../../ui/copy";
import { Icon, type IconName } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";
import { altOf, Thumb } from "./Media";

export interface BarCommand extends Command {
  icon: IconName;
  run: () => void;
}

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const PICTURES = 6;
const GROUPS: BarCommand["group"][] = ["Do", "Show", "Settings"];
/** What a group is called on screen: the settings live in the Control Center. */
const groupName = (g: string) => (g === "Settings" ? TERMS.controlCenter : g);

type Row = { kind: "command"; command: BarCommand } | { kind: "picture"; capture: Capture };

/**
 * ⌘K / Ctrl+K: one box for everything. Type a few letters to find an action,
 * a Settings page or a picture; ↵ runs it, and on a picture ⌘↵ copies it.
 */
export function CommandBar({
  commands,
  findPictures,
  onOpen,
  onCopy,
  onClose,
}: {
  commands: BarCommand[];
  findPictures: (text: string) => Capture[];
  onOpen: (c: Capture) => void;
  onCopy: (c: Capture) => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  useLayer(root, { onEscape: onClose, initialFocus: input });

  const rows = useMemo<Row[]>(() => {
    // A pasted code (a browser link, or one the extras know): one thing to do with it.
    const pasted = readPasted(query);
    if (pasted)
      return [
        {
          kind: "command",
          command: {
            id: `pasted-${pasted.kind}`,
            group: "Do",
            icon: pasted.kind === "link" ? "link" : "share",
            label: pasted.label,
            run: () =>
              // A code for this page opens here; any other page opens beside it.
              pasted.path.startsWith("/library.html")
                ? void (location.href = browser.runtime.getURL(pasted.path as "/options.html"))
                : void browser.tabs.create({ url: browser.runtime.getURL(pasted.path as "/options.html") }),
          },
        },
      ];
    const matched = matchCommands(commands, query);
    const pictures = query.trim() ? findPictures(query).slice(0, PICTURES) : [];
    // Groups keep their rows together; with a query, the group of the best match comes first.
    const groups = query.trim() ? [...new Set(matched.map((c) => c.group))] : GROUPS;
    const ordered = groups.flatMap((g) => matched.filter((c) => c.group === g));
    // A typed word that names pictures puts them first; actions follow.
    const commandRows = ordered.map((command): Row => ({ kind: "command", command }));
    const pictureRows = pictures.map((capture): Row => ({ kind: "picture", capture }));
    return query.trim() && !matched.length ? pictureRows : [...commandRows, ...pictureRows];
  }, [commands, query, findPictures]);
  const current = Math.min(at, Math.max(0, rows.length - 1));

  const run = (row: Row | undefined, copy = false) => {
    if (!row) return;
    onClose();
    if (row.kind === "command") row.command.run();
    else if (copy) onCopy(row.capture);
    else onOpen(row.capture);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = (current + step + rows.length) % Math.max(1, rows.length);
      setAt(next);
      root.current?.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(rows[current], e.metaKey || e.ctrlKey);
    }
  };

  let lastGroup = "";
  return (
    <div className="overlay center command-overlay" {...backdropProps(onClose)}>
      <section ref={root} className="command-bar" role="dialog" aria-modal="true" aria-label="Commands and search">
        <div className="command-input">
          <Icon name="search" />
          <input
            ref={input}
            value={query}
            placeholder="Do something, open a setting, or find a picture…"
            aria-label="Command or picture"
            aria-controls="command-list"
            aria-activedescendant={rows.length ? `command-row-${current}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
          />
        </div>
        <ul id="command-list" role="listbox" aria-label="Results">
          {rows.length === 0 && <li className="command-empty gk-muted">Nothing called that. Try another word.</li>}
          {rows.map((row, i) => {
            const group = row.kind === "command" ? row.command.group : "Pictures";
            const head = group !== lastGroup ? group : undefined;
            lastGroup = group;
            return [
              head && (
                <li key={`h-${head}`} className="command-group" role="presentation">
                  {groupName(head)}
                </li>
              ),
              <li
                key={row.kind === "command" ? row.command.id : row.capture.id}
                id={`command-row-${i}`}
                data-row={i}
                role="option"
                aria-selected={i === current}
                className={`command-row${i === current ? " on" : ""}${row.kind === "picture" ? " picture" : ""}`}
                onPointerMove={() => i !== current && setAt(i)}
                onClick={(e) => run(row, e.metaKey || e.ctrlKey)}
              >
                {row.kind === "command" ? (
                  <>
                    <span className="command-icon" aria-hidden="true">
                      <Icon name={row.command.icon} />
                    </span>
                    <span className="command-label">{row.command.label}</span>
                    {row.command.hint && <span className="command-hint gk-muted">{row.command.hint}</span>}
                  </>
                ) : (
                  <>
                    <span className="command-thumb" aria-hidden="true">
                      <Thumb capture={row.capture} live={false} />
                    </span>
                    <span className="command-label">{altOf(row.capture)}</span>
                  </>
                )}
              </li>,
            ];
          })}
        </ul>
        <footer className="command-foot gk-muted">
          <span>
            <Kbd>↵</Kbd> {rows[current]?.kind === "picture" ? "open" : "do it"}
          </span>
          <span>
            <Kbd>{mod}</Kbd>
            <Kbd>↵</Kbd> copy a picture
          </span>
          <span>
            <Kbd>Esc</Kbd> close
          </span>
        </footer>
      </section>
    </div>
  );
}
