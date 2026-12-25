import { hostBlock, largePdf, PdfOpening } from "./remote-pdf";
import type { PdfRangeSource } from "@sidelit/scorro-pdf";
import { CLIPBOARD_ONLY, isClipboard } from "./clipboard-page";
import { invoke } from "@tauri-apps/api/core";
import { feedbackSelection, type FeedbackMessage } from "./inspection";
import type { FeedbackBatch, ReviewRecord } from "./review";
import type { LinkTarget } from "./links";
import { Problem, Refused, asRefused, asUnfollowed } from "./messages";
import { isRemote, remotePath } from "./remote-id";
import { promptFor } from "./prompt";
import type { Place } from "./reading";
import type { AnnotationData, LoadedAnnotations, ReadingQuestions } from "./scorro/memory";
import type { SavedRequest } from "./request-history";
export type SavedBaseline = Snapshot | { newer: number };
export interface Snapshot {
  text: string;
  hash: string;
}
export interface OpenRequest {
  chosen?: boolean;
  handed?: boolean;
  path: string;
  directory: boolean;
  source: boolean;
  stops: { find: string; note?: string | null }[];
  append: boolean;
  anchor?: string | null;
  /** Set when a Sidelit host on another machine sent the request; `path` is then a remote identity. */
  machine?: string | null;
  /** Set when an agent waits for the person's verdict on the document (`sidelit review`): Rust's id for it. */
  review?: { id: string; from?: string | null } | null;
}
export interface RequestFile {
  path: string;
  status: "modified" | "added" | "removed";
}
export interface RequestReport {
  files: RequestFile[];
  incomplete: boolean;
}
export interface GitFile {
  path: string;
  status: "modified" | "added";
}
export interface GitStatus {
  files: GitFile[];
  incomplete: boolean;
}
export interface Opened {
  stagedPlan?: boolean;
  path: string;
  parent: string;
  snapshot: Snapshot;
}

export function decodeOpened(data: Opened | ArrayBuffer): Opened {
  if (!(data instanceof ArrayBuffer)) return data;
  try {
    const end = data.byteLength - 4;
    const start = end - new DataView(data).getUint32(end, true);
    if (start < 0 || start > 16 * 1024 * 1024) throw Error();
    // Preserve a leading U+FEFF as part of the document, including on Save.
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const meta = JSON.parse(utf8.decode(new Uint8Array(data, start, end - start)));
    if (meta.version !== 1 || meta.length !== start || typeof meta.hash !== "string" ||
        !/^[0-9a-f]{64}$/.test(meta.hash) || typeof meta.stagedPlan !== "boolean" ||
        typeof meta.path !== "string" || typeof meta.parent !== "string") throw Error();
    const text = utf8.decode(new Uint8Array(data, 0, start));
    return { path: meta.path, parent: meta.parent, stagedPlan: meta.stagedPlan, snapshot: { text, hash: meta.hash } };
  } catch {
    throw Error("Could not decode the opened document.");
  }
}
export interface Entry {
  path: string;
  name: string;
  directory: boolean;
}
export interface SavedDocument {
  path: string;
  text: string;
  disk: Snapshot;
  mode: "rendered" | "source";
}
/** A request not yet sent, or an edit to a saved note not yet saved, as the composer held it. */
export interface SavedUnsent {
  kind: "request" | "note";
  message: FeedbackMessage;
}
export interface Session {
  documents: SavedDocument[];
  workspace: string | null;
  active: string | null;
  // Left out when there is none.
  unsent?: SavedUnsent;
}
export interface RecoveryStatus {
  enabled: boolean;
  available: boolean;
  savedAt: number;
  count: number;
  dirty: number;
  // On because this copy never chose, not because the person turned it on.
  byDefault?: boolean;
  // What kind of unsent text the saved session holds, if any.
  unsent?: "request" | "note" | null;
  /** Recovery data from a newer Sidelit, of this format, is on disk and was left alone; recovery stays off. */
  newer?: number;
}
export interface SearchResults {
  paths: string[];
  incomplete: boolean;
}
export interface ContentMatch {
  path: string;
  line: number;
  snippet: string;
  text: string;
}
export interface ContentResults {
  matches: ContentMatch[];
  incomplete: boolean;
}
export interface AgentTarget {
  id: string;
  label: string;
  projectRoot: string;
  sessionId?: string;
  blockId?: string;
  process?: string;
  /** Only for matching this Mac's Claude Code hook and pane in one listing. */
  localPid?: number;
  /** Unix seconds at the start of the last turn the hook recorded. */
  turnStartedAt?: number;
  busy: boolean;
  connected: boolean;
  /** The session's extension speaks no protocol this app can use: it is older, or newer, than this app. */
  protocolProblem?: "older" | "newer" | null;
  /** The machine a session on another machine runs on, reached through the Sidelit host there. Its `projectRoot` is
   * then a remote identity, and it has no Rex pane this Mac can show. */
  machine?: string;
  /** `pane` for an agent reached by pasting into its Rex pane (panes.rs); `claude` for a Claude Code session reached
   * through its Sidelit hook (claude.rs), in any terminal: on this Mac, or with `machine`, on that machine through its
   * host; left out for Pi's own bridge. */
  route?: "pane" | "claude";
  /** For a pane: the agent Rex says runs in it. Only Claude Code and Codex can be typed into. `claude` for a hook. */
  agent?: "claude" | "codex" | "other";
  /** For a pane or a Claude Code session: why nothing can be sent to it now, as the last look found it. Rust checks
   * again before sending. */
  why?: string | null;
  /** The session's extension gives Pi's answer to an Explain or Review, and on another machine its host passes it on. */
  answers?: boolean;
}
/** Pi's answer to an Explain or Review, as agents.rs reads it: `answered` with its text (`cut` when it was longer than
 * 64 KiB), `waiting` while the request's run goes on, `none` when Pi kept none for it, `older` when the session's
 * extension does not give answers, `hostOlder` when the Sidelit host on that machine does not pass them on. Untrusted
 * text, held in memory only. */
