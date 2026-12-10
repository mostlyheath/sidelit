// The machine switcher's words and lists (SID-102), as Plait's machine menu has them: every machine the person uses,
// each with its state in words and what waits there, and the two choices kept on the device, a machine's tint and
// whether the sidebar shows one machine or all. Pure: nothing here calls Rust or reads storage itself.
import type { RemoteStatus, WaitingEntry } from "./api";
import { MAX_REMEMBERED, byLabel, labelOk, own, stateWords } from "./remote-id";

/** Plait's eight swatches. Each theme block in style.css has a `--tint-NAME` for each, at 3:1 on its grounds. */
export const SWATCHES = ["orange", "clay", "olive", "lime", "teal", "slate", "purple", "stone"] as const;
export type Swatch = (typeof SWATCHES)[number];
export const SWATCH_NAMES: Record<Swatch, string> = {
  orange: "Orange", clay: "Clay", olive: "Olive", lime: "Lime", teal: "Teal", slate: "Slate", purple: "Purple", stone: "Stone",
};
export const isSwatch = (value: unknown): value is Swatch => typeof value === "string" && (SWATCHES as readonly string[]).includes(value);

/** What the sidebar lists: the machine it shows, or what waits on every machine first. */
export type Shows = "this" | "all";

// Kept beside the remembered machines, in a key of its own so a Sidelit from before it, which reads `remoteMachines`
// as a list of labels, neither misreads nor rewrites it.
export const LOOKS_KEY = "remoteMachineLooks";
export const LOOKS_VERSION = 1;

export interface Looks {
  tints: Record<string, Swatch>;
  shows: Shows;
  /** A newer Sidelit wrote the key: this one reads none of it and writes nothing over it. */
  newer?: boolean;
}

export const NO_LOOKS: Looks = { tints: {}, shows: "this" };

/** Read leniently: a tint for a label that is not one, or a swatch this build does not know, is left out. */
export function readLooks(raw: string | null): Looks {
  if (raw === null) return NO_LOOKS;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return NO_LOOKS; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return NO_LOOKS;
  const record = value as Record<string, unknown>;
  const version = record.v === undefined ? LOOKS_VERSION : record.v;
  if (typeof version !== "number" || !Number.isInteger(version)) return NO_LOOKS;
  if (version > LOOKS_VERSION) return { ...NO_LOOKS, newer: true };
  const tints = byLabel<Swatch>();
  const given = record.tints && typeof record.tints === "object" && !Array.isArray(record.tints) ? record.tints as Record<string, unknown> : {};
  for (const [machine, swatch] of Object.entries(given)) {
    if (Object.keys(tints).length >= MAX_REMEMBERED) break;
    // JSON.parse makes `__proto__` an own key; labelOk refuses it, as Rex does.
    if (labelOk(machine) && isSwatch(swatch)) tints[machine] = swatch;
  }
  return { tints, shows: record.shows === "all" ? "all" : "this" };
}

export const writeLooks = ({ tints, shows }: Looks) => JSON.stringify({ v: LOOKS_VERSION, tints, shows });

interface Known {
  states: Record<string, RemoteStatus>;
  remembered: string[];
  /** The machines Rust last said are reached over SSH. */
  ssh?: string[];
  waiting: Record<string, WaitingEntry[]>;
}

/** The machines the switcher lists after This Mac: the remembered ones in their order, then any other connected one. */
export function machinesOf(view: Known): string[] {
  const connected = Object.values(view.states).filter((s) => s.state === "connected").map((s) => s.machine);
  return [...view.remembered, ...connected.filter((m) => !view.remembered.includes(m))];
}

/** Whether there is anything to switch between. With one Mac and no other machine, nothing of this is drawn. */
export const switcherShown = (view: Known) => machinesOf(view).length > 0;

