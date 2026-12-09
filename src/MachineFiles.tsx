// The sidebar's Files for the machine the switcher chose (SID-102): what waits from it (documents an agent handed
// over, and reviews an agent waits on), the documents open from it, and the folder there the person let Sidelit list,
// if they did. With Sidebar shows → All machines, what waits on every machine comes first, newest first, each row
// with its machine's glyph. Nothing here opens by itself, and nothing is granted: a document waiting opens only when
// the person chooses it, as in Open on Another Machine, whose rows these are.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Entry, type WaitingEntry } from "./api";
import Icon from "./Icon";
import { ErrorText } from "./MessageView";
import { allWaiting, machineRow, THIS_MAC, type Shows, type Swatch } from "./machine-list";
import { MachineGlyph } from "./MachineSwitcher";
import { EntryRows, nameOf, waitingDetail } from "./RemoteDialog";
import { machineOf, own, remotePath, whenWords } from "./remote-id";
import { notGranted, type RemoteView } from "./remote";
import type { WaitingReview } from "./verdicts";

const fileName = (path: string) => (machineOf(path) ? nameOf(path) : path.split("/").pop() ?? path);

function Section({ label, detail, children, className = "", list = true }: { label: string; detail?: string; children: ReactNode; className?: string; list?: boolean }) {
  return <section className={`machine-section ${className}`} aria-label={label}>
    <h3 className="machine-section-label" title={detail}>{label}{detail && <span>{detail}</span>}</h3>
    {list ? <ul className="tree-list">{children}</ul> : children}
  </section>;
}

/** A row's name, and under it where and when, so neither crowds the other in a narrow sidebar. */
const Two = ({ name, detail }: { name: string; detail: string }) => <span className="tree-two">
  <span className="tree-name">{name}</span>
  <span className="tree-detail">{detail}</span>
</span>;

