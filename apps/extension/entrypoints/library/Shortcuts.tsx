import { useShelvesShown } from "../../ui/useShown";
import { isParked } from "../../lib/parked";
import { useRef } from "react";
import { Kbd } from "../../ui/components";
import { ACTION_WORDS, comboKeys, isMacPlatform, type ItemAction, KEYMAP, type Surface } from "../../ui/keymap";
import { Icon } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";
import { CommandKeys, openShortcutSettings, PickerShortcut, useCommandShortcuts } from "../../ui/PickerShortcut";

const mac = isMacPlatform();
const mod = mac ? "⌘" : "Ctrl";

/** One row per action this surface has, keys from the shared key map. */
const itemKeys = (surface: Surface): [string[], string][] =>
  (Object.keys(KEYMAP) as ItemAction[]).flatMap((a) => {
    const c = KEYMAP[a][surface]?.[0];
    if (!c) return [];
    const word = a === "link" ? "copy the link (not for GIFs you made)" : a === "file" && surface === "picker" ? "show the file in its folder (popup and sidebar)" : ACTION_WORDS[a];
    return [[comboKeys(c, mac), word] as [string[], string]];
  });

const GROUPS: { title: string; keys: [string[], string][] }[] = [
  {
    title: "Library",
    keys: [
      [["/"], "search"],
      [[mod, "K"], "commands, settings and pictures"],
      [["←", "↑", "→", "↓"], "move between cards"],
      [["Home", "End"], "first or last card"],
      ...itemKeys("library"),
      [["E"], "look elsewhere for more like it"],
      [["]"], "show or hide the pane beside the grid (wide windows)"],
      [[mod, "Z"], "undo the unkeep"],
      [["Esc"], "step back: clear the search, then the filters"],
      [["?"], "this list"],
    ],
  },
  {
    title: "Seen lately",
    keys: [
      [["K"], "keep it"],
      [["⌫"], "not for me"],
      [["E"], "look elsewhere for more like it"],
      [["↵"], "show it in its thread"],
    ],
  },
  {
    title: "Open item",
    keys: [[["←", "→"], "previous, next"], ...itemKeys("detail"), [["Esc"], "close"]],
  },
];

const picker = (shelves: boolean): [string[], string][] => [
  ...itemKeys("picker").map(([k, w]): [string[], string] => [k, w === "send" ? "send: into the reply box, or copied where it can't go in" : w]),
  ...(shelves ? [[["Tab"], "next library (in a reply box)"] as [string[], string]] : []),
  [["Esc"], "clear the search, then close"],
];

/** The browser-wide shortcuts, read from their real bindings so a rebound key shows as it is. */
const PAGE: [string[], string][] = [
  [["keep-focused"], "keep the picture the Keep button is on"],
  [["toggle-keep-buttons"], "Keep buttons on or off for this site"],
  [["_execute_sidebar_action", "open-sidebar"], "your library in the sidebar"],
];

function PageGroup() {
  const all = useCommandShortcuts();
  return (
    <section>
      <h3>On any web page</h3>
      <ul>
        {PAGE.map(([names, what]) => {
          const name = names.find((n) => all && n in all);
          if (all && !name) return null;
          return (
            <li key={what}>
              <span className="keys">
                <CommandKeys shortcut={all && name ? all[name] : undefined} />
              </span>
              {what}
            </li>
          );
        })}
        <li>
          <button type="button" className="gk-btn ghost small" onClick={openShortcutSettings}>
            Change these keys
          </button>
        </li>
      </ul>
    </section>
  );
}

/** Every key the pages answer to, opened with ? or the keyboard button. */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  const shelvesHere = useShelvesShown();
  const root = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useLayer(root, { onEscape: onClose, initialFocus: closeRef });
  return (
    <div className="overlay center" {...backdropProps(onClose)}>
      <section ref={root} className="shortcuts-sheet" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" tabIndex={-1}>
        <header className="import-head">
          <span className="sticker-icon" aria-hidden="true">
            <Icon name="keyboard" />
          </span>
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" className="gk-btn ghost icon close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>
        <div className="shortcut-groups">
          {GROUPS.map((g) => (
            <Group key={g.title} title={g.title} keys={g.keys} />
          ))}
          <Group title="Picker, in any reply box, the popup and the sidebar" keys={picker(shelvesHere)}>
            <li>
              <span className="keys">
                <PickerShortcut />
              </span>
              open it
            </li>
          </Group>
          <PageGroup />
        </div>
      </section>
    </div>
  );
}

function Group({ title, keys, children }: { title: string; keys: [string[], string][]; children?: React.ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      <ul>
        {children}
        {keys.map(([combo, what]) => (
          <li key={what}>
            <span className="keys">
              {combo.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
            {what}
          </li>
        ))}
      </ul>
    </section>
  );
}
