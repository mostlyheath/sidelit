// The "Show" switches: what the quiet default hides and a person can bring back. Each is off by default and
// remembered per device. This file is the one place that reads them from storage and the one that writes them.
// A switch changes only what is drawn; it never reaches an editor or a document (safety invariant 10).
export const SWITCHES = [
  { name: "status-bar", label: "Status Bar" },
  { name: "request-details", label: "Request Details" },
  { name: "toolbar-open-file", label: "Toolbar: Open File" },
  { name: "toolbar-dev-server", label: "Toolbar: Dev Server" },
  { name: "toolbar-inspect", label: "Toolbar: Inspect" },
  { name: "toolbar-notes", label: "Toolbar: Notes" },
] as const;

export type SwitchName = (typeof SWITCHES)[number]["name"];
export type Shown = Record<SwitchName, boolean>;

export const SHOWN_KEY = "shown";
// A saved value longer than this is not ours.
const MAX_SAVED = 1024;

export const switchId = (name: SwitchName) => `show-${name}`;

/** The switch a table id names, or nothing. */
export function switchOf(id: string): SwitchName | undefined {
  return SWITCHES.find((s) => switchId(s.name) === id)?.name;
}

export function allShown(on: boolean): Shown {
  return Object.fromEntries(SWITCHES.map((s) => [s.name, on])) as Shown;
}

export const anyShown = (shown: Shown) => SWITCHES.some((s) => shown[s.name]);
export const everyShown = (shown: Shown) => SWITCHES.every((s) => shown[s.name]);

/** Parse what storage held. Missing, oversized, malformed, or not an object: all off. Only `true` turns one on. */
export function parseShown(raw: string | null): Shown {
  const off = allShown(false);
  if (!raw || raw.length > MAX_SAVED) return off;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return off; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return off;
  const saved = value as Record<string, unknown>;
  for (const s of SWITCHES) off[s.name] = saved[s.name] === true;
  return off;
}

export const serializeShown = (shown: Shown) => JSON.stringify(Object.fromEntries(SWITCHES.map((s) => [s.name, shown[s.name] === true])));

type Store = Pick<Storage, "getItem" | "setItem">;

export function readShown(store: Store = localStorage): Shown {
  try { return parseShown(store.getItem(SHOWN_KEY)); } catch { return allShown(false); }
}

export function writeShown(shown: Shown, store: Store = localStorage): void {
  try { store.setItem(SHOWN_KEY, serializeShown(shown)); } catch { /* A full or blocked store only loses the memory. */ }
}
