// Documents on another machine, as the window names them: `remote://MACHINE/ABSOLUTE/PATH`, the machine's Rex label
// (or the destination the person added over SSH) and the path the Sidelit host there returned. Pure, so it can be
// imported anywhere, including where a test replaces `api`. The stores key a remote document by this string; nothing here treats it as a path on this Mac.
import type { RemoteStatus, WaitingEntry } from "./api";
import { formatForPath } from "./formats";

export const REMOTE_PREFIX = "remote://";
// A Rex label, or a destination added over SSH: an optional `USER@`, then a name, in 64 characters at most (Rust's
// `machine_ok`).
const LABEL = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
const IDENTITY = /^remote:\/\/((?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*)(\/[\s\S]*)$/;

export const isRemote = (path: string | null | undefined): path is string => !!path && path.startsWith(REMOTE_PREFIX);
export const labelOk = (label: string) => label.length <= 64 && LABEL.test(label);

// A label can be `constructor` or `toString`. Records keyed by label are read with `own` and kept by the store with
// no prototype (`byLabel`), so a label reads only what was put there under it.
export const own = <T>(record: Readonly<Record<string, T>>, label: string): T | undefined => (Object.hasOwn(record, label) ? record[label] : undefined);
export const byLabel = <T>(record: Readonly<Record<string, T>> = {}): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, record);

/** The machine's label, or nothing for a path on this Mac (or an identity that is not well formed). */
export function machineOf(id: string | null | undefined): string | undefined {
  const machine = isRemote(id) ? IDENTITY.exec(id)?.[1] : undefined;
  return machine && labelOk(machine) ? machine : undefined;
}

/** The path on the other machine, without the label. */
export function remotePath(id: string): string {
  return IDENTITY.exec(id)?.[2] ?? "";
}

export const remoteId = (machine: string, path: string) => `${REMOTE_PREFIX}${machine}${path}`;

/** Where a remote document lives, in words: "/home/me/notes.md on arthur". */
export const whereOn = (id: string) => `${remotePath(id)} on ${machineOf(id)}`;

/** Why writing is off for a document on another machine. */
export const readOnlyOn = (machine: string) => `On ${machine}: read only`;
/** Why an action that needs this Mac's disk, Git, or Pi is off for a document on another machine. */
export const notOn = (machine: string) => `Not for a document on ${machine}`;

/** Why a request about a document on another machine cannot go yet: no Pi session there holds it. */
export const noPiOn = (machine: string) => `No Pi session on ${machine} has this document's folder as its project. Start Pi there in a folder that holds it, with the Sidelit extension (sidelit-host setup installs it), then try again.`;
/** What a remote document's empty picker adds: Claude Code there takes a request through its hook once setup there has asked for it. */
export const claudeThere = (machine: string) => `Claude Code running on ${machine} in a folder that holds it can take it too, in any terminal, once you have run sidelit-host setup --claude-requests there.`;
/** What follows the install line wherever a host that is running is too old: it keeps its version until it is stopped,
 * and Sidelit starts a host only when none answers (`remote/rex.rs`). */
export const THEN_STOP = "then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
/** Whether the connected host there is from before requests to Claude Code, as Rust says with the state. */
export const claudeHostOlder = (status: RemoteStatus | undefined) => status?.state === "connected" && status.claudeRequests === false;
/** In its place when the host there is from before requests to Claude Code: it would refuse that command. */
export const claudeHostOld = (machine: string) => `Claude Code in any terminal on ${machine} needs a newer Sidelit host there. Run the install line there again, ${THEN_STOP}`;
/** Said of a request whose machine could not be asked for a while. Nothing about the request itself is known or said. */
export const cannotAsk = (machine: string) => `Sidelit cannot ask ${machine} about this request now. It will ask again when ${machine} is back.`;
/** Rust's words when the host there cannot pass a request to Pi: it is from before 0.12.8. The install line updates it. */
export const HOST_TOO_OLD = /is older than this needs\. Run the install line there again, /;
export const hostTooOld = (machine: string) => `The Sidelit host on ${machine} is older than this needs. Run the install line there again, ${THEN_STOP}`;