export interface AgentAnswer {
  /** For Claude Code also: `joined` (it took the request into a turn already running, so no answer is its alone),
   * `failed` (the turn ended on an error), `interrupted` (stopped, or another turn began, before it said it ended), and
   * `gone` (the hook that held the answer has ended). */
  state: "answered" | "waiting" | "none" | "older" | "hostOlder" | "joined" | "failed" | "interrupted" | "gone";
  text?: string;
  cut?: boolean;
  /** Pi's turn was stopped or failed before it finished, so the text may be only part of what it meant to say. */
  stopped?: boolean;
}
export interface DeliveryAck {
  id: string;
  /** For a pane: `typed` (pasted and Enter pressed), `started` (a turn started since), `waiting` (it asks the person
   * something in the pane), `settled` (a turn ended). None of these is tied to the request. For Claude Code: `taken`
   * (its hook took it, delivery `hook`), `started` (a turn started with it), `settled` (that turn ended). */
  status: "received" | "accepted" | "duplicate" | "settled" | "failed" | "typed" | "started" | "waiting" | "taken";
  delivery: "submitted" | "queued" | "consumed" | "none" | "pasted" | "hook";
  /** Claude Code only: moves whenever the request's record changes, and `final` once nothing more can (a later turn
   * of the session ended, or the session did). Until then a settled request is followed still. */
  revision?: string;
  final?: boolean;
}
export interface PreviewAsset {
  kind: "style" | "script" | "data";
  value: string;
  path: string;
  mime?: string;
}
/** A local image as a data: URL. `size` is an SVG's viewBox when the file gives no width or height of its own. */
export interface LocalImage {
  url: string;
  size: [number, number] | null;
}
export type SaveResult =
  | { kind: "saved"; snapshot: Snapshot }
  | { kind: "conflict"; snapshot: Snapshot | null; error: string | null };
export interface AvailableUpdate {
  version: string;
}
/** Stable or Nightly updates (SID-108). The feed each channel checks is fixed in Rust; the window sends only this
 * word. */
export type UpdateChannel = "stable" | "nightly";
/** The person's update channel, as Rust keeps it in its own private file. */
export interface UpdateChannelChoice {
  channel: UpdateChannel;
  /** The version of a choice a newer Sidelit saved, left alone: this one checks Stable until the person removes it. */
  newer: number | null;
  /** This running version is a nightly build, so a Stable check that finds nothing newer is not "up to date". */
  nightly: boolean;
}
/** One entry for the error log. Rust adds the time, the level, and that it came from the frontend. */
export interface ErrorReport {
  part: string;
  name: string;
  message: string;
  frames: string[];
}
/** What is at `~/.local/bin/sidelit`. Rust chooses the path and the app it links to. */
export interface CommandLine {
  /** The link, with the home folder as `~`. */
  link: string;
  /** `otherApp`: a link to another Sidelit app, which Install replaces; `other`: anything else, which is kept. */
  state: "missing" | "installed" | "otherApp" | "other";
  /** Where the link there points, when it is one. */
  existing: string | null;
  /** Why this app does not install its command, such as a test build. */
  refused: string | null;
}
/** `older`: setup's own link from an older Sidelit, which Install updates; `yours`: anything else, which is kept. */
export type PlaceState = "missing" | "current" | "older" | "yours";
export interface SetupPlace {
  id: "pi" | "skill" | "claude";
  path: string;
  state: PlaceState;
  /** After Install. */
  outcome: "installed" | "updated" | null;
  error: string | null;
}
export interface AgentSetup {
  /** This app's version, for the footer's notice once per version. */
  version: string;
  /** Pi's agent folder: an explicit folder, PI_CODING_AGENT_DIR, the remembered one, or ~/.pi/agent. `missing`: a remembered folder that is gone. */
  folder: { path: string; from: "given" | "environment" | "remembered" | "default"; missing: string | null };
  places: SetupPlace[];
  /** `~/.claude` exists, so Claude Code gets the skill too. */
  claude: boolean;
  /** Claude Code's plan hook, off unless the person turns it on. */
  hook: ClaudeHook;
  /** Requests from Sidelit to Claude Code sessions running on this Mac (claude.rs): off until the person turns them on.
   * Never `taken`: other hooks under the same events are kept and run beside Sidelit's. */
  requests: ClaudeHook;
}
/** The plan hook's one entry in Claude Code's settings.json. `older`: setup's entry for another copy of Sidelit, which
 * Install updates; `taken`: another hook answers plans, so nothing is added; `unreadable`: the file is left alone;
 * `noClaude`: Claude Code's folder is not there. */
