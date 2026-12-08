// What the window knows about other machines: each one's state as Rust last reported it, the machines the person
// connected to (remembered by label so the app reconnects at start), and the documents a replaced host no longer
// serves. It holds no document text and no grants: Rust keeps those. Nothing here calls Rust.
import type { RemoteStatus } from "./api";
import { MAX_REMEMBERED, REMEMBERED_KEY, labelOk, readRemembered } from "./remote-id";

export interface RemoteView {
  states: Record<string, RemoteStatus>;
  remembered: string[];
  /** Documents whose host was replaced under the same label. Rust dropped them; the page is what was last read. */
  lost: string[];
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export class Machines {
  private view: RemoteView;
  private listeners = new Set<() => void>();
  constructor(private storage: Storage) {
    this.view = { states: {}, remembered: readRemembered(storage.getItem(REMEMBERED_KEY)), lost: [] };
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.view;
  private set(change: Partial<RemoteView>) {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((fn) => fn());
  }
  /** Returns the state the machine was in before. */
  status(status: RemoteStatus): RemoteStatus | undefined {
    const before = this.view.states[status.machine];
    this.set({ states: { ...this.view.states, [status.machine]: status } });
    return before;
  }
  remember(machine: string) {
    if (this.view.remembered.includes(machine) || !labelOk(machine)) return;
    // The newest is kept; past the limit the one connected to longest ago is forgotten.
    const remembered = [...this.view.remembered, machine].slice(-MAX_REMEMBERED);
    this.storage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
    this.set({ remembered });
  }
  forget(machine: string) {
    const remembered = this.view.remembered.filter((m) => m !== machine);
    this.storage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
    this.set({ remembered });
  }
  lose(id: string) {
    if (!this.view.lost.includes(id)) this.set({ lost: [...this.view.lost, id] });
  }
  found(id: string) {
    if (this.view.lost.includes(id)) this.set({ lost: this.view.lost.filter((l) => l !== id) });
  }
}

/** Errors Rust gives for a document or folder it no longer lets the window read: the host was replaced, or never asked. */
export const notGranted = (error: unknown) => /not open|not been allowed/i.test(String(error instanceof Error ? error.message : error));
/** Errors Rust gives while a machine is away: its state says why, and the document is read again when it returns. */
export const offline = (error: unknown) => /not connected|does not list/i.test(String(error instanceof Error ? error.message : error));