/** A clean absolute path: no empty, `.`, or `..` part, as Rust's `remote::clean` asks. */
export function cleanPath(path: string): string | undefined {
  if (!path.startsWith("/") || path.length > 4096) return undefined;
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!out.length) return undefined; out.pop(); continue; }
    if (part.includes("\0")) return undefined;
    out.push(part);
  }
  return "/" + out.join("/");
}

// Without the `u` flag, `i` matches no letter outside ASCII to one inside it, so this is Rust's `files::markdown`.
export const isMarkdownName = (path: string) => /\.(md|markdown)$/i.test(path);

/** Why a page there is not opened: it would be drawn, and only Markdown from another machine is. */
export const pagesNotFrom = (machine: string) => `HTML and MDX pages do not open from ${machine}. Markdown, code, and text files there do.`;
/** Why any other link in a document there goes nowhere. */
export const linksFrom = (machine: string) => `Only links to files on ${machine} and web links open from a document there.`;
/** Rust's words when a linked code or text file is outside the folders it may read there (`remote/mod.rs`). */
export const LINK_OUTSIDE = "That file is outside this document's folder and the folders Sidelit may read on that machine.";
/** Rust's words when the host there is from before code and text files: of a link to one, and of one already open
 * when its machine comes back as an older host. */
export const TEXT_TOO_OLD = `The Sidelit host on that machine is too old to open code and text files. Run the install line there again, ${THEN_STOP}`;

/** Rust's answer about a linked file when it is one of those two sentences, which the window says as it is, and
 * nothing for any other failure, which is explained as any failure is. */
export const linkRefusal = (text: string): string | undefined => text === LINK_OUTSIDE || text === TEXT_TOO_OLD ? text : undefined;

export type RemoteLink =
  | { kind: "anchor"; anchor: string }
  | { kind: "document"; id: string; anchor?: string }
  // A code or other text file there. Rust decides whether it opens, from the open document and the link as written.
  | { kind: "file"; reference: string; anchor?: string }
  | { kind: "web"; url: string }
  | { kind: "refused"; why: string };

/**
 * What a link in a remote document leads to. A relative or absolute path to Markdown on the same machine is
 * another remote document; one to a code or other text file there is a file, which Rust opens only from this
 * document's folder or one the person allowed; an anchor is a heading on this page; a web or mail address is handed
 * to the browser. Anything else (an HTML or MDX page, a `file:` URL, another scheme) is refused.
 */
export function remoteLink(document: string, href: string): RemoteLink {
  const machine = machineOf(document);
  if (!machine) return { kind: "refused", why: "That link is not in a document on another machine." };
  const reference = href.trim();
  if (!reference) return { kind: "refused", why: "That link has no address." };
  if (reference.startsWith("#")) return { kind: "anchor", anchor: decode(reference.slice(1)) };
  let url: URL;
  try {
    // A base on a scheme of its own: a relative reference resolves against the document's path and never to this Mac.
    url = new URL(reference, `sidelit-remote://${remotePath(document).split("/").map(encodeURIComponent).join("/")}`);
  } catch {
    return { kind: "refused", why: "That link could not be read." };
  }
  if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return { kind: "web", url: url.href };
  if (url.protocol !== "sidelit-remote:" || url.host !== "") return { kind: "refused", why: linksFrom(machine) };
  const path = cleanPath(decode(url.pathname));
  // The way out of `/` and a link to a folder are not files.
  if (!path || path === "/" || /\/$/.test(url.pathname)) return { kind: "refused", why: linksFrom(machine) };
  const anchor = url.hash ? decode(url.hash.slice(1)) : undefined;
  const format = formatForPath(path);
  if (format === "markdown") return { kind: "document", id: remoteId(machine, path), anchor };
  if (format !== "text") return { kind: "refused", why: pagesNotFrom(machine) };
  return { kind: "file", reference, anchor };
}

function decode(text: string) {
  try { return decodeURIComponent(text); } catch { return text; }
}

