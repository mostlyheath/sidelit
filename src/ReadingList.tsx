import { useEffect, useState } from "react";
import type { ReadingTarget } from "./scorro/memory";
import { useQuestionIndex } from "./question-library";
import { api } from "./api";
import type { Document } from "./documents";
import Icon from "./Icon";
import type { Place } from "./reading";
import { formatForPath, pdfPath } from "./formats";
import type { Preferences } from "./scorro/preferences";
import { machinesOf, type Waited } from "./machine-list";
import type { RemoteView } from "./remote";
import { isRemote, machineOf, own, whereOn } from "./remote-id";

export interface Row {
  path: string;
  at: number;
  waiting?: Waited;
  away?: boolean;
  pdf?: Place["pdf"];
  scorro?: Place["scorro"];
  percent?: number;
  state: "Unread" | "Changed" | "Read";
}

export function readingRows(places: Place[], docs: Document[], changed: Set<string>, remote: RemoteView, waiting: Waited[]): Row[] {
  const open = new Map(docs.map(d => [d.path, d]));
  const machines = new Set(machinesOf(remote));
  // The host lists newest first, including repeat handoffs of the same path.
  const queued = new Map<string, Waited>();
  for (const item of waiting) if (!queued.has(item.entry.path)) queued.set(item.entry.path, item);
  const rows: Row[] = [];
  for (const { path, handed, seen, pdf, updated, scorro } of places) {
    const machine = machineOf(path);
    if (machine && !machines.has(machine)) continue;
    const wait = queued.get(path);
    const isPdf = pdfPath(path);
    if (wait && wait.entry.at * 1000 > (isPdf ? updated : seen?.at ?? -1)) continue;
    queued.delete(path);
    const away = !!machine && !open.has(path) && own(remote.states, machine)?.state !== "connected";
    if (handed !== undefined) {
      rows.push({ path, away, at: handed, state: "Unread" });
    } else if (isPdf) {
      rows.push({ path, away, at: updated, state: "Read", pdf });
    } else if (seen) {
      const doc = open.get(path);
      const disk = doc?.pending ? doc.pending.snapshot : doc?.disk;
      const different = doc ? disk && disk.hash !== seen.hash : changed.has(path);
      // A passage may move between revisions. Its fraction only describes the one we saw.
      const percent = !different && scorro?.total && scorro.revision === "disk:" + seen.hash
        ? scorro.end ? 100 : Math.min(99, Math.round(100 * (scorro.block + scorro.offset / 1e6) / scorro.total))
        : undefined;
      rows.push({ path, away, at: seen.at, scorro, percent, state: different ? "Changed" : "Read" });
    }
  }
  for (const item of queued.values()) {
    if (machines.has(item.machine)) rows.push({ path: item.entry.path, at: item.entry.at * 1000, state: "Unread", waiting: item, away: item.away });
  }
  return rows.sort((a, b) => b.at - a.at);
}

