// Open on Another Machine: the machines Rex knows, each one's state in words with what to do next, and, once
// connected, a list of the folders and Markdown documents the Sidelit host there serves, worked by keyboard, and a
// field for a path. Rust asks the one question (the native confirmation naming the machine and the path); this
// dialog never asks a second. Above the folders, the documents an agent there handed over while Sidelit was away,
// each opened only when the person chooses it.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { api, type Entry, type RemoteMachines, type RemoteStatus, type WaitingEntry } from "./api";
import Dialog from "./Dialog";
import { Waiting } from "./marks";
import { ErrorText } from "./MessageView";
import { INSTALL_COMMAND, cleanPath, isMarkdownName, remoteId, remotePath, stateWords, whenWords } from "./remote-id";
import { notGranted, type RemoteView } from "./remote";

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)) || "Sidelit could not connect.";

interface Listing { folder: string; entries: Entry[]; truncated: boolean }

/** Arrow keys move between the rows of a list; Enter and Space press a row, as any button. */
function rowKeys(event: KeyboardEvent<HTMLElement>, up?: () => void) {
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("button.remote-row")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const to = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : undefined;
  if (to !== undefined && rows.length) { event.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, to))].focus(); return; }
  if ((event.key === "ArrowLeft" || event.key === "Backspace") && up) { event.preventDefault(); up(); }
}

export default function RemoteDialog({ remote, at, onStatus, onRemember, onForget, onOpen, onSeen, onGranted, confirm, close }: {
  remote: RemoteView;
  /** Open at this machine, as Show in the notice of documents waiting does. */
  at?: string;
  /** A state Rust answered with, applied as an event would be. */
  onStatus: (status: RemoteStatus) => void;
  onRemember: (machine: string) => void;
  onForget: (machine: string) => void;
  /** Opens a document; asks Rust's confirmation first when it has not been granted. Rejects with a message. */
  onOpen: (id: string) => Promise<void>;
  /** The person saw a machine's documents waiting: the notice no longer needs to say so. */
  onSeen: () => void;
  /** Rust's confirmation let Sidelit list this folder there: the sidebar lists it too. */
  onGranted: (machine: string, folder: string) => void;
  /** Asks in the app's own prompt; true to go ahead. */
  confirm: (title: string, detail: string) => Promise<boolean>;
  close: () => void;
}) {
  const id = useId();
  const [listed, setListed] = useState<RemoteMachines | { error: unknown } | undefined>();
  const [chosen, setChosen] = useState<string | undefined>(at);
  const [attempt, setAttempt] = useState(0);
  const load = () => {
    setListed(undefined);
    void api.remoteMachines().then(setListed).catch((error) => setListed({ error }));
  };
  useEffect(load, []);

  const connect = (machine: string) => {
    onRemember(machine);
    setAttempt((n) => n + 1);
    if (remote.states[machine]?.state === "connected") return;
    onStatus({ machine, state: "connecting" });
    void api.remoteConnect(machine).then(onStatus).catch((error) => onStatus({ machine, state: "notConnected", reason: reasonOf(error) }));
  };
  const choose = (machine: string) => { setChosen(machine); connect(machine); };

  return <Dialog title={chosen ? `Open on ${chosen}` : "Open on Another Machine"} onClose={close} className={"tool-dialog remote-dialog" + (chosen && remote.states[chosen]?.state === "connected" && remote.waiting[chosen]?.length ? " has-waiting" : "")}>
    {chosen
      ? <MachineView key={chosen} machine={chosen} status={remote.states[chosen]} waiting={remote.waiting[chosen] ?? []} attempt={attempt}
        onRetry={() => connect(chosen)} onOpen={onOpen} onSeen={onSeen} onGranted={onGranted} confirm={confirm} close={close} />
      : <MachineList listed={listed} remote={remote} onChoose={choose} onForget={onForget} onReload={load} />}
    <div className="dialog-actions">
      {chosen && <button onClick={() => { setChosen(undefined); load(); }}>Other Machines</button>}
      <button id={`${id}-close`} onClick={close}>Close</button>
    </div>
  </Dialog>;
}