/** "2 waiting · 1 review", or "Nothing waiting". */
export function countWords(waiting: number, reviews: number): string {
  const parts = [waiting ? `${waiting} waiting` : "", reviews ? `${reviews} ${reviews === 1 ? "review" : "reviews"}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing waiting";
}

export type Reach = "on" | "off" | "busy";

export interface MachineRow {
  /** The Rex label; none for This Mac. */
  machine?: string;
  name: string;
  reach: Reach;
  /** What the machine reports, or its state, in words. */
  line: string;
  /** A failure stays on its row: the reason, what to do, and whether Retry and the install line help. */
  failure?: { text: string; next?: string; install?: boolean; retry: boolean };
  tint?: Swatch;
  /** How Sidelit reaches it, for a machine reached over SSH; otherwise it is Rex. */
  via?: "ssh";
  /** Remembered on this device, so a tint can be kept for it. */
  kept?: boolean;
}

/** One machine's row: its state in words, never by the mark's colour alone. */
export function machineRow(machine: string, status: RemoteStatus | undefined, waiting: number, reviews: number, tint?: Swatch): MachineRow {
  const base = { machine, name: machine, tint };
  if (!status) return { ...base, reach: "busy", line: "Checking…" };
  if (status.state === "connecting") return { ...base, reach: "busy", line: "Connecting…" };
  if (status.state === "connected") return { ...base, reach: "on", line: countWords(waiting, reviews) };
  const words = stateWords(status, machine);
  if (status.state === "notConnected") {
    return { ...base, reach: "off", line: "Not reachable", failure: { text: status.reason && status.reason !== "Not connected." ? status.reason : words.text, retry: true } };
  }
  return { ...base, reach: "off", line: words.short, failure: { text: words.text, next: words.next, install: words.install, retry: status.state !== "tooNew" } };
}

export const THIS_MAC = "This Mac";

/** This Mac first, with its open folder, then every other machine. */
export function machineRows(view: Known, reviews: { machine: string | null }[], folder: string, tints: Record<string, Swatch>): MachineRow[] {
  const here: MachineRow = { name: THIS_MAC, reach: "on", line: folder ? nameOf(folder) : "No folder open" };
  return [here, ...machinesOf(view).map((m) => {
    const status = own(view.states, m);
    const waiting = status?.state === "connected" ? own(view.waiting, m)?.length ?? 0 : 0;
    return { ...machineRow(m, status, waiting, reviews.filter((r) => r.machine === m).length, own(tints, m)), kept: view.remembered.includes(m), via: view.ssh?.includes(m) ? "ssh" as const : undefined };
  })];
}

const nameOf = (path: string) => path.split("/").pop() || path;

/** The switcher's hint beside the name: the folder here, what waits there, or the state in words. */
export function switcherHint(row: MachineRow, shows: Shows): string {
  if (shows === "all" && row.reach === "on") return "All machines";
  return row.line;
}

/** Every word typed must be in the machine's name, in any case. */
export function filterRows(rows: MachineRow[], query: string): MachineRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((row) => words.every((w) => row.name.toLowerCase().includes(w))) : rows;
}

/** With nine entries or more in the menu, This Mac among them, it opens with a search field, as Plait's does. */
export const SEARCH_FROM = 9;

export interface Waited {
  machine: string;
  entry: WaitingEntry;
  /** Its machine stopped answering: this is the last list it gave, and nothing on it can be taken now. */
  away?: boolean;
}

/** What waits on every machine, newest first, for Sidebar shows → All machines: those that answer, and the last list of
 *  those that stopped. */
export function allWaiting(waiting: Record<string, WaitingEntry[]>, machines: string[], away: Record<string, WaitingEntry[]> = {}): Waited[] {
  return machines.flatMap((machine) => [
    ...(own(waiting, machine) ?? []).map((entry) => ({ machine, entry })),
    ...(own(away, machine) ?? []).map((entry) => ({ machine, entry, away: true })),
  ]).sort((a, b) => b.entry.at - a.entry.at);
}