export default function MachineFiles({ machine, shows, remote, reviews, docs, active, tints, onTake, onActivate, onOpen, onUngranted, report }: {
  /** The machine the sidebar shows; none for This Mac. */
  machine?: string;
  shows: Shows;
  remote: RemoteView;
  /** Reviews an agent is still waiting on. Their documents are open already. */
  reviews: WaitingReview[];
  docs: { path: string }[];
  active: string;
  tints: Record<string, Swatch>;
  /** Takes a document waiting off its machine's list; Rust queues it, and the queue opens it. */
  onTake: (machine: string, entry: WaitingEntry) => Promise<void>;
  onActivate: (path: string) => void;
  onOpen: (id: string) => Promise<void>;
  onUngranted: (machine: string) => void;
  report: (e: unknown, doing?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const now = Date.now() / 1000;
  const take = (on: string, entry: WaitingEntry) => {
    if (busy) return;
    setBusy(true);
    void onTake(on, entry).catch((e) => report(e, `open that from ${on}`)).finally(() => setBusy(false));
  };
  // A machine away keeps its last list, greyed and not to be chosen, its state in words beside the machine's name.
  const stateOf = (on: string) => machineRow(on, own(remote.states, on), 0, 0).line;
  const waitingRow = (on: string, entry: WaitingEntry, glyph: boolean, away = false) => <li key={`${on}\n${entry.id}`} className={away ? "unreachable" : undefined}>
    <button className="tree-row machine-two-row" disabled={busy || away}
      title={`${remotePath(entry.path)} on ${on}${away ? `. ${stateOf(on)}: it can be opened when ${on} answers again.` : ""}`} onClick={() => take(on, entry)}>
      {glyph ? <MachineGlyph tint={own(tints, on)} /> : <Icon type="file" />}
      <Two name={nameOf(entry.path)} detail={[
        glyph ? on : "", away ? stateOf(on) : "",
        glyph ? `${whenWords(entry.at, now)}${entry.walk ? " · Walkthrough" : ""}` : waitingDetail(entry, now),
      ].filter(Boolean).join(" · ")} />
    </button>
  </li>;
  const reviewRow = (review: WaitingReview, glyph: boolean) => <li key={review.id}>
    <button className={`tree-row machine-two-row ${active === review.path ? "selected" : ""}`} aria-current={active === review.path ? "page" : undefined}
      title={machineOf(review.path) ? `${remotePath(review.path)} on ${review.machine}` : review.path} onClick={() => onActivate(review.path)}>
      {glyph ? <MachineGlyph tint={review.machine ? own(tints, review.machine) : undefined} /> : <Icon type="file" />}
      <Two name={fileName(review.path)} detail={glyph ? `${review.machine ?? THIS_MAC} · review` : "Review"} />
    </button>
  </li>;

  // Every machine's, newest first. Reviews have no time of their own: an agent is waiting on each now, so they lead.
  const everyList = allWaiting(remote.waiting, [...new Set([...Object.keys(remote.waiting), ...Object.keys(remote.away)])], remote.away);
  const everywhere = shows === "all" ? <>
    {(reviews.length > 0 || everyList.length > 0) && <Section label="Waiting on every machine" className="machine-waiting">
      {reviews.map((r) => reviewRow(r, true))}
      {everyList.map(({ machine: on, entry, away }) => waitingRow(on, entry, true, away))}
    </Section>}
  </> : null;

  // This Mac's own folder is drawn by the sidebar, under this, so its tree is never mounted again.
  if (!machine) return everywhere;

  const status = own(remote.states, machine);
  const connected = status?.state === "connected";
  const row = machineRow(machine, status, 0, 0);
  const waiting = connected ? own(remote.waiting, machine) ?? [] : [];
  const kept = connected ? [] : own(remote.away, machine) ?? [];
  const theirReviews = reviews.filter((r) => r.machine === machine);
  const open = docs.filter((d) => machineOf(d.path) === machine);
  const folder = own(remote.folders, machine);
  return <>
    {everywhere}
    {!connected && <p className="tree-empty machine-state" role="status">{row.line}{row.failure ? `: ${row.failure.text}` : ""}</p>}
    {shows === "this" && (waiting.length > 0 || kept.length > 0 || theirReviews.length > 0) && <Section label="Waiting" className="machine-waiting">
      {theirReviews.map((r) => reviewRow(r, false))}
      {waiting.map((entry) => waitingRow(machine, entry, false))}
      {kept.map((entry) => waitingRow(machine, entry, false, true))}
    </Section>}
    {open.length > 0 && <Section label="Open" className={connected ? "" : "unreachable"}>
      {open.map((d) => <li key={d.path}>
        <button className={`tree-row ${active === d.path ? "selected" : ""}`} aria-current={active === d.path ? "page" : undefined}
          title={`${remotePath(d.path)} on ${machine}${connected ? "" : `. ${row.line}: this is what Sidelit last read.`}`} onClick={() => onActivate(d.path)}>
          <Icon type="file" />
          <span className="tree-name">{nameOf(d.path)}</span>
        </button>
      </li>)}
    </Section>}
    {folder && connected && <RemoteFolder key={folder} machine={machine} root={folder} onOpen={onOpen} onUngranted={onUngranted} />}
    {connected && !waiting.length && !theirReviews.length && !open.length && !folder && <p className="tree-empty">Nothing from {machine} is waiting or open.</p>}
  </>;
}

/** The folder there the person let Sidelit list, one level at a time from it, never above it. */
function RemoteFolder({ machine, root, onOpen, onUngranted }: { machine: string; root: string; onOpen: (id: string) => Promise<void>; onUngranted: (machine: string) => void }) {
  const [folder, setFolder] = useState(root);
  const [listing, setListing] = useState<{ folder: string; entries: Entry[]; truncated: boolean }>();
  const [error, setError] = useState<unknown>("");
  const [opening, setOpening] = useState(false);
  const ungranted = useRef(onUngranted);
  ungranted.current = onUngranted;
  useEffect(() => {
    let valid = true;
    setError("");
    // Rust lists only what it granted; a refusal means the host was replaced, and the folder is forgotten, not asked about.
    void api.remoteList(folder).then((listed) => { if (valid) setListing({ folder: listed.path, entries: listed.entries, truncated: listed.truncated }); },
      (e) => { if (!valid) return; if (notGranted(e)) ungranted.current(machine); else setError(e); });
    return () => { valid = false; };
  }, [machine, folder]);
  const up = listing && listing.folder !== root ? () => setFolder(listing.folder.slice(0, listing.folder.lastIndexOf("/"))) : undefined;
  const open = (id: string) => {
    if (opening) return;
    setOpening(true); setError("");
    void onOpen(id).catch(setError).finally(() => setOpening(false));
  };
  return <Section label="Folder" detail={remotePath(listing?.folder ?? folder)} className="machine-folder">
    {listing && <EntryRows entries={listing.entries} up={up} disabled={opening} rowClass="tree-row remote-tree-row"
      onEntry={(entry) => (entry.directory ? setFolder(entry.path) : open(entry.path))} />}
    {listing && !listing.entries.length && <li className="tree-empty">No Markdown or folders here.</li>}
    {listing?.truncated && <li className="tree-empty">Showing the first {listing.entries.length}. Open on Another Machine takes a path for the rest.</li>}
    {!!error && <li className="tree-error" role="status"><ErrorText error={error} doing={`read that on ${machine}`} /></li>}
  </Section>;
}