function MachineList({ listed, remote, onChoose, onForget, onReload }: {
  listed: RemoteMachines | { error: unknown } | undefined;
  remote: RemoteView;
  onChoose: (machine: string) => void;
  onForget: (machine: string) => void;
  onReload: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const loaded = !!listed && "machines" in listed && listed.rex;
  useEffect(() => { if (loaded) list.current?.querySelector<HTMLElement>("button.remote-row")?.focus(); }, [loaded]);
  if (!listed) return <p className="search-status"><Waiting word="Asking Rex for its machines…" /></p>;
  if ("error" in listed) return <>
    <div className="dialog-error" role="alert"><ErrorText error={listed.error} doing="ask Rex for its machines" /></div>
    <button className="standard" onClick={onReload}>Try Again</button>
  </>;
  if (!listed.rex) return <>
    <p role="status">Sidelit could not find Rex on this Mac.</p>
    <p className="remote-next">Sidelit reaches other machines through Rex. If Rex is installed, run <code>sidelit --version</code> in a Rex terminal, then try again: Sidelit remembers where Rex keeps its <code>rex</code> command.</p>
    <button className="standard" onClick={onReload}>Try Again</button>
  </>;
  const labels = listed.machines.map((m) => m.machine);
  // A remembered machine Rex no longer lists stays here, so it can be forgotten.
  const rows = [...labels, ...remote.remembered.filter((m) => !labels.includes(m))];
  if (!rows.length) return <>
    <p role="status">Rex lists no machines.</p>
    <p className="remote-next">Add the machine to Rex on this Mac, then try again.</p>
    <button className="standard" onClick={onReload}>Try Again</button>
  </>;
  return <>
    <p className="search-status">Choose a machine with the Sidelit host installed. Sidelit reads Markdown there and cannot change it.</p>
    <ul className="quick-results link-problems remote-list" ref={list} aria-label="Machines" onKeyDown={(event) => rowKeys(event)}>
      {rows.map((machine) => {
        const status = remote.states[machine] ?? listed.machines.find((m) => m.machine === machine);
        const unlisted = !labels.includes(machine);
        const waiting = status?.state === "connected" ? remote.waiting[machine]?.length ?? 0 : 0;
        const words = unlisted ? "Rex does not list it" : stateWords(status, machine).short + (waiting ? ` · ${waiting} waiting` : "");
        return <li key={machine} className="remote-item">
          <button className="remote-row" disabled={unlisted} title={unlisted ? "Rex does not list this machine now" : undefined} onClick={() => onChoose(machine)}>
            <strong>{machine}</strong><span>{words}</span>
          </button>
          {remote.remembered.includes(machine) && <button className="remote-forget" title={`Disconnect from ${machine} and stop reconnecting to it when Sidelit starts`} aria-label={`Forget ${machine}`} onClick={() => onForget(machine)}>Forget</button>}
        </li>;
      })}
    </ul>
  </>;
}

function MachineView({ machine, status, waiting, attempt, onRetry, onOpen, onSeen, onGranted, confirm, close }: {
  machine: string;
  status: RemoteStatus | undefined;
  waiting: WaitingEntry[];
  attempt: number;
  onRetry: () => void;
  onOpen: (id: string) => Promise<void>;
  onSeen: () => void;
  onGranted: (machine: string, folder: string) => void;
  confirm: (title: string, detail: string) => Promise<boolean>;
  close: () => void;
}) {
  const words = stateWords(status, machine);
  if (status?.state === "connected") return <>
    {waiting.length > 0 && <HandedOver machine={machine} entries={waiting} onSeen={onSeen} confirm={confirm} close={close} />}
    <Browse machine={machine} attempt={attempt} onOpen={onOpen} onGranted={onGranted} close={close} focus={!waiting.length} />
  </>;
  if (!status || status.state === "connecting") return <p className="search-status"><Waiting word={`Connecting to ${machine}…`} /></p>;
  return <>
    <p role="status">{words.text}</p>
    {words.next && <p className="remote-next">{words.next}</p>}
    {words.install
      ? <InstallLine onRetry={onRetry} />
      : status.state !== "tooNew" && <button className="standard" onClick={onRetry}>Try Again</button>}
  </>;
}

/** The install line, then Copy beside Try Again on one row: the secondary action first and the primary last, as in every dialog. */
function InstallLine({ onRetry }: { onRetry: () => void }) {
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  return <div className="remote-install">
    <code>{INSTALL_COMMAND}</code>
    {copied && <span className="remote-copied" role="status">{copied === "copied" ? "Copied." : "Sidelit could not copy it. Select the line and copy it."}</span>}
    <button className="standard" onClick={() => void api.copyText(INSTALL_COMMAND).then(() => setCopied("copied"), () => setCopied("failed"))}>Copy</button>
    <button className="primary" onClick={onRetry}>Try Again</button>
  </div>;
}

export const nameOf = (id: string) => remotePath(id).split("/").pop() ?? "";
const folderOf = (id: string) => { const path = remotePath(id); return path.slice(0, path.lastIndexOf("/")) || "/"; };
/** Where and when a document waiting was handed over, as its row says it in the dialog and the sidebar. */
export const waitingDetail = (entry: WaitingEntry, now: number) => `${folderOf(entry.path)} · ${whenWords(entry.at, now)}${entry.walk ? " · Walkthrough" : ""}`;

/** A folder's rows, the folder above first: the dialog's list and the sidebar's draw the same. */
export function EntryRows({ entries, up, onEntry, disabled, rowClass = "remote-row" }: {
  entries: Entry[];
  up?: () => void;
  onEntry: (entry: Entry) => void;
  disabled?: boolean;
  rowClass?: string;
}) {
  return <>
    {up && <li><button className={rowClass} onClick={up}><strong>..</strong><span>The folder above</span></button></li>}
    {entries.map((entry) => <li key={entry.path}>
      <button className={rowClass} disabled={disabled} onClick={() => onEntry(entry)}>
        <strong>{entry.name}{entry.directory ? "/" : ""}</strong><span>{entry.directory ? "Folder" : "Markdown"}</span>
      </button>
    </li>)}
  </>;
}

/** Documents an agent on the machine handed over while Sidelit was away, newest first. Each opens only when chosen. */
function HandedOver({ machine, entries, onSeen, confirm, close }: {
  machine: string;
  entries: WaitingEntry[];
  onSeen: () => void;
  confirm: (title: string, detail: string) => Promise<boolean>;
  close: () => void;
}) {
  const heading = useId();
  const list = useRef<HTMLUListElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>("");
  // Drawn is seen: the notice comes back only for documents handed over after this.
  const seen = useRef(onSeen);
  seen.current = onSeen;
  useEffect(() => seen.current(), [entries]);
  useEffect(() => { list.current?.querySelector<HTMLElement>("button.remote-row")?.focus(); }, []);
  const now = Date.now() / 1000;
  // Rust takes it off the list for every Mac and queues it as the agent's request; the queue opens it, with its walkthrough.
  const take = async (entry: WaitingEntry) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await api.remoteTake(machine, entry.id); close(); }
    catch (e) { setError(e); setBusy(false); }
  };
  const dismiss = async (ids: string[]) => {
    setError("");
    try { await api.remoteDismiss(machine, ids); }
    catch (e) { setError(e); }
  };
  const dismissAll = async () => {
    // Exactly the ones on screen when the person chose.
    const ids = entries.map((e) => e.id);
    const go = await confirm(`Dismiss all ${ids.length} documents waiting from ${machine}?`,
      `They leave the list on ${machine} for every Sidelit. The documents themselves are not changed.`);
    if (go) await dismiss(ids);
  };
  return <section className="remote-waiting" aria-labelledby={heading}>
    <h3 id={heading} className="field-label">Handed over while Sidelit was away</h3>
    <ul className="quick-results remote-list" ref={list} aria-label={`Documents waiting on ${machine}`} onKeyDown={(event) => rowKeys(event)}>
      {entries.map((entry) => {
        const name = nameOf(entry.path);
        return <li key={entry.id} className="remote-item">
          <button className="remote-row" disabled={busy} title={remotePath(entry.path)} onClick={() => void take(entry)}>
            <strong>{name}</strong><span>{waitingDetail(entry, now)}</span>
          </button>
          <button className="remote-open" disabled={busy} aria-label={`Open ${name}`} onClick={() => void take(entry)}>Open</button>
          <button className="remote-forget" aria-label={`Dismiss ${name}`} title="Take it off the list without opening it" onClick={() => void dismiss([entry.id])}>Dismiss</button>
        </li>;
      })}
    </ul>
    {entries.length > 1 && <button className="standard remote-dismiss-all" onClick={() => void dismissAll()}>Dismiss All…</button>}
    {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing={`open that from ${machine}`} /></div>}
  </section>;
}