export function canContinue(row: Row) {
  return !row.away && row.state === "Read" && (row.pdf ? row.pdf.page < row.pdf.total : row.scorro && !row.scorro.end);
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

// Derive a display title from the filename only. No document opens or stored headings.
function labelFor(path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const machine = machineOf(path);
  const format = pdfPath(path) ? "PDF" : formatForPath(path) === "markdown" ? "Markdown" : "";
  const stem = format ? name.slice(0, name.lastIndexOf(".")) : "";
  const prefix = /^(\d{4}-\d{2}-\d{2})[-_ ]+(?=\p{L})/u.exec(stem);
  const words = stem.slice(prefix?.[0].length).replace(/(\p{L})[-_](?=\p{L})/gu, "$1 ").trim();
  const title = words.replace(/^[a-z](?=[a-z ])/u, first => first.toUpperCase()) || name;
  return { title, name, machine, format, stamp: prefix?.[1], location: machine ? whereOn(path) : path };
}

// When two titles on the same machine coincide, keep their original file identities visible.
export function readingLabels(rows: Row[]) {
  const labels = new Map(rows.map(row => [row.path, labelFor(row.path)]));
  const groups = new Map<string, string[]>();
  for (const [path, label] of labels) {
    const key = JSON.stringify([label.machine, label.title, label.stamp]);
    const group = groups.get(key);
    if (group) group.push(path);
    else groups.set(key, [path]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Show enough of the folder to tell identical names apart, omitting the shared root.
    const common = group[0].split("/").slice(0, -1);
    for (const path of group) {
      const parts = path.split("/").slice(0, -1);
      const different = common.findIndex((part, i) => part !== parts[i]);
      if (different >= 0) common.length = different;
    }
    for (const path of group) {
      const label = labels.get(path)!;
      label.title = path.split("/").slice(common.length).join("/");
      label.stamp = undefined;
    }
  }
  return labels;
}

export function ReadingTitle({ title, name }: { title: string; name: string }) {
  return <><bdi>{title}</bdi>{!title.includes(name) && <span className="visually-hidden"> ({name})</span>}</>;
}

export function readingProgress(row: Row, show: boolean) {
  if (!show) return;
  if (row.pdf) return { label: `Page ${row.pdf.page} of ${row.pdf.total}`, value: row.pdf.page, max: row.pdf.total };
  if (row.percent !== undefined) return { label: `${row.percent}%`, value: row.percent, max: 100 };
}

export default function ReadingList({ onPdf, remote, waiting, preferences, places, docs, refresh, workspace, active, onOpen, onForget, onClear, beforeCheck }: {
  onPdf: () => void;
  remote: RemoteView;
  waiting: Waited[];
  preferences: Preferences;
  places: Place[];
  docs: Document[];
  refresh: number;
  workspace: string;
  active: string;
  onOpen: (row: Row, resume?: boolean, target?: ReadingTarget) => void;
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
  const listed = places.filter(p => p.seen && !p.handed && !isRemote(p.path) && formatForPath(p.path) === "markdown");
  const index = useQuestionIndex(!!listed.length, JSON.stringify([workspace, refresh, listed.map(p => p.path)]), beforeCheck);
  const eligible = new Set(listed.map(p => p.path));
  const questions = index?.documents.flatMap(d => !eligible.has(d.path) ? [] :
    d.questions.filter(q => !q.answered).map(q => ({ ...q, path: d.path }))) ?? [];
  const [all, setAll] = useState(false);
  const pdf = <button className="reading-clear" onClick={onPdf}>Read PDF…</button>;
  if (!rows.length) return <><div className="tree-empty">Documents you read or receive will appear here.</div>{pdf}</>;
  const { resume: restore, progress: showProgress } = preferences;
  const labels = readingLabels(rows);
  const continuing = restore && rows.find(canContinue);
  const group = (label: string, entries: Row[]) => entries.length > 0 && <>
    <h3>{label}</h3>
    <ul className="tree-list">{entries.map(row => {
      const { path, state, at } = row;
      const { name, title, location, machine, stamp, format } = labels.get(path)!;
      const selected = path === active;
      const saved = restore && row.scorro;
      const progress = readingProgress(row, restore && showProgress);
      const summary = state === "Read" ? progress?.label ?? "Read on " + date.format(at) : state;
      const detail = [summary, machine, row.away && "Not reachable", stamp, format === "PDF" && !progress && format].filter(Boolean).join(" · ");
      return <li key={path}>
        <button className={"tree-row machine-two-row" + (selected ? " selected" : "")} title={location} aria-disabled={row.away || undefined}
          aria-current={selected ? "page" : undefined} onClick={() => !row.away && onOpen(row)}
          onKeyDown={event => {
            if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onForget(row); }
          }}>
          <span className="tree-two">
            <span className="tree-name"><ReadingTitle title={title} name={name} /></span>
            <span className="tree-detail">{detail}</span>
            {progress && <progress aria-hidden="true" max={progress.max} value={progress.value} />}
          </span>
        </button>
        {saved && !row.away && !row.waiting && <button className="reading-resume" tabIndex={-1}
          aria-label={"Resume " + name + " in Reading View"} title="Resume in Reading View"
          onClick={() => onOpen(row, true)}>Resume</button>}
        <button className="reading-forget" tabIndex={-1} aria-label={"Forget " + name} title="Forget this document"
          onClick={() => onForget(row)}><Icon type="close" /></button>
      </li>;
    })}</ul>
  </>;
  const count = new Set(questions.map(q => q.path)).size;
  return <section className="reading-list" aria-label="New since you read it">
    {pdf}
    {continuing && group("Continue reading", [continuing])}
    {questions.length > 0 && <>
      <h3>Unanswered questions</h3>
      <p className="reading-count">{questions.length} across {count} {count === 1 ? "document" : "documents"}</p>
      {questions.slice(0, all ? questions.length : 3).map(q => {
        const row = rows.find(r => r.path === q.path);
        return row && <button className="reading-question" key={JSON.stringify([q.path, q.id])} title={q.path}
          onClick={() => onOpen(row, true, { noteId: q.id })}>
          <span>{q.text}</span><small>{q.path.split("/").pop()}</small>
        </button>;
      })}
      {questions.length > 3 && <button className="reading-clear" onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all questions"}</button>}
    </>}
    {index?.truncated && <p className="reading-count">Some questions couldn’t be loaded.</p>}
    {group("Recently changed", rows.filter(r => r.state === "Changed"))}
    {group("Unread", rows.filter(r => r.state === "Unread"))}
    {group("Recently read", rows.filter(r => r !== continuing && r.state === "Read"))}
    <button className="reading-clear" onClick={onClear}>Clear List…</button>
  </section>;
}
