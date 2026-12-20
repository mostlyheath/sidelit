import { useEffect, useState } from "react";
import { api } from "./api";
import type { Document } from "./documents";
import Icon from "./Icon";
import type { Place } from "./reading";
import { formatForPath } from "./formats";
import { loadPreferences } from "./scorro/preferences";
import { machinesOf, type Waited } from "./machine-list";
import type { RemoteView } from "./remote";
import { isRemote, machineOf, own, whereOn } from "./remote-id";

export interface Row {
  path: string;
  at: number;
  waiting?: Waited;
  away?: boolean;
  state: "Unread" | "Changed" | "Read";
}

export function readingRows(places: Place[], docs: Document[], changed: Set<string>, remote: RemoteView, waiting: Waited[]): Row[] {
  const open = new Map(docs.map(d => [d.path, d]));
  const machines = new Set(machinesOf(remote));
  // The host lists newest first, including repeat handoffs of the same path.
  const queued = new Map<string, Waited>();
  for (const item of waiting) if (!queued.has(item.entry.path)) queued.set(item.entry.path, item);
  const rows: Row[] = [];
  for (const { path, handed, seen } of places) {
    const machine = machineOf(path);
    if (machine && !machines.has(machine)) continue;
    const wait = queued.get(path);
    if (wait && (!seen || wait.entry.at * 1000 > seen.at)) continue;
    queued.delete(path);
    const away = !!machine && !open.has(path) && own(remote.states, machine)?.state !== "connected";
    if (handed !== undefined) {
      rows.push({ path, away, at: handed, state: "Unread" });
    } else if (seen) {
      const doc = open.get(path);
      const disk = doc?.pending ? doc.pending.snapshot : doc?.disk;
      const different = doc ? disk && disk.hash !== seen.hash : changed.has(path);
      rows.push({ path, away, at: seen.at, state: different ? "Changed" : "Read" });
    }
  }
  for (const item of queued.values()) {
    if (machines.has(item.machine)) rows.push({ path: item.entry.path, at: item.entry.at * 1000, state: "Unread", waiting: item, away: item.away });
  }
  return rows.sort((a, b) => b.at - a.at);
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export default function ReadingList({ remote, waiting, places, docs, refresh, workspace, active, onOpen, onForget, onClear, beforeCheck }: {
  remote: RemoteView;
  waiting: Waited[];
  places: Place[];
  docs: Document[];
  refresh: number;
  workspace: string;
  active: string;
  onOpen: (row: Row, resume?: boolean) => void;
  onForget: (row: Row) => void;
  onClear: () => void;
  /** Writes what was just read, so the check of closed files is against it. */
  beforeCheck?: () => Promise<unknown> | unknown;
}) {
  const [changed, setChanged] = useState(new Set<string>());
  // Watcher events cover the open folder and expanded directories. Check again on return for
  // granted files outside them. Nothing is scanned while the list is closed.
  const opened = new Set(docs.map(d => d.path));
  const closed = places.filter(p => p.seen && p.handed === undefined && !isRemote(p.path) && !opened.has(p.path))
    .map(p => p.path).join("\0");
  useEffect(() => {
    if (!closed) return;
    let live = true, token = 0;
    const check = () => {
      const current = ++token;
      // Rust judges against the saved file, so what was just read is written first.
      void Promise.resolve(beforeCheck?.()).catch(() => {}).then(() => api.readingChanges()).then(paths => {
        if (live && current === token) setChanged(new Set(paths));
      }).catch(() => { if (live && current === token) setChanged(new Set()); });
    };
    const timer = setTimeout(check, 500);
    window.addEventListener("focus", check);
    return () => { live = false; clearTimeout(timer); window.removeEventListener("focus", check); };
  }, [closed, refresh, workspace]);

  const rows = readingRows(places, docs, changed, remote, waiting);
  if (!rows.length) return <div className="tree-empty">Documents you read or receive will appear here.</div>;
  const resume = new Set(places.filter(p => p.scorro && !isRemote(p.path) &&
    formatForPath(p.path) === "markdown").map(p => p.path));
  if (resume.size && !loadPreferences().prefs.resume) resume.clear();
  return <section className="reading-list" aria-label="New since you read it">
    <h3>New since you read it</h3>
    <ul className="tree-list">{rows.map(row => {
      const { path, state, at } = row;
      const name = path.split("/").pop();
      const selected = path === active;
      const machine = machineOf(path);
      const detail = [state === "Read" ? "Read on " + date.format(at) : state, machine, row.away && "Not reachable"].filter(Boolean).join(" · ");
      return <li key={path}>
        <button className={"tree-row machine-two-row" + (selected ? " selected" : "")} title={machine ? whereOn(path) : path} aria-disabled={row.away || undefined}
          aria-current={selected ? "page" : undefined} onClick={() => onOpen(row)}
          onKeyDown={event => {
            if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onForget(row); }
          }}>
          <span className="tree-two"><span className="tree-name">{name}</span><span className="tree-detail">{detail}</span></span>
        </button>
        {resume.has(path) && !row.waiting && <button className="reading-resume" tabIndex={-1}
          aria-label={"Resume " + name + " in Scorro Reader"} title="Resume in Scorro Reader"
          onClick={() => onOpen(row, true)}>Resume</button>}
        <button className="reading-forget" tabIndex={-1} aria-label={"Forget " + name} title="Forget this document"
          onClick={() => onForget(row)}><Icon type="close" /></button>
      </li>;
    })}</ul>
    <button className="reading-clear" onClick={onClear}>Clear List…</button>
  </section>;
}