function Browse({ machine, attempt, onOpen, onGranted, close, focus }: { machine: string; attempt: number; onOpen: (id: string) => Promise<void>; onGranted: (machine: string, folder: string) => void; close: () => void; focus: boolean }) {
  const field = useId();
  const [root, setRoot] = useState<string>();
  const [listing, setListing] = useState<Listing>();
  const [loading, setLoading] = useState(true);
  const [declined, setDeclined] = useState(false);
  // With documents waiting above, the folders are not asked about until the person wants them.
  const [unasked, setUnasked] = useState(false);
  const [error, setError] = useState<unknown>("");
  const [path, setPath] = useState("");
  const [opening, setOpening] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const reads = useRef(0);
  const focusRef = useRef(focus);
  focusRef.current = focus;

  // Lists a folder. The first time, Rust has granted nothing there: it asks the person, once, in its own dialog.
  const show = async (folder: string, ask: boolean, quiet = false) => {
    const token = ++reads.current;
    setLoading(true); setError(""); setDeclined(false); setUnasked(false);
    try {
      let listed;
      try {
        listed = await api.remoteList(folder);
      } catch (e) {
        if (quiet && notGranted(e)) { if (token === reads.current) setUnasked(true); return; }
        if (!ask || !notGranted(e)) throw e;
        const granted = await api.remoteChoose(folder, true);
        if (token !== reads.current) return;
        if (!granted) { setDeclined(true); return; }
        listed = await api.remoteList(granted);
        onGranted(machine, granted);
      }
      if (token !== reads.current) return;
      setListing({ folder: listed.path, entries: listed.entries, truncated: listed.truncated });
      // Documents waiting above keep the focus: they are why the person came.
      if (focusRef.current) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("button.remote-row")?.focus());
    } catch (e) {
      if (token === reads.current) setError(e);
    } finally {
      if (token === reads.current) setLoading(false);
    }
  };
  useEffect(() => {
    let valid = true;
    void api.remoteRoot(machine).then((found) => { if (!valid) return; setRoot(found); void show(found, focusRef.current, !focusRef.current); })
      .catch((e) => { if (valid) { setError(e); setLoading(false); } });
    return () => { valid = false; reads.current++; };
  }, [machine, attempt]);

  const open = async (id: string) => {
    if (opening) return;
    setOpening(true); setError("");
    try { await onOpen(id); close(); }
    catch (e) { setError(e); }
    finally { setOpening(false); }
  };
  const folder = listing?.folder ?? root;
  const up = listing && root && listing.folder !== root ? () => void show(listing.folder.slice(0, listing.folder.lastIndexOf("/")), false) : undefined;
  const typed = () => {
    const text = path.trim();
    if (!text || !folder) return undefined;
    const absolute = cleanPath(text.startsWith("/") ? text : `${remotePath(folder)}/${text}`);
    return absolute && isMarkdownName(absolute) ? remoteId(machine, absolute) : undefined;
  };
  const pathWhy = !path.trim() ? "Type or paste a path first" : !typed() ? "Give the path of a .md or .markdown file" : opening ? "Opening" : undefined;

  return <>
    {folder && <p className="search-status remote-folder" title={remotePath(folder)}>{remotePath(folder)}</p>}
    {loading
      ? <p className="search-status"><Waiting word={listing ? "Reading the folder…" : `Asking for the folders on ${machine}…`} /></p>
      : unasked
        ? folder && <button className="standard" onClick={() => void show(folder, true)}>List the Folders</button>
      : declined
        ? <>
          <p role="status">Sidelit was not allowed to list this folder on {machine}.</p>
          {folder && <button className="standard" onClick={() => void show(folder, true)}>Ask Again</button>}
        </>
        : listing && <>
          <ul className="quick-results remote-list" ref={list} aria-label={`Folders and documents in ${remotePath(listing.folder)}`} onKeyDown={(event) => rowKeys(event, up)}>
            <EntryRows entries={listing.entries} up={up} disabled={opening} onEntry={(entry) => entry.directory ? void show(entry.path, false) : void open(entry.path)} />
            {!listing.entries.length && <li className="remote-empty">No Markdown or folders here.</li>}
          </ul>
          {listing.truncated && <p className="search-status">Showing the first {listing.entries.length}. Type a path below for the rest.</p>}
        </>}
    {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing={`read that on ${machine}`} /></div>}
    <form className="remote-path" onSubmit={(event) => { event.preventDefault(); const id = typed(); if (id && !opening) void open(id); }}>
      <label className="field-label" htmlFor={field}>Or open a path on {machine}</label>
      <div className="remote-path-row">
        <input id={field} className="field" value={path} maxLength={4096} spellCheck={false} autoCapitalize="off" autoComplete="off"
          placeholder={folder ? `${remotePath(folder)}/notes.md` : "/path/to/notes.md"} onChange={(event) => setPath(event.target.value)} />
        <button type="submit" className="standard" aria-disabled={pathWhy ? true : undefined} title={pathWhy}>Open</button>
      </div>
    </form>
  </>;
}
