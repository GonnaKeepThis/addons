/**
 * A shortcut as people read it. commands.getAll() gives "⌥⇧K" in Chrome on a
 * Mac but "MacCtrl+Shift+K" in Firefox there, where "Ctrl" means Command and
 * "MacCtrl" means Control. On a Mac both read as the symbols on the keys.
 */
export function prettyShortcut(shortcut: string, mac: boolean): string {
  if (!mac || !shortcut.includes("+")) return shortcut;
  const parts = shortcut.split("+").map((p) => p.trim());
  const key = parts.pop() ?? "";
  const order = ["MacCtrl", "Alt", "Shift", "Command", "Ctrl"];
  const symbol: Record<string, string> = { MacCtrl: "⌃", Alt: "⌥", Shift: "⇧", Command: "⌘", Ctrl: "⌘" };
  // Apple's order: Control, Option, Shift, Command.
  const mods = parts.filter((p) => p in symbol).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (mods.length !== parts.length) return shortcut;
  return [...new Set(mods.map((m) => symbol[m]))].join("") + key;
}