export type HookState = "missing" | "current" | "broken" | "another" | "taken" | "unreadable" | "noClaude";
export interface ClaudeHook {
  /** The settings file, in full. */
  path: string;
  state: HookState;
  reason: string | null;
  /** One sentence about the same file, such as that it lets Claude Code approve plans without asking. */
  note?: string | null;
  /** After a change. */
  outcome: "installed" | "updated" | "removed" | null;
  error: string | null;
  /** Why this app never turns it on, such as a test build. */
  refused: string | null;
}
export interface SystemFonts {
  version: 1;
  families: string[];
  fixed: string[];
}
export interface NativeDiagnostics {
  version: string;
  buildId: string;
  desktopTest: boolean;
  os: string;
  osVersion: string | null;
  arch: string;
  pi: { installed: boolean; current: boolean } | null;
  skill: { installed: boolean; current: boolean } | null;
  /** Where Pi's agent folder came from, never its path. */
  agentFolder?: { from: AgentSetup["folder"]["from"]; rememberedMissing: boolean } | null;
  /** Saved data from a newer Sidelit that was left alone: the notes' and recovery's formats, and how many documents'
   * marks. Never a path. */
  newer?: { frame?: number; notes?: number; history?: number; recovery?: number; marks?: number };
  rex: boolean;
  log?: { path: string; entries: string[] };
}
/**
 * A document or folder on another machine is named `remote://MACHINE/ABSOLUTE/PATH`. No local path
 * equals one, so local commands refuse it, and the remote commands refuse anything else.
 */
export { REMOTE_PREFIX, isRemote } from "./remote-id";
/** A machine Rex lists, and how far Sidelit got in reaching the Sidelit host there. */
export type RemoteStatus = { machine: string } & (
  | { state: "connecting" }
  // `claudeRequests`: the host there listed the capability, so Claude Code there can be asked once requests are on
  // there. False for a host from before it, which knows no `setup --claude-requests`.
  | { state: "connected"; version: string; claudeRequests?: boolean }
  | { state: "notConnected"; reason: string }
  | { state: "notInstalled" }
  | { state: "tooOld"; version: string | null }
  | { state: "tooNew"; version: string | null }
);
export interface RexPreference { active: boolean; enabled: boolean }
export interface RemoteMachines {
  /** False when Rex is disabled or its command was not found on this Mac. */
  rex: boolean;
  machines: RemoteStatus[];
  /** The machines in the list that are reached over SSH: the person added them, and Rust remembers them. */
  ssh: string[];
  /** Machines the person added over SSH that Rex lists too: Rex reaches those. */
  shadowed: string[];
}
/** A document an agent on another machine handed over while no Sidelit took it. Never its text. */
export interface WaitingEntry {
  /** The host's id for it, for `remoteTake` and `remoteDismiss`. */
  id: string;
  /** Its remote identity. */
  path: string;
  /** When the host kept it, in seconds since 1970 on that machine's clock. */
  at: number;
  /** It comes with a walkthrough. */
  walk: boolean;
}
export interface MachineWaiting {
  machine: string;
  /** Newest first; empty when there are none, or none can be shown. */
  entries: WaitingEntry[];
  /** Empty because the machine stopped answering: the window keeps its last list, greyed, until a list comes again. */
  away?: boolean;
}
export interface RemoteListing {
  path: string;
  entries: Entry[];
  truncated: boolean;
}
// Rust refuses a remote identity in every local command; these refuse it before it leaves the window, so no
// local filesystem, Git, recovery, baseline, or Pi command is ever asked about a document on another machine.
const HERE = "That is a document on another machine. Sidelit only reads it.";
// Clipboard identities stay in the window, including in requests and commands that also accept remote paths.
function withPaths<T>(paths: (string | null | undefined)[], run: () => Promise<T>): Promise<T> {
  return paths.some(isClipboard) ? Promise.reject(new Problem(CLIPBOARD_ONLY)) : run();
}
function onThisMac<T>(paths: (string | null | undefined)[], run: () => Promise<T>): Promise<T> {
  return paths.some(isRemote) ? Promise.reject(new Problem(HERE)) : withPaths(paths, run);
}
// At most four images are asked of other machines at once; the rest of a page of many images waits its turn. Each
// read runs a blocking Rust job and a Rex listing, and can carry 16 MiB.
const IMAGES_AT_ONCE = 4;
let imagesAsked = 0;
const imageTurns: (() => void)[] = [];
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (imagesAsked < IMAGES_AT_ONCE) imagesAsked++;
  else await new Promise<void>((go) => imageTurns.push(go));
  try { return await run(); } finally { const next = imageTurns.shift(); if (next) next(); else imagesAsked--; }
}
// The commands for Pi on another machine take only a document on that machine.
const THERE = "Not a document on another machine.";
function onlyThere<T>(paths: (string | null | undefined)[], run: () => Promise<T>): Promise<T> {
  return paths.every(isRemote) ? run() : Promise.reject(new Problem(THERE));
}
const sessionPaths = (session: Session) => [session.workspace, session.active, ...session.documents.map((d) => d.path), session.unsent?.message.document.path, session.unsent?.message.projectRoot];
const messagePaths = (message: FeedbackMessage) => [message.projectRoot, message.document.path];
const batchPaths = (message: FeedbackBatch) => [message.projectRoot, ...message.notes.flatMap(messagePaths)];