// Machines the person has connected to, by Rex label only, so the app reconnects at start. One bounded key.
export const REMEMBERED_KEY = "remoteMachines";
export const MAX_REMEMBERED = 8;

export function readRemembered(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v): v is string => typeof v === "string" && labelOk(v)))].slice(0, MAX_REMEMBERED);
  } catch {
    return [];
  }
}

/** The one line the Sidelit host's install script is run with, as the user guide gives it. Running it also updates. */
export const INSTALL_COMMAND = "curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh";

export interface StateWords {
  /** A few words for a list row. */
  short: string;
  /** A sentence. */
  text: string;
  /** What to do next, when there is something. */
  next?: string;
  /** The install line fixes it. */
  install?: boolean;
}

/** A machine's state, in words, each with what to do next. */
export function stateWords(status: RemoteStatus | undefined, machine: string): StateWords {
  switch (status?.state) {
    case "connected":
      return { short: "Connected", text: `Connected to ${machine}.` };
    case "connecting":
      return { short: "Connecting…", text: `Connecting to ${machine}…` };
    case "notInstalled":
      return { short: "Host not installed", text: `The Sidelit host is not installed on ${machine}.`, next: `Run this on ${machine} as your own user, then try again.`, install: true };
    case "tooOld":
      return { short: "Host too old", text: `The Sidelit host on ${machine} is too old for this Sidelit${status.version ? ` (it is ${status.version})` : ""}.`, next: `Run this on ${machine} to update it. If a host is still running there, end it with sidelit-host stop. Then try again.`, install: true };
    case "tooNew":
      return { short: "Host newer than Sidelit", text: `The Sidelit host on ${machine} is newer than this Sidelit${status.version ? ` (it is ${status.version})` : ""}.`, next: "Update Sidelit with Sidelit → Check for Updates…, then try again." };
    case "notConnected":
      return { short: "Not connected", text: `Not connected to ${machine}.`, next: status.reason && status.reason !== "Not connected." ? status.reason : undefined };
    default:
      return { short: "Not connected", text: `Not connected to ${machine}.` };
  }
}

// Documents an agent handed over while no Sidelit took them. The host keeps them; the window lists them and says
// how many wait, and nothing opens until the person chooses one.

/** One entry's key in the window: the host's id is unique on its machine only. */
export const waitingKey = (machine: string, id: string) => `${machine}\n${id}`;

export interface WaitingNotice {
  count: number;
  /** The machines with documents waiting, in the order the person remembered them. */
  machines: string[];
}

/**
 * The notice to show, if any: while a machine the person uses has documents waiting that the notice has not
 * announced yet. It counts every document waiting there, announced or not.
 */
export function waitingNotice(waiting: Record<string, WaitingEntry[]>, remembered: string[], announced: ReadonlySet<string>): WaitingNotice | undefined {
  const listed = (m: string) => own(waiting, m) ?? [];
  const machines = remembered.filter((m) => listed(m).length);
  const fresh = machines.some((m) => listed(m).some((e) => !announced.has(waitingKey(m, e.id))));
  if (!fresh) return undefined;
  return { count: machines.reduce((n, m) => n + listed(m).length, 0), machines };
}

/** "3 documents from arthur are waiting", "1 document from arthur is waiting", "5 documents from 2 machines are waiting". */
export function waitingWords({ count, machines }: WaitingNotice): string {
  const from = machines.length === 1 ? machines[0] : `${machines.length} machines`;
  return count === 1 ? `1 document from ${from} is waiting` : `${count} documents from ${from} are waiting`;
}

/** When an entry was handed over, in words, from seconds since 1970. A clock ahead of this Mac's reads as just now. */
export function whenWords(at: number, now: number): string {
  const ago = now - at;
  if (ago < 60) return "just now";
  if (ago < 3600) { const m = Math.floor(ago / 60); return `${m} minute${m === 1 ? "" : "s"} ago`; }
  if (ago < 86400) { const h = Math.floor(ago / 3600); return `${h} hour${h === 1 ? "" : "s"} ago`; }
  return new Date(at * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
