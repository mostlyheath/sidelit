// What the command palette lists, built from the one action table, and how a typed query narrows it.
// The palette runs an entry by id through the same action path a menu click or key uses.
import { BY_ID, NATIVE, glyphs } from "./shortcuts";
import { SWITCHES, everyShown, anyShown, switchId, type Shown } from "./shown";

export interface Entry {
  id: string;
  label: string;
  // The menu it is in, as the person reads it. Searched as well as the label.
  menu: string;
  key?: string;
  // Why it does nothing right now. An entry with a reason is listed, dimmed, and choosing it does nothing.
  off?: string;
  // Set for a switch: whether it is on.
  on?: boolean;
}

export const SHOW_EVERYTHING = "show-everything";
export const SHOW_LESS = "show-less";

/** A row that lives in a submenu reads out of context as "Dark Theme: Stillwater Deep". */
export function paletteLabel(label: string, menu: string): string {
  const parts = menu.split(" → ");
  return parts.length > 1 && parts[1] !== "Show" ? `${parts[parts.length - 1]}: ${label}` : label;
}

/** Every action in the table, in table order, with the switches and the two that set them all. */
export function buildEntries(why: (id: string) => string | undefined, shown: Shown): Entry[] {
  const out: Entry[] = [];
  const last = SWITCHES[SWITCHES.length - 1].name;
  for (const command of NATIVE) {
    // The palette is open already; listing it would only close and reopen it.
    if (command.id === "palette") continue;
    const name = SWITCHES.find((s) => switchId(s.name) === command.id);
    if (name) {
      const on = shown[name.name];
      out.push({ id: command.id, label: `${on ? "Hide" : "Show"} ${name.label}`, menu: command.menu, on, off: why(command.id) });
      if (name.name === last) {
        out.push({ id: SHOW_EVERYTHING, label: "Show Everything", menu: "View → Show", off: everyShown(shown) ? "Everything is already shown" : undefined });
        out.push({ id: SHOW_LESS, label: "Show Less", menu: "View → Show", off: anyShown(shown) ? undefined : "Nothing extra is shown" });
      }
      continue;
    }
    out.push({
      id: command.id,
      label: paletteLabel(command.label, command.menu),
      menu: command.menu,
      key: command.keys[0] ? glyphs(command.keys[0]) : undefined,
      off: why(command.id),
    });
  }
  for (const id of ["show-me", "use-evidence"]) {
    out.push({ id, label: BY_ID.get(id)!.label, menu: "Selection", off: why(id) });
  }
  return out;
}

/** A palette entry that shows a machine in the sidebar: this prefix, then its label (empty for This Mac). */
export const MACHINE_ENTRY = "machine:";

/** The machine menu and each machine by name, listed only while the switcher is drawn. */
export function machineEntries(rows: { machine?: string; name: string }[], shown: string | undefined): Entry[] {
  const key = BY_ID.get("machines")!.keys[0];
  return [
    { id: "machines", label: "Machine Menu…", menu: "Sidebar", key: glyphs(key) },
    ...rows.map((row) => ({
      id: MACHINE_ENTRY + (row.machine ?? ""), label: `Show ${row.name} in the Sidebar`, menu: "Sidebar",
      off: row.machine === shown ? "The sidebar shows it already" : undefined,
    })),
  ];
}

/** Words in any order, each found in the label or the menu, case ignored. */
export function filterEntries(entries: Entry[], query: string): Entry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((entry) => {
    const text = `${entry.label} ${entry.menu}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