export const api = {
  checkUpdate: (channel: UpdateChannel) => invoke<AvailableUpdate | null>("check_update", { channel }),
  /** The person's update channel, as Rust keeps it; no choice saved means Stable. */
  getUpdateChannel: () => invoke<UpdateChannelChoice>("get_update_channel"),
  /** Keeps the person's update channel. A choice a newer Sidelit saved is refused and left alone. */
  setUpdateChannel: (channel: UpdateChannel) => invoke<UpdateChannelChoice>("set_update_channel", { channel }),
  /** Downloads and installs the approved version; it applies when Sidelit next opens. It does not restart. */
  installUpdate: (version: string) => invoke<void>("install_update", { version }),
  /** Restarts into the update installed in this run. */
  restartAfterUpdate: () => invoke<void>("restart_after_update"),
  ready: () => invoke<OpenRequest[]>("ready"),
  choosePdf: () => invoke<void>("choose", { folder: false, pdfOnly: true }),
  choose: (folder: boolean) => invoke<void>("choose", { folder }),
  openPdf: (path: string) => onThisMac([path], () => invoke<ArrayBuffer>("open_pdf", { path })),
  open: (path: string) => onThisMac([path], () => invoke<Opened | ArrayBuffer>("open_document",
    import.meta.env.SIDELIT_PLATFORM === "darwin" ? { path, utf8Version: 1 } : { path }).then(decodeOpened)),
  read: (path: string) => onThisMac([path], () => invoke<Snapshot>("read_document", { path })),
  save: (path: string, expected: string, text: string) =>
    onThisMac([path], () => invoke<SaveResult>("save_document", { path, expected, text })),
  copy: (path: string | null, text: string, name?: string) =>
    onThisMac([path], () => invoke<Opened | null>("save_copy", { path, text, name: name ?? null })),
  /** Writes a page Export as HTML made where the person chooses in a native Save dialog; `name` is only suggested.
   * False when they cancel. */
  exportHtml: (html: string, name: string) => invoke<boolean>("export_html", { html, name }),
  /** The system's print dialog, for the page Print put in the window. */
  printPage: () => invoke<void>("print_page"),
  close: (path: string) => onThisMac([path], () => invoke<void>("close_document", { path })),
  workspace: (path: string) => onThisMac([path], () => invoke<void>("set_workspace", { path })),
  list: (path: string) => onThisMac([path], () => invoke<Entry[]>("list_directory", { path })),
  collapse: (path: string) => onThisMac([path], () => invoke<void>("collapse_directory", { path })),
  image: (document: string, reference: string) =>
    onThisMac([document, reference], () => invoke<LocalImage>("image_data", { document, reference })),
  link: (document: string | null, reference: string) =>
    onThisMac([document, reference], () => invoke<void>("open_link", { document, reference })),
  /** Opens an http, https, or mailto address in the browser. For a link in a document on another machine. */
  webLink: (url: string) => invoke<void>("open_web_link", { url }),
  /** Shows a granted file or folder on this Mac selected in the Finder. */
  reveal: (path: string) => onThisMac([path], () => invoke<void>("reveal_in_finder", { path })),
  previewAsset: (document: string, reference: string) =>
    onThisMac([document, reference], () => invoke<PreviewAsset>("preview_asset", { document, reference })),
  publishPreview: (id: string, html: string) => invoke<string>('publish_preview', { id, html }),
  releasePreview: (id: string) => invoke<void>('release_preview', { id }),
  /** The saved baseline, nothing, or `{ newer }` when one from a newer Sidelit was left alone. */
  loadBaseline: (path: string) => onThisMac([path], () => invoke<SavedBaseline | null>("load_baseline", { path })),
  storeBaseline: (path: string, text: string | null) => onThisMac([path], () => invoke<void>("store_baseline", { path, text })),
  requestChanges: (id: string, revision?: string) => invoke<RequestReport | null>("request_changes", { id, revision }),
  requestBaseline: (id: string, path: string) => onThisMac([path], () => invoke<Snapshot | null>("request_baseline", { id, path })),
  gitStatus: (path: string) => onThisMac([path], () => invoke<GitStatus>("git_status", { path })),
  gitCommitted: (path: string, revision?: string) => onThisMac([path], () => invoke<Snapshot | null>("git_committed", { path, revision: revision ?? null })),
  gitReferences: (path: string) => onThisMac([path], () => invoke<string[]>("git_references", { path })),
  search: (path: string, query: string) => onThisMac([path], () => invoke<SearchResults>("search_documents", { path, query })),
  searchContents: (path: string, query: string) => onThisMac([path], () => invoke<ContentResults>("search_contents", { path, query })),
  linkTargets: (document: string, references: string[]) => onThisMac([document, ...references], () => invoke<LinkTarget[]>("link_targets", { document, references })),
  agentTargets: (projectRoot?: string) =>
    onThisMac([projectRoot], () => invoke<AgentTarget[]>("agent_targets", { projectRoot: projectRoot ?? null })),
  sendFeedback: (targetId: string, message: FeedbackMessage) =>
    onThisMac(messagePaths(message), () => invoke<DeliveryAck>("send_feedback", { targetId, message: { ...message, selection: feedbackSelection(message.selection) } })),
  // Notes from a newer Sidelit are not read: the record is empty, and `newer` is their format.
  loadReview: () => invoke<{ record: ReviewRecord; newer?: number }>('load_review').then(({ record, newer }) => ({ ...record, ...(newer ? { newer } : {}) })),
  openReadingPdf: (index: number) => invoke<ArrayBuffer>("open_reading_pdf", { index }),
  openReading: (index: number) => invoke<Opened | null>("open_reading", { index }),
  readingChanges: () => invoke<string[]>("reading_changes"),
  readingQuestions: () => invoke<ReadingQuestions>("reading_questions"),
  linkReadingAnswer: (id: string, token: string, noteId: string, evidence: import("@sidelit/scorro").ScorroAnchor | null) =>
    invoke<string>("link_reading_answer", { id, token, noteId, evidence }),
  loadAnnotations: (path: string) => onThisMac([path], () => invoke<LoadedAnnotations>("load_annotations", { path })),
  storeAnnotations: (path: string, expected: string | null, data: AnnotationData | null) =>
    onThisMac([path], () => invoke<string | null>("store_annotations", { path, expected, data })),
  loadReading: () => invoke<{ entries: Place[]; newer?: number }>("load_reading"),
  storeReading: (entries: Place[]) => withPaths(entries.map(e => e.path), () => invoke<void>("store_reading", { entries })),
  // The request history kept across a restart (history.rs). A file from a newer Sidelit comes back empty with `newer`.
  loadHistory: () => invoke<{ entries: SavedRequest[]; newer?: number }>('load_history'),
  storeHistory: (entries: SavedRequest[]) => withPaths(entries.map(e => e.document.path), () => invoke<void>('store_history', { entries })),
  clearHistory: () => invoke<void>('clear_history'),
  storeReview: (record: ReviewRecord) => onThisMac([...record.notes.flatMap(messagePaths), ...(record.attempt ? batchPaths(record.attempt.message) : [])], () => invoke<void>('store_review', { record })),
  // `first`: the attempt was saved just now, not by an earlier try that may have reached Pi.
  sendReview: (targetId: string, message: FeedbackBatch, first = false) => onThisMac(batchPaths(message), () => invoke<DeliveryAck>('send_review', { targetId, message, first })),
  feedbackStatus: (targetId: string, id: string) => invoke<DeliveryAck>('feedback_status', { targetId, id }),
  /** Pi's answer to an Explain or Review sent from here to a session on this Mac: only ids pass. */
  agentAnswer: (targetId: string, id: string) => invoke<AgentAnswer>('agent_answer', { targetId, id }),
  focusAgent: (targetId: string) => invoke<void>('focus_agent', { targetId }),
  /** The agents in Rex panes whose folder holds the document: this Mac's for a document here, its machine's for one
   * there. A live page is named by its project folder. */
  paneTargets: (path?: string, projectRoot?: string) => withPaths([path, projectRoot], () => invoke<AgentTarget[]>("pane_targets", { path: path ?? null, projectRoot: projectRoot ?? null })),
  /** Types a request into a pane Rust listed, as the prompt Copy as prompt gives, with a document on another machine
   * named by its path there. `again` is the person's word that it may already be in the pane. */
  paneSend: (targetId: string, message: FeedbackMessage, again = false) => {
    const sent = { ...message, selection: feedbackSelection(message.selection) };
    const path = sent.document.path;
    const prompt = promptFor(path && isRemote(path) ? { ...sent, document: { ...sent.document, path: remotePath(path) } } : sent);
    return withPaths(messagePaths(sent), () => invoke<DeliveryAck>("pane_send", { targetId, message: sent, prompt, again }));
  },
  paneStatus: (targetId: string, id: string) => invoke<DeliveryAck>("pane_status", { targetId, id }),
  /** Claude Code sessions on this Mac whose folder holds the document, each with its Sidelit hook (claude.rs). */
  claudeTargets: (path?: string, projectRoot?: string) =>
    onThisMac([path, projectRoot], () => invoke<AgentTarget[]>("claude_targets", { path: path ?? null, projectRoot: projectRoot ?? null })),
  /** Sends a request to a session Rust listed, as the prompt Copy as prompt gives; only its id and the request pass. */
  claudeSend: (targetId: string, message: FeedbackMessage) => {
    const sent = { ...message, selection: feedbackSelection(message.selection) };
    return onThisMac(messagePaths(sent), () => invoke<DeliveryAck>("claude_send", { targetId, message: sent, prompt: promptFor(sent) }));
  },
  /** Claude Code sessions on this Mac whose folder holds the documents notes are about: their paths, and for notes about
   * a live page its project folder. One that holds only some of them is listed with why (claude.rs). */
  claudeNoteTargets: (paths: string[], projectRoot?: string) =>
    onThisMac([...paths, projectRoot], () => invoke<AgentTarget[]>("claude_note_targets", { paths, projectRoot: projectRoot ?? null })),
  /** Sends a batch of notes to a session Rust listed for notes, as the prompt Pi receives for them; Rust checks the
   * prompt against the batch. `first`: the attempt was saved just now, so Rust takes it back when nothing was sent. */
  claudeSendNotes: (targetId: string, message: FeedbackBatch) =>
    onThisMac(batchPaths(message), () => invoke<DeliveryAck>("claude_send_notes", { targetId, message, prompt: promptFor(message) }))
      // Refused here, before Rust was asked, nothing was sent; Rust says which of its own refusals sent nothing, and
      // says so only once it has removed the delivery record saved for this send.
      .catch((raw) => { throw raw instanceof Problem ? new Refused(raw.message, true) : asRefused(raw); }),
  /** A batch's receipt, refused with whether the hook is proven to have taken nothing or Rust no longer knows it. */
  claudeNotesStatus: (targetId: string, id: string) =>
    invoke<DeliveryAck>("claude_notes_status", { targetId, id }).catch((raw) => { throw asRefused(raw); }),
  /** Takes back the delivery record of a batch saved for a send that was then never asked for. Rust decides. */
  claudeNotesUnsent: (id: string) => invoke<void>("claude_notes_unsent", { id }),
  claudeStatus: (targetId: string, id: string) => invoke<DeliveryAck>("claude_status", { targetId, id }),
  /** Claude Code's answer to an Explain or Review sent from here: only ids pass. */
  claudeAnswer: (targetId: string, id: string) => invoke<AgentAnswer>("claude_answer", { targetId, id }),
  paneFocus: (targetId: string) => invoke<void>("pane_focus", { targetId }),
  recoveryStatus: () => invoke<RecoveryStatus>("recovery_status"),
  recoveryStored: () => invoke<boolean>("recovery_stored"),
  setRecovery: (enabled: boolean) => invoke<RecoveryStatus>("set_recovery", { enabled }),
  storeSession: (session: Session) => onThisMac(sessionPaths(session), () => invoke<void>("save_session", { session })),
  restoreSession: () => invoke<Session | null>("restore_session"),
  quit: () => invoke<void>("quit"),
  setMenuState: (state: { checked: string[]; disabled: string[] }) => invoke<void>("set_menu_state", { state }),
  rememberFrame: (mode: string, light: string, dark: string) => invoke<void>("remember_frame", { mode, light, dark }),
  setFrameColor: (color: string) => invoke<void>("set_frame_color", { color }),
  systemFonts: () => invoke<SystemFonts>("system_fonts"),
  /** Whether Rust may post a notification when a document arrives. A switch only: the window sends no words. */
  setNotify: (on: boolean) => invoke<void>("set_notify", { on }),
  logError: (report: ErrorReport) => invoke<void>("log_error", { report }),
  diagnostics: () => invoke<NativeDiagnostics>("diagnostics"),
  readClipboard: () => invoke<string>("read_clipboard"),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  commandLineStatus: () => invoke<CommandLine>("command_line_status"),
  /** Links this app's command. `replacing` is the other Sidelit's link the person was shown; Rust replaces only that. */
  installCommandLine: (replacing?: string | null) => withPaths([replacing], () => invoke<CommandLine>("install_command_line", { replacing: replacing ?? null })),
  agentSetupStatus: () => invoke<AgentSetup>("agent_setup_status"),
  /** `folder` is Pi's agent folder as the dialog showed it; Rust installs nothing if it is no longer the folder. */
  installAgentSetup: (folder: string) => withPaths([folder], () => invoke<AgentSetup>("install_agent_setup", { folder })),
  /** Asks for Pi's agent folder in a native dialog and remembers it; null if the person declined. */
  chooseAgentFolder: () => invoke<AgentSetup | null>("choose_agent_folder"),
  useDefaultAgentFolder: () => invoke<AgentSetup>("use_default_agent_folder"),
  /** Turns Claude Code's plan hook on or off. Rust names the file and the command. */
  setClaudeHook: (on: boolean) => invoke<AgentSetup>("set_claude_hook", { on }),
  setClaudeRequests: (on: boolean) => invoke<AgentSetup>("set_claude_requests", { on }),
  rexPreference: (enabled?: boolean) => invoke<RexPreference>("rex_preference", { enabled: enabled ?? null }),
  remoteMachines: () => invoke<RemoteMachines>("remote_machines"),
  /** Asks the person in a native dialog naming the destination and what Sidelit will run; the destination Rust
   *  remembered, or null if they declined. Rust checks it, and refuses one Rex reaches. */
  remoteSshAdd: (destination: string) => invoke<string | null>("remote_ssh_add", { destination }),
  /** Forgets a machine added over SSH and ends its link. */
  remoteSshForget: (machine: string) => invoke<void>("remote_ssh_forget", { machine }),
  remoteStatus: () => invoke<RemoteStatus[]>("remote_status"),
  remoteConnect: (machine: string) => invoke<RemoteStatus>("remote_connect", { machine }),
  remoteDisconnect: (machine: string) => invoke<void>("remote_disconnect", { machine }),
  remoteRoot: (machine: string) => invoke<string>("remote_root", { machine }),
  /** Asks the person in a native dialog; the identity it granted, or null if they declined. */
  remoteChoose: (id: string, folder: boolean) => withPaths([id], () => invoke<string | null>("remote_choose", { id, folder })),
  remotePdf: (id: string, signal: AbortSignal) => withPaths<ArrayBuffer | PdfRangeSource>([id], async () => {
    signal.throwIfAborted();
    const transfer = await invoke<number>("remote_pdf_start");
    const cancel = () => { void invoke<void>("remote_pdf_cancel", { transfer }).catch(() => {}); };
    const finish = () => signal.removeEventListener("abort", cancel);
    // A close may have arrived while Rust was reserving the transfer.
    if (signal.aborted) {
      cancel();
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const frame = await invoke<ArrayBuffer>("remote_pdf", { id, transfer });
      signal.throwIfAborted();
      const block = hostBlock;
      const header = new DataView(frame);
      const size = header.getUint32(1, true);
      const revision = new TextDecoder().decode(new Uint8Array(frame, 5, 64));
      if (header.getUint8(0) !== 1 || !size || size > 64 * block ||
          !/^[a-f0-9]{64}$/i.test(revision) || frame.byteLength !== 69 + Math.min(size, block))
        throw Error("Invalid PDF header");
      if (size <= block) {
        finish();
        return frame.slice(69);
      }
      // Keep the reservation alive until PDF.js receives every distinct chunk.
      let remaining = Math.ceil(size / block) - 1;
      const opening = size > largePdf ? new PdfOpening() : undefined;
      return {
        size, revision, initial: new Uint8Array(frame, 69), chunkSize: block, autoFetch: true,
        async read(begin, end, stop) {
          const delay = opening?.delay(begin, end);
          if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay));
          const bytes = end - begin > block ? new Uint8Array(end - begin) : undefined;
          for (let offset = begin; offset < end; offset += block) {
            stop.throwIfAborted();
            signal.throwIfAborted();
            const data = await invoke<ArrayBuffer>("remote_pdf_chunk", { transfer, offset });
            stop.throwIfAborted();
            signal.throwIfAborted();
            if (data.byteLength !== Math.min(block, size - offset)) throw Error("Invalid PDF chunk");
            opening?.receivedChunk(offset);
            remaining--;
            if (remaining === 0) finish();
            if (!bytes) return new Uint8Array(data);
            bytes.set(new Uint8Array(data), offset - begin);
          }
          if (!bytes) throw Error("Empty PDF range");
          opening?.receivedBatch();
          return bytes;
        },
      };
    } catch (error) {
      finish();
      if (!signal.aborted) cancel();
      throw error;
    }
  }),
  remoteOpen: (id: string) => withPaths([id], () => invoke<Opened>("remote_open", { id })),
  /** Null when the document's hash is still `ifHash`. */
  remoteRead: (id: string, ifHash?: string) => withPaths([id], () => invoke<Snapshot | null>("remote_read", { id, ifHash: ifHash ?? null })),
  /** An image beside an open document on another machine, as `image` answers for one here. */
  remoteImage: (document: string, reference: string) =>
    isRemote(document) ? withPaths([reference], () => inTurn(() => invoke<LocalImage>("remote_image", { document, reference })))
      : Promise.reject(new Problem("Not a document on another machine.")),
  /** Grants the code or text file a link in an open document on another machine leads to, and returns its identity.
   * Rust decides by its own rule: the file is in that document's folder or below it, or in a folder granted there. */
  remoteLinked: (document: string, reference: string) => onlyThere([document], () => withPaths([reference], () => invoke<string | null>("remote_linked", { document, reference }))),
  remoteList: (id: string) => withPaths([id], () => invoke<RemoteListing>("remote_list", { id })),
  remoteWatch: (id: string, ifHash?: string) => withPaths([id], () => invoke<void>("remote_watch", { id, ifHash: ifHash ?? null })),
  remoteUnwatch: (id: string) => withPaths([id], () => invoke<void>("remote_unwatch", { id })),
  remoteClose: (id: string) => withPaths([id], () => invoke<void>("remote_close", { id })),
  /** Every connected machine's list of documents waiting. */
  remoteWaiting: () => invoke<MachineWaiting[]>("remote_waiting"),
  /** Takes a document off the list and queues it as the agent's request; the queue opens it. Its identity. */
  remoteTake: (machine: string, entry: string) => invoke<string>("remote_take", { machine, entry }),
  /** How many of these were still waiting. */
  remoteDismiss: (machine: string, entries: string[]) => invoke<number>("remote_dismiss", { machine, entries }),
  /** The Pi sessions on an open remote document's machine whose project holds it. */
  remoteAgentTargets: (id: string) => onlyThere([id], () => invoke<AgentTarget[]>("remote_agent_targets", { id })),
  /** A request about an open remote document, to a Pi session on its machine. It carries no project and no draft. */
  remoteSend: (machine: string, session: string, message: FeedbackMessage) =>
    onlyThere([message.document.path], () => message.projectRoot || message.document.unsavedChanges !== undefined
      ? Promise.reject(new Problem(THERE))
      : invoke<DeliveryAck>("remote_send", { machine, session, message: { ...message, selection: feedbackSelection(message.selection) } })),
  remoteFeedbackStatus: (machine: string, session: string, id: string) => invoke<DeliveryAck>("remote_feedback_status", { machine, session, id }),
  /** Pi's answer to an Explain or Review sent from here to a session on that machine, through its host. */
  remoteAnswer: (machine: string, session: string, id: string) => invoke<AgentAnswer>("remote_answer", { machine, session, id }),
  /** The Claude Code sessions on an open remote document's machine whose folder holds it, each with its Sidelit hook there. */
  remoteClaudeTargets: (id: string) => onlyThere([id], () => invoke<AgentTarget[]>("remote_claude_targets", { id })),
  /** A request about an open remote document, to a Claude Code session on its machine through its hook, as the prompt
   * Copy as prompt gives with the document named by its path there. It carries no project and no draft; nothing is typed. */
  remoteClaudeSend: (machine: string, targetId: string, message: FeedbackMessage) =>
    onlyThere([message.document.path], () => {
      if (message.projectRoot || message.document.unsavedChanges !== undefined) return Promise.reject(new Problem(THERE));
      const sent = { ...message, selection: feedbackSelection(message.selection) };
      return invoke<DeliveryAck>("remote_claude_send", { machine, targetId, message: sent, prompt: promptFor({ ...sent, document: { ...sent.document, path: remotePath(sent.document.path!) } }) });
    }),
  /** Rejects with `Unfollowed`: `later` when the host could not be asked just now, which says nothing of the request. */
  remoteClaudeStatus: (machine: string, targetId: string, id: string) =>
    invoke<DeliveryAck>("remote_claude_status", { machine, targetId, id }).catch((raw) => { throw asUnfollowed(raw); }),
  remoteClaudeAnswer: (machine: string, targetId: string, id: string) => invoke<AgentAnswer>("remote_claude_answer", { machine, targetId, id }),
  remoteRequestChanges: (id: string, revision?: string) => invoke<RequestReport | null>("remote_request_changes", { id, revision }),
  /** Rust writes the verdict from the notes and checks the displayed snapshot's hash on approval. */
  verdictSend: (id: string, verdict: "approved" | "changes", notes: { quote: string; note: string }[], shownHash?: string) =>
    invoke<{ verdict: string }>("verdict_send", { id, verdict, notes, shownHash }),
  /** No verdict: `dismissed` by the person, `closed` with its tab or the window, or `quit`. */
  verdictDismiss: (id: string, why: "dismissed" | "closed" | "quit") => invoke<void>("verdict_dismiss", { id, why }),
  remoteRequestBaseline: (id: string, path: string) => onlyThere([path], () => invoke<Snapshot | null>("remote_request_baseline", { id, path })),
};
