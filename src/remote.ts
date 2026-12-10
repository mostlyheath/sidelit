// What the window knows about other machines: each one's state as Rust last reported it, the machines the person
// connected to (remembered by label so the app reconnects at start), each one's tint and what the sidebar shows (kept
// on the device beside them), the folder there the person last let Sidelit list (in this run only), and the documents a
// replaced host no longer serves. It holds no document text and no grants: Rust keeps those. Nothing here calls Rust.
import type { RemoteStatus, WaitingEntry } from "./api";
import { LOOKS_KEY, readLooks, writeLooks, type Looks, type Shows, type Swatch } from "./machine-list";
import { MAX_REMEMBERED, REMEMBERED_KEY, byLabel, labelOk, own, readRemembered, waitingKey, waitingNotice, type WaitingNotice } from "./remote-id";

export interface RemoteView {
  states: Record<string, RemoteStatus>;
  remembered: string[];
  /** The machines Rust last said are reached over SSH (the person added them there), for the switcher's marks. */
  ssh: string[];
  /** Documents whose host was replaced under the same label. Rust dropped them; the page is what was last read. */
  lost: string[];
  /** Code and text files whose machine came back as a host too old to serve them. Rust asks that host nothing about
   *  them; the page is what was last read, until a host that serves them answers. */
  older: string[];
  /** Each connected machine's documents waiting, newest first, as its host last listed them. */
  waiting: Record<string, WaitingEntry[]>;
  /** The last list of a machine that stopped answering, in this run only: drawn greyed, never taken, and replaced by
   *  the list its host gives when it answers again. Not counted by the notice. */
  away: Record<string, WaitingEntry[]>;
  /** What the notice says, while documents wait that it has not announced. */
  notice?: WaitingNotice;
  /** Each machine's tint and what the sidebar shows. */
  looks: Looks;
  /** The folder on each machine the person last let Sidelit list. Rust holds the grant; this is only where to look. */
  folders: Record<string, string>;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

/** Every record keyed by a machine's label, with no prototype. */
const bare = (view: RemoteView): RemoteView => ({
  ...view, states: byLabel(view.states), waiting: byLabel(view.waiting), away: byLabel(view.away), folders: byLabel(view.folders), looks: { ...view.looks, tints: byLabel(view.looks.tints) },
});

/** The remembered key as one this Sidelit reads: absent, or an array. */
const listOfLabels = (raw: string | null) => {
  if (raw === null) return true;
  try { return Array.isArray(JSON.parse(raw)); } catch { return false; }
};

export class Machines {
  private view: RemoteView;
  private listeners = new Set<() => void>();
  /** Entries the notice has announced, in this run only. */
  private announced = new Set<string>();
  constructor(private storage: Storage) {
    const raw = storage.getItem(REMEMBERED_KEY);
    const remembered = readRemembered(raw);
    const looks = readLooks(storage.getItem(LOOKS_KEY));
    // A tint is kept only for a remembered machine, and an older Sidelit forgets without knowing of tints: drop the
    // rest here, so no later write puts them back. A newer key stays whole; so does every tint when the remembered
    // list is not one this Sidelit can read, since it cannot tell then who is remembered.
    if (!looks.newer && listOfLabels(raw)) for (const machine of Object.keys(looks.tints)) if (!remembered.includes(machine)) delete looks.tints[machine];
    this.view = bare({ states: {}, remembered, ssh: [], lost: [], older: [], waiting: {}, away: {}, looks, folders: {} });
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.view;
  private set(change: Partial<RemoteView>) {
    const view = bare({ ...this.view, ...change });
    this.view = { ...view, notice: waitingNotice(view.waiting, view.remembered, this.announced) };
    this.listeners.forEach((fn) => fn());
  }
  /** A machine's list as Rust last gave it, which replaces any list kept from when it was away. */
  waitingList(machine: string, entries: WaitingEntry[]) {
    const waiting = byLabel(this.view.waiting);
    if (entries.length) waiting[machine] = entries; else delete waiting[machine];
    const away = byLabel(this.view.away);
    delete away[machine];
    this.keep({ waiting, away });
  }
  /** The machine stopped answering: its list cannot be taken from, so it is kept aside, to be drawn greyed. */
  wentAway(machine: string) {
    const list = own(this.view.waiting, machine);
    // A machine the person forgot, and that is not connected, has nothing to come back to.
    const used = this.view.remembered.includes(machine) || own(this.view.states, machine)?.state === "connected";
    if (!list || !used) return;
    const waiting = byLabel(this.view.waiting);
    delete waiting[machine];
    this.keep({ waiting, away: { ...this.view.away, [machine]: list } });
  }
  private keep(lists: Pick<RemoteView, "waiting" | "away">) {
    // Keys of entries gone from every list are forgotten, so the set is never larger than the lists. One kept while its
    // machine is away stays announced, so a short drop does not bring the notice back for what was seen.
    const present = new Set([lists.waiting, lists.away].flatMap((all) => Object.entries(all)).flatMap(([m, list]) => list.map((e) => waitingKey(m, e.id))));
    for (const key of this.announced) if (!present.has(key)) this.announced.delete(key);
    this.set(lists);
  }
  /** The person saw the notice or a machine's list: it comes back only for entries that arrive after this. Only the
   *  machine named, when one is: what waits on another is still news. */
  announce(only?: string) {
    const before = this.announced.size;
    for (const [machine, list] of Object.entries(this.view.waiting)) {
      if (only === undefined || machine === only) for (const e of list) this.announced.add(waitingKey(machine, e.id));
    }
    if (this.announced.size !== before) this.set({});
  }
  /** Which machines Rust reaches over SSH, as it listed them last. */
  routes(ssh: string[]) {
    if (ssh.length !== this.view.ssh.length || ssh.some((m, i) => m !== this.view.ssh[i])) this.set({ ssh });
  }
  /** Returns the state the machine was in before. */
  status(status: RemoteStatus): RemoteStatus | undefined {
    const before = own(this.view.states, status.machine);
    this.set({ states: { ...this.view.states, [status.machine]: status } });
    return before;
  }
  remember(machine: string) {
    if (this.view.remembered.includes(machine) || !labelOk(machine)) return;
    // The newest is kept; past the limit the one connected to longest ago is forgotten.
    const remembered = [...this.view.remembered, machine].slice(-MAX_REMEMBERED);
    this.storage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
    this.set({ remembered });
    for (const gone of Object.keys(this.view.looks.tints)) if (!remembered.includes(gone)) this.setTint(gone, undefined);
  }
  forget(machine: string) {
    const remembered = this.view.remembered.filter((m) => m !== machine);
    this.storage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
    const folders = byLabel(this.view.folders);
    delete folders[machine];
    const away = byLabel(this.view.away);
    delete away[machine];
    // Its list too: the disconnect that follows reports it away, and nothing of it may be kept aside then.
    const waiting = byLabel(this.view.waiting);
    delete waiting[machine];
    this.keep({ waiting, away });
    this.set({ remembered, folders });
    if (own(this.view.looks.tints, machine)) this.setTint(machine, undefined);
  }
  private setLooks(looks: Looks) {
    // What a newer Sidelit wrote is left as it is: the choice holds in this run only.
    if (!looks.newer) this.storage.setItem(LOOKS_KEY, writeLooks(looks));
    this.set({ looks });
  }
  /** A tint only for a machine the person uses, so the key never holds more than the remembered list. */
  setTint(machine: string, tint: Swatch | undefined) {
    const tints = byLabel(this.view.looks.tints);
    delete tints[machine];
    if (tint && this.view.remembered.includes(machine)) tints[machine] = tint;
    if (own(tints, machine) === own(this.view.looks.tints, machine)) return;
    this.setLooks({ ...this.view.looks, tints });
  }
  setShows(shows: Shows) {
    if (shows !== this.view.looks.shows) this.setLooks({ ...this.view.looks, shows });
  }
  /** The person let Sidelit list this folder there, in Rust's own confirmation. */
  granted(machine: string, folder: string) {
    if (own(this.view.folders, machine) !== folder) this.set({ folders: { ...this.view.folders, [machine]: folder } });
  }
  /** Rust no longer lets the window list it: the host was replaced. */
  ungranted(machine: string) {
    if (own(this.view.folders, machine)) { const folders = byLabel(this.view.folders); delete folders[machine]; this.set({ folders }); }
  }
  lose(id: string) {
    if (!this.view.lost.includes(id)) this.set({ lost: [...this.view.lost, id] });
  }
  found(id: string) {
    if (this.view.lost.includes(id)) this.set({ lost: this.view.lost.filter((l) => l !== id) });
    this.served(id);
  }
  /** The host there is too old to serve this file. */
  unserved(id: string) {
    if (!this.view.older.includes(id)) this.set({ older: [...this.view.older, id] });
  }
  /** It was read again. */
  served(id: string) {
    if (this.view.older.includes(id)) this.set({ older: this.view.older.filter((o) => o !== id) });
  }
}

/** Errors Rust gives for a document or folder it no longer lets the window read: the host was replaced, or never asked. */
export const notGranted = (error: unknown) => /not open|not been allowed/i.test(String(error instanceof Error ? error.message : error));
/** Errors Rust gives while a machine is away: its state says why, and the document is read again when it returns. */
export const offline = (error: unknown) => /not connected|does not list/i.test(String(error instanceof Error ? error.message : error));
