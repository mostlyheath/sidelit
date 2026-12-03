import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type AgentTarget, type Entry, type GitFile, type Snapshot, type RecoveryStatus, type AvailableUpdate } from "./api";
import { changesBar } from "./ChangesBar";
import { computeChanges, draftChanges, revertChange } from "./changes";
import { Baselines } from "./baselines";
import { findBar } from "./FindBar";
import { walkBar } from "./WalkBar";
import { extendWalk, isWalk, stepWalk, type Walk, type WalkStop } from "./walk";
import Outline from "./Outline";
import { headingForAnchor, headings, type Heading } from "./headings";
import type { Jump } from "./jump";
import {
  DEFAULT_FONT_SIZE,
  fontSize,
  savedFontSize,
  savedFullWidth,
  readingWidthName,
  READING_WIDTH_KEY,
  themePreference,
  interfaceFont,
  resolvedTheme,
  isLightTheme,
} from "./appearance";
import { Documents, dirty, comparisonStale, returnedToBaseline, type Document } from "./documents";
import { saveState } from "./save-state";
import Btn from "./Btn";
import ConflictBar from "./ConflictBar";
import { barStack } from "./bars";
import DocumentBar, { pickKind, selectOnArrival, type BarKind } from "./DocumentBar";
import { EditEntry, closesComparison, readApplies, shownChoice } from "./mode-switch";
import { stepIndex } from "./stepping";
import { columnWidth, initialSidebar, sidebarOpened, sidebarResized, sidebarShown, sidebarToggled } from "./layout";
import { createPortal } from "react-dom";
import { Mark, MARKS, documentKind, type DocumentKind } from "./marks";
import { approveClose, approvalsCurrent, approveFeedbackClose, feedbackAbout, feedbackApprovalCurrent, type CloseApproval, type FeedbackCloseState } from "./closing";
import { RecoveryWriter, sessionSnapshot } from "./recovery";
import Dialog from "./Dialog";
import QuickOpen from "./QuickOpen";
import CommandPalette from "./CommandPalette";
import { SHOW_EVERYTHING, SHOW_LESS, buildEntries } from "./command-list";
import { requestHere } from "./request-view";
import { allShown, readShown, switchOf, writeShown } from "./shown";
import { saveWhy, statusBar, toolbarItems } from "./frame";
import { CompareDialog, LinkCheckDialog } from "./ToolDialogs";
import SessionDialog from "./SessionDialog";
import Rich, { disposeRich } from "./Rich";
import type { EditorHistory } from "./history";
import { feedbackSelection, hasContent, type FeedbackMessage, type SelectionContext, type FeedbackIntent, type SelectionRect } from "./inspection";
import SelectionActions from './SelectionActions';
import Preview from "./Preview";
import FeedbackComposer from "./FeedbackComposer";
import RequestsPanel from './RequestsPanel';
import { Requests, buttonMark, dropsWhenHidden, mostUrgent, requestKind, selectRequest } from './requests';
import ReviewPanel from './ReviewPanel';
import { notesMarkdown, ReviewNotes } from './review';
import DevServerDialog from "./DevServerDialog";
import { nextTarget, rememberTarget, rememberedTarget, targetKey } from './agent-targets';
import { useTabStrip } from './tab-strip';
import { useRoving, tabStep, treeStep } from './roving';
import { COMMANDS, FRAME_KEYS, commandFor, glyphs, hint } from './shortcuts';
import { blockedReason, historyTarget, menuState, surfaceBlocks, why as whyOff, type Facts, type HistoryFacts, type Surface } from './availability';
import ShortcutsDialog from './ShortcutsDialog';
import { forgetPreviewPosition } from './preview-position';
import lightIcon from "../scripts/icon.svg";
import darkIcon from "../scripts/icon-dark.svg";
import { Problem, explainError, notice, dismissAt, type Queued, type Message } from "./messages";
import MessageBar, { ErrorText } from "./MessageView";

let sourceModule: typeof import("./Source") | undefined;
const Source = lazy(async () => (sourceModule = await import("./Source")));
const documents = new Documents(api);
const COMMAND_KEY: Record<string, string> = Object.fromEntries(COMMANDS.filter((c) => c.keys.length).map((c) => [c.id, glyphs(c.keys[0])]));
const NATIVE_IDS = COMMANDS.filter((command) => command.menu).map((command) => command.id);
const name = (path: string) => path.split("/").pop() ?? path;

function Icon({
  type,
}: {
  type:
    | "folder"
    | "file"
    | "sidebar"
    | "chevron"
    | "close"
    | "sun"
    | "moon"
    | "system"
    | "open"
    | "server"
    | "inspect"
    | "feedback"
    | "notes"
    | "search";
}) {
  const paths = {
    folder: "M3 6h6l2 2h10v11H3z",
    file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
    sidebar: "M3 4h18v16H3z M9 4v16",
    chevron: "m9 5 7 7-7 7",
    close: "m6 6 12 12 M18 6 6 18",
    sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.93 4.93l1.42 1.42 M17.65 17.65l1.42 1.42 M4.93 19.07l1.42-1.42 M17.65 6.35l1.42-1.42",
    moon: "M20.9 13.1A9 9 0 0 1 10.9 3.1a7 7 0 1 0 10 10Z",
    system: "M3 4h18v12H3z M8 21h8 M12 16v5",
    open: "M3 7h6l2 2h9l-3 11H3z M3 7V4h7l2 2h8v3",
    server: "M3 4h18v16H3z M3 9h18 M7 6.5h.01 M10 6.5h.01 M9 12l-3 2.5 3 2.5 M15 12l3 2.5-3 2.5",
    inspect: "M8 3H3v5 M16 3h5v5 M3 16v5h5 M8 8l5 13 2-6 6-2z",
    feedback: "M4 4h16v12H9l-5 4z M8 8h8 M8 12h5",
    search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.5 15.5 20 20",
    notes: "M4 5h2v2H4z M10 6h10 M4 11h2v2H4z M10 12h10 M4 17h2v2H4z M10 18h10",
  };
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {type === "sun" && <circle cx="12" cy="12" r="4" />}
      <path d={paths[type]} />
    </svg>
  );
}

function GitMark({ status }: { status?: GitFile["status"] | "folder" }) {
  if (!status) return null;
  const label = status === "added" ? "Git: new, not committed" : status === "modified" ? "Git: changed since the last commit" : "Git: contains changed documents";
  return <span className={`git-mark ${status}`} title={label} aria-label={label}>{status === "added" ? "A" : status === "modified" ? "M" : ""}</span>;
}

function Folder({
  path,
  level = 0,
  refresh,
  active,
  open,
  git,
  marks,
}: {
  path: string;
  level?: number;
  refresh: number;
  active: string;
  open: (path: string) => void;
  git: Map<string, GitFile["status"] | "folder">;
  marks: Map<string, DocumentKind>;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<unknown>("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    let valid = true;
    void api
      .list(path)
      .then((list) => {
        if (valid) {
          setEntries(list);
          setError("");
        }
      })
      .catch((e) => {
        if (valid) setError(e);
      });
    return () => {
      valid = false;
    };
  }, [path, refresh]);
  const toggle = (p: string) => {
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(p)) {
        next.delete(p);
        void api.collapse(p).catch(setError);
      } else next.add(p);
      return next;
    });
  };
  return (
    <ul className="tree-list">
      {entries.map((entry) => (
        <li key={entry.path}>
          <button
            className={`tree-row ${active === entry.path ? "selected" : ""}`}
            style={{ paddingLeft: 12 + level * 16 }}
            title={entry.path}
            aria-current={active === entry.path ? "page" : undefined}
            aria-expanded={
              entry.directory ? expanded.has(entry.path) : undefined
            }
            onClick={() =>
              entry.directory ? toggle(entry.path) : open(entry.path)
            }
          >
            {entry.directory ? (
              <span
                className={
                  expanded.has(entry.path) ? "chevron expanded" : "chevron"
                }
              >
                <Icon type="chevron" />
              </span>
            ) : (
              <span className="tree-indent" />
            )}
            <Icon type={entry.directory ? "folder" : "file"} />
            <span className="tree-name">{entry.name}</span>
            {marks.has(entry.path) && <Mark kind={marks.get(entry.path)!} />}
            <GitMark status={git.get(entry.path)} />
          </button>
          {entry.directory && expanded.has(entry.path) && (
            <Folder
              path={entry.path}
              level={level + 1}
              refresh={refresh}
              active={active}
              open={open}
              git={git}
              marks={marks}
            />
          )}
        </li>
      ))}
      {!!error && (
        <li className="tree-error" role="status">
          <ErrorText error={error} doing="read that folder" />
        </li>
      )}
      {!entries.length && !error && (
        <li className="tree-empty">No previewable documents</li>
      )}
    </ul>
  );
}

type Prompt = {
  title: string;
  detail: string;
  choices: string[];
  resolve: (choice: string) => void;
};
function PromptDialog({
  prompt,
  done,
}: {
  prompt: Prompt;
  done: (choice: string) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  // Focus after showModal; mount-time autofocus runs while the app is inert.
  useEffect(() => { cancel.current?.focus(); }, [prompt]);
  return (
    <Dialog title={prompt.title} onClose={() => done("Cancel")}>
      <p>{prompt.detail}</p>
      <div className="dialog-actions">
        {prompt.choices.map((choice) => (
          <button
            key={choice}
            ref={choice === "Cancel" ? cancel : undefined}
            className={choice === "Save" || choice === "Save to Notes" ? "primary" : choice === "Discard" || choice === "Remove" ? "destructive" : undefined}
            onClick={() => done(choice)}
          >
            {choice}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

export default function App() {
  const docs = useSyncExternalStore(documents.subscribe, documents.snapshot);
  const [active, setActive] = useState("");
  const tabStrip = useRef<HTMLElement>(null);
  useTabStrip(tabStrip, active, docs.length > 0, docs.map(d => d.path).join('\n'));
  useRoving(tabStrip, '.tab > button:first-child', tabStep, '[aria-current="page"]', docs.length > 0);
  const sidebarRef = useRef<HTMLElement>(null);
  const [workspace, setWorkspace] = useState("");
  // The sidebar as the person left it, and whether a narrow window closed it for them.
  const [winWidth, setWinWidth] = useState(() => innerWidth);
  const [sidebarState, setSidebarState] = useState(() => initialSidebar(innerWidth));
  const sidebar = sidebarShown(sidebarState);
  const toggleSidebar = () => setSidebarState(sidebarToggled);
  useEffect(() => {
    const resized = () => { setWinWidth(innerWidth); setSidebarState(state => sidebarResized(state, innerWidth)); };
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, []);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  useRoving(sidebarRef, '.tree-row', treeStep, '[aria-current="page"], .selected', sidebar);
  const [width, setWidth] = useState(240);
  const [refresh, setRefresh] = useState(0);
  const [messages, setMessages] = useState<Queued[]>([]);
  const messageId = useRef(0);
  const [prompt, setPrompt] = useState<Prompt>();
  const [compare, setCompare] = useState<{ path: string; kind: "conflict" | "review"; disk: Snapshot; opened?: string } | null>(null);
  const [quick, setQuick] = useState<false | "names" | "contents">(false);
  const [tool, setTool] = useState<"compare" | "links" | "shortcuts">();
  const [sessionDialog, setSessionDialog] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const initializedRef = useRef(false);
  const drainRef = useRef(() => {});
  const [locked, setLocked] = useState(false);
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [updateNotice, setUpdateNotice] = useState("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const checkingUpdateRef = useRef(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [reviewEditingId, setReviewEditingId] = useState<string>();
  const requests = useMemo(() => new Requests(api), []);
  const requestHistory = useSyncExternalStore(requests.subscribe, requests.snapshot);
  const feedbackAttempt = requestHistory.find(item => item.context.id === feedback?.id);
  const feedbackAck = feedbackAttempt?.ack;
  const unsentFeedback = !!feedback && !feedbackAttempt && (!!reviewEditingId || hasContent(feedback));
  // Opening the composer and hiding it with nothing in it leaves no request behind.
  const requestBegun = !!feedbackAttempt || unsentFeedback;
  // The button opens the request in hand, so its mark and name describe that one, not the most urgent in history.
  const requestMark = buttonMark(feedbackAttempt, unsentFeedback);
  const documentMarks = useMemo(() => {
    const map = new Map<string, DocumentKind>();
    for (const d of docs) { const kind = documentKind(d); if (kind) map.set(d.path, kind); }
    return map;
  }, [docs]);
  const settledRequests = requestHistory.filter(item => item.ack?.status === 'settled').map(item => item.context.id).join(',');
  // Pi's finish counts as read once the composer is open on that request.
  useEffect(() => { if (feedbackOpen && feedbackAttempt) requests.markSeen(feedbackAttempt.context.id); }, [feedbackOpen, feedbackAttempt, requests]);
  useEffect(() => {
    const timer = setInterval(requests.poll, 1500);
    return () => clearInterval(timer);
  }, [requests]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const feedbackRef = useRef<FeedbackCloseState>({ message: null, attempted: false });
  feedbackRef.current = { message: feedback, editingId: reviewEditingId, attempted: !!feedbackAttempt };
  const [reviewAttachmentId, setReviewAttachmentId] = useState<string>();
  useEffect(() => {
    if (dropsWhenHidden(feedback, { open: feedbackOpen, attempted: !!feedbackAttempt, editingNote: !!reviewEditingId })) { setFeedback(null); setCandidate(null); }
  }, [feedback, feedbackOpen, feedbackAttempt, reviewEditingId]);
  const reviews = useMemo(() => new ReviewNotes(api), []);
  const reviewState = useSyncExternalStore(reviews.subscribe, reviews.snapshot);
  useEffect(() => { void reviews.load(); }, [reviews]);
  const [candidate, setCandidate] = useState<FeedbackMessage | null>(null);
  const [feedbackAnchor, setFeedbackAnchor] = useState<SelectionRect>();
  const [reveal, setReveal] = useState(0);
  const [jump, setJump] = useState<Jump>();
  const jumps = useRef(0);
  const [sidebarView, setSidebarView] = useState<"files" | "outline" | "changed" | "requests">("files");
  const [gitFiles, setGitFiles] = useState<GitFile[]>([]);
  const [changeNav, setChangeNav] = useState({ index: 0, nonce: 0 });
  const [changesUnmapped, setChangesUnmapped] = useState(false);
  const [reverted, setReverted] = useState<{ path: string; before: string; after: string }>();
  // Narrows the marks to one request; the document's own baseline stays underneath.
  const [requestScope, setRequestScope] = useState<{ path: string; before: Snapshot }>();
  const [find, setFind] = useState({ open: false, query: "", index: 0, nonce: 0, focus: 0 });
  const [findCount, setFindCount] = useState(0);
  const [barSelected, setBarSelected] = useState<BarKind>();
  const barBefore = useRef<BarKind[]>([]);
  const [walk, setWalk] = useState<Walk>();
  const walkRef = useRef(walk);
  walkRef.current = walk;
  const [editing, setEditing] = useState(false);
  // Edit chosen from Source: the mode change below returns to reading unless this is set.
  const editEntry = useRef(new EditEntry());
  const [selection, setSelection] = useState<SelectionContext | null>(null);
  const selectionSnapshot = useRef<FeedbackMessage | null>(null);
  const [previewRefresh, setPreviewRefresh] = useState(0);
  const [targetRefresh, setTargetRefresh] = useState(0);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetError, setTargetError] = useState<unknown>('');
  const [targets, setTargets] = useState<AgentTarget[]>([]);
  const [targetId, setTargetId] = useState("");
  const targetChosen = useRef(false);
  const [serverUrl, setServerUrl] = useState("");
  const [serverDialog, setServerDialog] = useState(false);
  const [recovery, setRecovery] = useState<RecoveryStatus>({ enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 });
  const [recoveryStored, setRecoveryStored] = useState(false);
  // Asked of Rust each time the dialog opens or recovery changes, since an unreadable file shows up nowhere else.
  const checkStored = () => { void api.recoveryStored().then(setRecoveryStored).catch(() => setRecoveryStored(false)); };
  useEffect(() => { if (sessionDialog) checkStored(); }, [sessionDialog]);
  // The old theme key stored the resolved OS color, not an explicit preference.
  const [theme, setTheme] = useState(() =>
    themePreference(localStorage.getItem("themePreference")),
  );
  const [systemDark, setSystemDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [size, setSize] = useState(() =>
    savedFontSize(localStorage.getItem("fontSize")),
  );
  const [uiFont, setUiFont] = useState(() =>
    interfaceFont(localStorage.getItem("interfaceFont")),
  );
  const [fullWidth, setFullWidth] = useState(() => savedFullWidth(localStorage.getItem(READING_WIDTH_KEY)));
  // The Show switches change only what is drawn; `shown` is read where each one applies.
  const [shown, setShown] = useState(readShown);
  // The Requests tab's note about this session shows the first time the tab opens, and not again until the app restarts.
  const requestsNoted = useRef(false);
  const noteRequests = useCallback(() => { requestsNoted.current = true; }, []);
  const [palette, setPalette] = useState(false);
  // Where focus was when the palette opened: it comes back there, and Undo and Redo act on it.
  const paletteFrom = useRef<Element | null>(null);
  const resolved = resolvedTheme(theme, systemDark);
  const dark = !isLightTheme(resolved);
  const changeSize = (delta: number) =>
    setSize((current) => fontSize(current + delta));
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const quitting = useRef(false);
  const modalBusy = useRef(false);
  const history = useRef<EditorHistory | null>(null);
  const push = useCallback((message: Message) => setMessages(old => [...old.slice(-19), { ...message, id: ++messageId.current }]), []);
  // A failure: a sentence, what to do next, and the system's text under Details.
  const report = useCallback((e: unknown, doing?: string) => push(explainError(e, doing)), [push]);
  // Something that happened, not something that failed.
  const say = useCallback((text: string, next?: string) => push(notice(text, next)), [push]);
  const journal = useMemo(() => new RecoveryWriter(api.storeSession, report), [report]);
  const baselines = useMemo(() => new Baselines(documents, api, report), [report]);
  useEffect(() => { baselines.sync(); }, [baselines, docs]);
  const checkUpdates = useCallback(async (manual = false) => {
    if (checkingUpdateRef.current || quitting.current || !initializedRef.current) return;
    checkingUpdateRef.current = true;
    setCheckingUpdate(true);
    if (manual) setUpdateNotice("Checking for updates…");
    try {
      const available = await api.checkUpdate();
      setUpdate(available);
      if (available) setUpdateNotice(`Sidelit ${available.version} is available.`);
      else setUpdateNotice(manual ? "Sidelit is up to date." : "");
    } catch (e) {
      if (manual) { setUpdateNotice(""); report(e, "check for updates"); }
    } finally {
      checkingUpdateRef.current = false;
      setCheckingUpdate(false);
    }
  }, [report]);
  useEffect(() => {
    if (!initialized) return;
    void checkUpdates();
    const timer = setInterval(() => void checkUpdates(), 24 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [initialized, checkUpdates]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const doc = docs.find((d) => d.path === active);
  const column = (feedback && feedbackOpen) || (reviewOpen && !locked)
    ? columnWidth(winWidth, sidebar ? width + 1 : 0, feedback && feedbackOpen ? 420 : 480) : undefined;
  const reason = doc?.reason;
  const mode = doc?.mode;
  // A conflict comparison needs the disk version a refused save or a refresh found. When the disk is
  // back at the version the draft started from there is none, so the comparison closes.
  const staleCompare = !!compare && compare.path === active && !!doc && comparisonStale(compare.kind, doc);
  const comparison = compare?.path === active && !staleCompare ? compare : null;
  const returned = staleCompare && !!compare && !!doc && compare.opened !== undefined && returnedToBaseline(compare.opened, doc);
  useEffect(() => {
    if (!staleCompare) return;
    setCompare(null);
    if (returned) say("The file on disk matches the version your draft started from.", "Your draft is unchanged.");
  }, [staleCompare, returned, say]);
  const scope = requestScope?.path === doc?.path ? requestScope : undefined;
  const reviewBase = scope?.before ?? doc?.review;
  const changeSet = useMemo(() => reviewBase ? computeChanges(reviewBase.text, doc!.text, doc!.format) : undefined, [reviewBase?.text, doc?.text, doc?.format]);
  const findable = doc?.format === "markdown" && mode === "rendered" && !comparison && !serverUrl;
  const outline = useMemo(() => doc && !serverUrl && sidebarView === "outline" ? headings(doc.text, doc.format) : [], [doc?.text, doc?.format, serverUrl, sidebarView]);
  const gitMarks = useMemo(() => {
    const marks = new Map<string, GitFile["status"] | "folder">();
    for (const file of gitFiles) {
      marks.set(file.path, file.status);
      for (let at = file.path.lastIndexOf("/"); at > workspace.length; at = file.path.lastIndexOf("/", at - 1)) marks.set(file.path.slice(0, at), "folder");
    }
    return marks;
  }, [gitFiles, workspace]);
  const feedbackDoc = feedback?.document.path ? docs.find(d => d.path === feedback.document.path) : undefined;
  const feedbackDraft = useMemo(() => feedbackDoc && dirty(feedbackDoc) ? draftChanges(feedbackDoc.disk.text, feedbackDoc.text, feedbackDoc.format) : undefined, [feedbackDoc?.disk.text, feedbackDoc?.text, feedbackDoc?.format]);
  const projectRoot = (!doc || !workspace || doc.path.startsWith(workspace + '/') ? workspace : '') || doc?.path.split("/").slice(0, -1).join("/") || undefined;
  const captureFeedback = (selection: SelectionContext, intent: FeedbackIntent): FeedbackMessage => {
    const document = serverUrl
      ? { url: selection.pageUrl ?? serverUrl, format: "url" as const }
      : doc
        ? { path: doc.path, format: doc.format, revision: doc.revision, diskHash: doc.disk.hash, unsaved: dirty(doc) }
        : { format: "url" as const, url: serverUrl };
    return {
      id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + "-" + String(Math.random()),
      source: "sidelit",
      projectRoot,
      document: { ...document, capturedAt: new Date().toISOString() },
      selection: { ...feedbackSelection(selection), anchorText: selection.anchorText },
      instruction: "",
      intent,
    };
  };
  const captureSelection = (selected: SelectionContext | null) => {
    selectionSnapshot.current = selected ? captureFeedback(selected, 'edit') : null;
    if (selected && feedbackAttempt) setFeedbackOpen(false);
    setSelection(selected);
  };
  const openFeedback = (selected: SelectionContext, intent: FeedbackIntent = 'edit') => {
    const next = selected === selection && selectionSnapshot.current
      ? { ...selectionSnapshot.current, intent } : captureFeedback(selected, intent);
    const opened = selectRequest(feedback, next, !!feedbackAttempt);
    if (opened.feedback !== feedback) { setFeedback(opened.feedback); setFeedbackAnchor(selected.rect); setReviewEditingId(undefined); }
    setCandidate(opened.candidate);
    setFeedbackOpen(true);
    setReviewOpen(false);
    setReviewAttachmentId(undefined);
    setInspect(false);
    setSelection(null);
  };
  const resumeFeedback = () => {
    if (!feedback) { openFeedback(selection ?? { type: 'document', text: '' }); return; }
    setFeedbackOpen(true); setReviewOpen(false); setReviewAttachmentId(undefined); setInspect(false); setSelection(null);
  };
  const dismissFeedback = () => { setFeedbackOpen(false); setReviewAttachmentId(undefined); setSelection(null); setInspect(false); window.getSelection()?.removeAllRanges(); };
  const clearFeedback = () => {
    feedbackRef.current = { message: null, attempted: false };
    setFeedback(null); setCandidate(null); setReviewEditingId(undefined); dismissFeedback();
  };
  // A preview frame passes up a letter, with Command and Shift; the table says which action it is.
  const previewShortcut = (key: string) => {
    const id = Object.hasOwn(FRAME_KEYS, key) ? FRAME_KEYS[key] : undefined;
    if (id) actionRef.current(id);
  };
  useEffect(() => { setSelection(null); setInspect(false); setEditing(editEntry.current.consume(active, mode)); setFeedbackAnchor(undefined); }, [active, serverUrl, mode]);
  // A new request starts without a choice; refreshing the list for the same request keeps the person's.
  useEffect(() => { targetChosen.current = false; setTargetId(''); setTargets([]); }, [feedback?.id]);
  useEffect(() => {
    if (!feedback) return;
    let valid = true;
    setTargetsLoading(true); setTargetError('');
    void api.agentTargets(feedback.projectRoot).then((list) => {
      if (!valid) return;
      setTargets(list);
      setTargetId(current => nextTarget(current, targetChosen.current, list, rememberedTarget(targetKey(feedback.projectRoot, feedback.document.url)), feedback.projectRoot));
    }).catch(error => { if (valid) setTargetError(error); }).finally(() => { if (valid) setTargetsLoading(false); });
    return () => { valid = false; };
  }, [feedback?.id, targetRefresh]);
  const attachedFeedback = reviewState.record.notes.find(note => note.id === reviewAttachmentId)
    ?? requestHistory.find(item => item.context.id === reviewAttachmentId)?.context
    ?? (feedbackOpen || feedback?.id === reviewAttachmentId ? feedback : null);
  // The request's own document is the one on screen, so its name need not be said again.
  const feedbackHere = !!feedback && requestHere(feedback.document, { path: doc?.path, serverUrl: serverUrl || undefined });
  const attachedHere = attachedFeedback && (serverUrl ? !!attachedFeedback.document.url && new URL(attachedFeedback.document.url).origin === new URL(serverUrl).origin : attachedFeedback.document.path === doc?.path);
  const attachment = useMemo(() => attachedHere && attachedFeedback ? { ...attachedFeedback.selection, pageUrl: attachedFeedback.document.url } : undefined, [attachedHere, attachedFeedback?.selection, attachedFeedback?.document.url]);
  const isFeedbackStale = (message: FeedbackMessage) => {
    const current = message.document.path ? documents.get(message.document.path) : undefined;
    return reviews.restored(message.id) || (!!message.document.path && (!current || message.document.revision !== current.revision || message.document.diskHash !== current.disk.hash));
  };
  const feedbackStale = !!feedback && isFeedbackStale(feedback);
  const revealFeedback = (message: FeedbackMessage) => {
    if (message.document.url) setServerUrl(message.document.url);
    else if (message.document.path && documents.get(message.document.path)) { setServerUrl(''); setActive(message.document.path); documents.setMode(message.document.path, 'rendered'); }
    else { say('The document is closed.', 'Reopen it to reveal the selection.'); return; }
    setCompare(null); setReviewAttachmentId(message.id);
    setReveal(value => value + 1); setFeedbackOpen(false); setReviewOpen(false);
  };
  const ask = (title: string, detail: string, choices: string[]) =>
    new Promise<string>((resolve) => {
      // An approval prompt must not sit over the palette, and Cancel must not return to it.
      setPalette(false);
      setPrompt({ title, detail, choices, resolve });
    });
  const root = async (path: string) => {
    await api.workspace(path);
    workspaceRef.current = path;
    setWorkspace(path);
    setSidebarState(sidebarOpened);
  };
  const open = useCallback(async (path: string, source = false) => {
    const file = await api.open(path);
    documents.open(file, source ? "source" : "rendered");
    if (source) documents.setMode(file.path, "source");
    setActive(file.path);
    setServerUrl('');
    setCompare(null);
    if (!workspaceRef.current) await root(file.parent);
  }, []);
  const pointTo = useCallback((path: string, target: Pick<Jump, "text" | "heading">) => {
    setJump({ nonce: ++jumps.current, path, ...target });
  }, []);
  const pickHeading = (heading: Heading) => { if (doc) pointTo(doc.path, { heading: { index: heading.index, line: heading.line } }); };
  const jumpMissed = useCallback((missed: Jump) => { if (missed.text) say(`Could not find “${missed.text}” in ${name(missed.path)}.`); }, [say]);
  const goToChange = useCallback((index: number) => {
    setChangeNav(old => ({ index, nonce: old.nonce + 1 }));
  }, []);
  useEffect(() => { setChangeNav({ index: 0, nonce: 0 }); setReverted(undefined); }, [active, reviewBase?.hash]);
  useEffect(() => { setFind(old => ({ ...old, index: 0 })); setFindCount(0); }, [active]);
  useEffect(() => {
    const count = changeSet?.changes.length ?? 0;
    if (changeNav.index >= count && count) setChangeNav(old => ({ ...old, index: count - 1 }));
    // Nothing left to review, such as after reverting the only change or an agent undoing its edit.
    if (doc && changeSet && !count && !reverted) {
      if (scope) setRequestScope(undefined);
      else if (doc.review) documents.update(doc.path, { review: undefined, reviewFrom: undefined, reviewLabel: undefined });
    }
  }, [changeSet]);
  const stepChange = (delta: number) => {
    const count = changeSet?.changes.length;
    if (!count || !doc) return;
    const next = stepIndex(changeNav.index, delta, count, 1);
    if (next === undefined) return;
    // An HTML page has no marks to step through, so changes are shown in its source.
    if (doc.format === "html" && doc.mode === "rendered") documents.setMode(doc.path, "source");
    goToChange(next);
  };
  const revertCurrent = () => {
    const change = changeSet?.changes[changeNav.index];
    if (!doc || !change) return;
    const after = revertChange(doc.text, change);
    setReverted({ path: doc.path, before: doc.text, after });
    documents.edit(doc.path, after);
  };
  const openFromRequest = async (id: string, path: string) => {
    await open(path);
    const before = await api.requestBaseline(id, path);
    const opened = documents.get(path);
    setRequestScope(undefined);
    if (!before) say('No before-version is available for this document in this request.', 'Showing all unreviewed changes.');
    if (before && opened && before.text !== opened.text) {
      if (!opened.review) documents.update(path, { review: before, reviewFrom: "disk" });
      setRequestScope({ path, before });
    }
    setFeedbackOpen(false); setReviewOpen(false);
    goToChange(0);
  };
  const stepFind = (delta: number) => {
    // Previous and Next are off for a single match, and so are their keys.
    const next = stepIndex(find.index, delta, findCount);
    if (next !== undefined) setFind(old => ({ ...old, index: next, nonce: old.nonce + 1 }));
  };
  const closeFind = () => { setFind(old => ({ ...old, open: false })); (document.querySelector(".ProseMirror") as HTMLElement | null)?.focus(); };
  const goToStop = useCallback(async (stop: WalkStop) => {
    await open(stop.path, stop.source);
    // An agent often writes a file and points at it at once; look at what it wrote.
    await documents.refresh(stop.path);
    pointTo(stop.path, { text: stop.find });
  }, [open, pointTo]);
  const stepThroughWalk = (delta: number) => {
    if (!walk) return;
    const next = stepWalk(walk, delta);
    if (next.index === walk.index) return;
    setWalk(next);
    void goToStop(next.stops[next.index]).catch(report);
  };
  const refreshGit = useCallback(() => {
    const path = workspaceRef.current;
    if (!path) { setGitFiles([]); return; }
    void api.gitStatus(path).then(status => { if (workspaceRef.current === path) setGitFiles(status.files); }).catch(() => setGitFiles([]));
  }, []);
  useEffect(() => {
    const timer = setTimeout(refreshGit, 250);
    return () => clearTimeout(timer);
  }, [workspace, refresh, refreshGit, settledRequests]);
  useEffect(() => {
    // Commits and folders not on screen raise no watcher events.
    const timer = setInterval(refreshGit, 15_000);
    window.addEventListener("focus", refreshGit);
    return () => { clearInterval(timer); window.removeEventListener("focus", refreshGit); };
  }, [refreshGit]);
  const openChanged = async (path: string) => {
    await open(path);
    if (documents.get(path)?.review) return;
    const committed = await api.gitCommitted(path);
    if (committed) documents.compareWithCommit(path, committed);
  };
  const finishStartup = (enabled: boolean) => {
    if (enabled) journal.start();
    initializedRef.current = true;
    setInitialized(true);
    setSessionDialog(false);
    drainRef.current();
  };
  useEffect(() => {
    let valid = true;
    void api.recoveryStatus().then((status) => {
      if (!valid) return;
      setRecovery(status);
      if (status.available) setSessionDialog(true);
      else finishStartup(status.enabled);
    }).catch((e) => { if (valid) { report(e); finishStartup(false); } });
    return () => { valid = false; void journal.stop(); };
  }, [journal, report]);
  useEffect(() => {
    if (initialized && !quitting.current) journal.queue(sessionSnapshot(documents, workspace, active));
  }, [docs, workspace, active, initialized, journal]);
  const changeRecovery = async (enabled: boolean) => {
    await journal.stop();
    try {
      const status = await api.setRecovery(enabled);
      setRecovery(status);
      checkStored();
      if (enabled) {
        journal.start();
        await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current));
      }
      if (!initializedRef.current) finishStartup(enabled);
    } catch (e) {
      if (recovery.enabled && initializedRef.current) journal.start();
      throw e;
    }
  };
  const restore = async () => {
    const session = await api.restoreSession();
    if (!session) return;
    for (const saved of session.documents) documents.restore(saved);
    if (session.workspace) await root(session.workspace).catch(report);
    setActive(session.active ?? documents.docs.at(-1)?.path ?? "");
    await Promise.all(documents.docs.map((d) => documents.refresh(d.path)));
    finishStartup(recovery.enabled);
  };
  useEffect(() => {
    let stopped = false;
    const off: (() => void)[] = [];
    let requests = Promise.resolve();
    const drain = () => {
      if (!initializedRef.current) return;
      requests = requests
        .then(async () => {
          for (const request of await api.ready()) {
            if (stopped) return;
            try {
              if (request.directory) await root(request.path);
              else {
                if (isWalk(request)) {
                  const next = extendWalk(walkRef.current, request);
                  walkRef.current = next.walk;
                  setWalk(next.walk);
                  if (next.go) await goToStop(next.walk.stops[next.walk.index]);
                  continue;
                }
                await open(request.path, request.source);
                if (request.stops.length || request.anchor) await documents.refresh(request.path);
                if (request.stops[0]) pointTo(request.path, { text: request.stops[0].find });
                if (request.anchor) {
                  const opened = documents.get(request.path);
                  const heading = opened && headingForAnchor(headings(opened.text, opened.format), request.anchor);
                  if (heading) pointTo(request.path, { heading: { index: heading.index, line: heading.line } });
                  else say(`There is no heading for #${request.anchor} in ${name(request.path)}.`);
                }
              }
            } catch (e) {
              report(e);
            }
          }
        })
        .catch(report);
    };
    void (async () => {
      off.push(await listen("open-requests", drain));
      off.push(
        await listen("disk-changed", () => {
          setRefresh((n) => n + 1);
          for (const d of documents.docs) void documents.refresh(d.path);
        }),
      );
      off.push(
        await listen<string>("service-error", (event) => report(event.payload, "finish that")),
      );
      if (stopped) off.forEach((fn) => fn());
      else { drainRef.current = drain; drain(); }
    })().catch(report);
    return () => {
      stopped = true;
      drainRef.current = () => {};
      off.forEach((fn) => fn());
    };
  }, [open, report, pointTo, goToStop]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved;
    // Only a variable changes: no editor is remounted and no text is written.
    document.documentElement.dataset.interfaceFont = uiFont;
    document.documentElement.dataset.readingWidth = readingWidthName(fullWidth);
    document.documentElement.style.setProperty(
      "--document-font-size",
      `${size}px`,
    );
  }, [resolved, size, uiFont, fullWidth]);
  useEffect(() => {
    localStorage.setItem("themePreference", theme);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem("fontSize", String(size));
  }, [size]);
  useEffect(() => {
    localStorage.setItem(READING_WIDTH_KEY, String(fullWidth));
  }, [fullWidth]);
  useEffect(() => {
    localStorage.setItem("interfaceFont", uiFont);
  }, [uiFont]);
  useEffect(() => { writeShown(shown); }, [shown]);
  const save = async (d = doc) => {
    if (!d) return false;
    try {
      const reviewed = comparison?.kind === "conflict" && comparison.path === d.path ? comparison.disk : undefined;
      const saved = await documents.save(d.path, reviewed);
      if (saved && reviewed) setCompare(null);
      return saved;
    } catch (e) {
      report(e);
      return false;
    }
  };
  const chooseClose = (d: Document) => {
    setActive(d.path);
    setCompare(null);
    return ask(`Save changes to ${name(d.path)}?`,
      "Your unsaved changes will be lost if you discard this draft.", ["Discard", "Cancel", "Save"]);
  };
  const chooseRequest = (leaving: string) => (note: FeedbackMessage, editing: boolean) => ask(
    `${editing ? 'Save note changes' : 'Save this unsent request'} before ${leaving}?`,
    `${name(note.document.path ?? note.document.url ?? 'Document')}: ${editing ? 'your unsaved note changes' : 'this request'} will be lost if you discard. Save to Notes keeps it on this computer without sending to Pi.`,
    ['Discard', 'Cancel', 'Save to Notes'],
  );
  const close = async (d: Document) => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    setLocked(true);
    try {
      // A request drafted about this document is lost with its tab unless the person keeps it.
      const about = feedbackAbout(() => feedbackRef.current, d.path);
      const requestApproval = await approveFeedbackClose(about, reviews, chooseRequest('closing this tab'));
      if (!requestApproval) return;
      if (!feedbackApprovalCurrent(about(), requestApproval, reviews)) throw new Problem("The request changed during confirmation. Try closing again.");
      const approval = await approveClose(documents, d.path, chooseClose);
      if (!approval) return;
      if (!approvalsCurrent(documents, [approval])) throw new Problem("The draft changed. Try closing again.");
      if (!feedbackApprovalCurrent(about(), requestApproval, reviews)) throw new Problem("The request changed during confirmation. Try closing again.");
      // Only an unsent draft goes with its tab; a request already sent keeps its status.
      if (requestApproval.state.message && !requestApproval.state.attempted) clearFeedback();
      documents.remove(d.path);
      sourceModule?.disposeSource(d.path);
      forgetPreviewPosition(d.path);
      requestAnimationFrame(() => { if (!documents.get(d.path)) disposeRich(d.path); });
      setActive((current) => current === d.path ? documents.docs.at(-1)?.path ?? "" : current);
      setCompare(null);
      await api.close(d.path);
      await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current));
    } catch (e) { report(e); }
    finally { modalBusy.current = false; setLocked(false); }
  };
  const quit = async (updateVersion?: string) => {
    if (!initializedRef.current) { await api.quit(); return; }
    if (quitting.current || modalBusy.current) return;
    quitting.current = true;
    setLocked(true);
    setQuick(false);
    setPalette(false);
    setSessionDialog(false);
    let exiting = false;
    try {
      if (reviews.snapshot().busy) throw new Problem('Wait for review notes to finish saving or sending before quitting.');
      let requestApproval = await approveFeedbackClose(() => feedbackRef.current, reviews, chooseRequest(updateVersion ? 'restarting' : 'quitting'));
      if (!requestApproval) return;
      if (!feedbackApprovalCurrent(feedbackRef.current, requestApproval, reviews)) throw new Problem('The request changed during Quit. Try again.');
      if (requestApproval.savedNote) {
        clearFeedback();
        requestApproval = { ...requestApproval, state: feedbackRef.current };
      }
      const approvals: CloseApproval[] = [];
      for (const path of documents.docs.map((d) => d.path)) {
        const approval = await approveClose(documents, path, chooseClose);
        if (!approval) return;
        approvals.push(approval);
      }
      if (!approvalsCurrent(documents, approvals, true)) throw new Problem("The session changed during Quit. Try again.");
      await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current, approvals));
      if (!approvalsCurrent(documents, approvals, true)) throw new Problem("The session changed during Quit. Try again.");
      await baselines.flush();
      if (reviews.snapshot().busy) throw new Problem('Notes changed during Quit. Try again.');
      if (!feedbackApprovalCurrent(feedbackRef.current, requestApproval, reviews)) throw new Problem('The request changed during Quit. Try again.');
      if (updateVersion) {
        setInstallingUpdate(true);
        await api.installUpdate(updateVersion);
      } else await api.quit();
      exiting = true;
    } catch (e) { report(e); }
    finally {
      if (!exiting) {
        quitting.current = false;
        setLocked(false);
        setInstallingUpdate(false);
        journal.queue(sessionSnapshot(documents, workspaceRef.current, activeRef.current));
      }
    }
  };
  const quitRef = useRef(quit);
  quitRef.current = quit;
  const surface: Surface = { dialog: !!(prompt || quick || palette || tool || sessionDialog || serverDialog), panel: feedbackOpen || reviewOpen, busy: locked || !initialized };
  const historyFacts = (dialog: boolean): HistoryFacts => ({
    doc: !!doc, serverUrl: !!serverUrl, format: doc?.format, mode: doc?.mode, editing, comparison: comparison?.kind, notes: reviewOpen, dialog,
  });
  const actionRef = useRef((action: string) => {});
  actionRef.current = (action) => {
    if (action === "quit") { void quit(); return; }
    if (action === "undo" || action === "redo") {
      if (locked || !initialized) return;
      const focused = document.activeElement;
      const target = historyTarget(focused, historyFacts(surface.dialog));
      if (target.kind === "field" && focused) {
        // WebKit history is document-wide; a field must not undo another editor.
        const fieldOnly = (event: Event) => { if (event.target !== focused) event.preventDefault(); };
        document.addEventListener("beforeinput", fieldOnly, true);
        try { document.execCommand(action); }
        finally { document.removeEventListener("beforeinput", fieldOnly, true); }
      } else if (target.kind === "document") history.current?.(action);
      return;
    }
    // The two palette-only entries are preferences like the switches: they work behind a panel.
    if ((action === SHOW_EVERYTHING || action === SHOW_LESS) && !locked && initialized) { setShown(allShown(action === SHOW_EVERYTHING)); return; }
    // One check for a key and a menu item: no dialog, no lock, and no request panel for what it does not serve.
    if (surfaceBlocks(action, surface)) return;
    // The menu greys these out, but a key or a late event can still arrive.
    if (whyOff(action, facts)) return;
    if (action === "new") void newFile();
    if (action === "save-as") void copy(false);
    if (action === "palette") { paletteFrom.current = document.activeElement; setPalette(true); }
    if (action === "quick") setQuick("names");
    if (action === "search") setQuick("contents");
    if (action === "session") setSessionDialog(true);
    if (action === "updates") void checkUpdates(true);
    if (action === "close" && doc) void close(doc);
    if (action === "save") void save();
    if (action === "open" || action === "folder")
      void api.choose(action === "folder").catch(report);
    if (action === "compare") setTool("compare");
    if (action === "links") setTool("links");
    if (action === "shortcuts") setTool("shortcuts");
    if (action === "server") setServerDialog(true);
    if (action === "notes") { dismissFeedback(); setReviewOpen(value => !value); }
    if (action === "request") resumeFeedback();
    // The toolbar button also puts the panels away; the key and the menu only toggle, so a request being typed stays.
    if (action === "inspect") setInspect(value => !value);
    if (action === "refresh") { setPreviewRefresh(value => value + 1); if (doc) void documents.refresh(doc.path); }
    if (action === "sidebar") toggleSidebar();
    if (action === "mode-read") showRead();
    if (action === "mode-edit") showEdit();
    if (action === "mode-source") showSource();
    if (action === "mode-toggle") toggleMode();
    if (action === "find") openFind();
    if (action === "find-next" || action === "find-prev") { setBarSelected("find"); stepFind(action === "find-next" ? 1 : -1); }
    if (action === "change-next" || action === "change-prev") { setBarSelected("changes"); stepChange(action === "change-next" ? 1 : -1); }
    if (action === "stop-next" || action === "stop-prev") { setBarSelected("walk"); stepThroughWalk(action === "stop-next" ? 1 : -1); }
    // The same setters as the old Actions menu: nothing here touches an editor or a document.
    if (action.startsWith("theme-")) setTheme(themePreference(action.slice(6)));
    if (action.startsWith("font-")) setUiFont(interfaceFont(action.slice(5)));
    if (action === "size-up") changeSize(1);
    if (action === "size-down") changeSize(-1);
    if (action === "size-reset") setSize(DEFAULT_FONT_SIZE);
    if (action === "full-width") setFullWidth(value => !value);
    const name = switchOf(action);
    if (name) setShown(old => ({ ...old, [name]: !old[name] }));
  };
  useEffect(() => {
    const quitEvent = listen("request-quit", () => void quitRef.current());
    const menuEvent = listen<string>("menu-action", (event) =>
      actionRef.current(event.payload),
    );
    return () => {
      void quitEvent.then((fn) => fn());
      void menuEvent.then((fn) => fn());
    };
  }, []);
  const reload = async () => {
    if (!doc || modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      if (
        dirty(doc) &&
        (await ask(
          "Discard this draft and reload?",
          "Reload replaces your unsaved draft with the current disk version. Use Save Copy to keep it first.",
          ["Cancel", "Discard and Reload"],
        )) !== "Discard and Reload"
      )
        return;
      await documents.refresh(doc.path, true);
      setCompare(null);
    } catch (e) {
      report(e);
    } finally {
      modalBusy.current = false;
    }
  };
  const newFile = async () => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const file = await api.copy(null, "");
      if (!file) return;
      documents.open(file);
      setActive(file.path);
      setCompare(null);
      if (!workspaceRef.current) await root(file.parent);
    } catch (e) { report(e); }
    finally { modalBusy.current = false; }
  };
  const exportNotes = async (notes: FeedbackMessage[]) => {
    if (modalBusy.current || quitting.current || !notes.length) return;
    modalBusy.current = true;
    try {
      const file = await api.copy(null, notesMarkdown(notes), "Notes.md");
      if (!file) return;
      documents.open(file);
      setActive(file.path);
      setCompare(null);
      setReviewOpen(false);
    } catch (e) { report(e); }
    finally { modalBusy.current = false; }
  };
  const copy = async (resolveConflict: boolean) => {
    if (!doc || modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const file = await api.copy(doc.path, doc.text);
      if (!file) return;
      documents.open(file, doc.mode);
      setActive(file.path);
      setCompare(null);
      if (resolveConflict) {
        if (documents.get(doc.path)?.revision === doc.revision)
          await documents.refresh(doc.path, true);
        else say("Copy saved.", "The original draft has newer edits and was kept.");
      }
    } catch (e) {
      report(e);
    } finally {
      modalBusy.current = false;
    }
  };
  // Read, from the button or the key. The fidelity gate can keep the file in Source;
  // then nothing changed, and an open comparison stays.
  const showRead = () => {
    if (!doc || reason) return;
    if (mode === "rendered") setEditing(false);
    else {
      documents.setMode(doc.path, "rendered");
      if (!readApplies(documents.get(doc.path)?.mode)) return;
    }
    if (closesComparison("read", comparison?.kind)) setCompare(null);
  };
  const showEdit = () => {
    if (!doc) return;
    if (mode === "rendered") setEditing(true);
    else {
      editEntry.current.arm(doc.path);
      documents.setMode(doc.path, "rendered");
      // The fidelity gate can keep the file in Source; the request ends there.
      if (documents.get(doc.path)?.mode !== "rendered") editEntry.current.disarm();
    }
    if (closesComparison("edit", comparison?.kind)) setCompare(null);
  };
  const showSource = () => {
    if (!doc) return;
    documents.setMode(doc.path, "source");
    setCompare(null);
  };
  // Source has Monaco's own Find; a preview's frame handles its own keys.
  const openFind = () => {
    const picked = selection?.type === "text" && selection.text.length <= 200 && !selection.text.includes("\n") ? selection.text.trim() : "";
    setBarSelected("find");
    setFind(old => ({ ...old, open: true, query: picked || old.query, index: 0, nonce: old.nonce + 1, focus: old.focus + 1 }));
  };
  const toggleMode = () => {
    if (!doc) return;
    if (mode === "source") showRead();
    else { documents.setMode(doc.path, "source"); setCompare(null); }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A key that confirms or moves within an input method's candidates is not a command.
      if (e.isComposing || e.keyCode === 229) return;
      const command = commandFor(e);
      // Undo and Redo go to the active editor, not to WebKit's undo manager.
      if (command?.id === "undo" || command?.id === "redo") {
        e.preventDefault();
        e.stopPropagation();
        actionRef.current(command.id);
        return;
      }
      // An open menu takes its own Escape: it closes and gives focus back, and the panel stays.
      if (e.key === "Escape" && !prompt && !quick && !palette && !tool && !sessionDialog && !serverDialog && !(e.target as Element | null)?.closest?.('.menu-popup, .menu-trigger[aria-expanded="true"]')) {
        if (reviewOpen) { e.preventDefault(); setReviewOpen(false); return; }
        if (feedbackOpen || reviewAttachmentId || inspect || selection) { e.preventDefault(); dismissFeedback(); return; }
        if (find.open && findable) { e.preventDefault(); closeFind(); return; }
      }
      // Every other key is a row of the shortcut table; the menu item runs the same action.
      if (!command || surfaceBlocks(command.id, surface)) return;
      // A key that does not apply here is left to the editor (Find in Source, ⌘G in a preview).
      if (command.soft && whyOff(command.id, facts)) return;
      e.preventDefault();
      e.stopPropagation();
      actionRef.current(command.id);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const resize = (e: React.PointerEvent) => {
    const start = e.clientX;
    const initial = width;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (event: PointerEvent) =>
      setWidth(Math.max(170, Math.min(440, initial + event.clientX - start)));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  // What the bar above the document can show, and which of them its Previous and Next step.
  const changesShown = !!(doc && reviewBase && changeSet && !doc.pending && !comparison && !serverUrl);
  const findShown = !!(find.open && findable);
  const barActive: BarKind[] = [...(walk ? ["walk" as const] : []), ...(changesShown ? ["changes" as const] : []), ...(findShown ? ["find" as const] : [])];
  const barKind = pickKind(barActive, barSelected);
  // What applies right now. The toolbar's reasons and the native menu's greyed items both come from this.
  const facts: Facts = {
    doc: !!doc, serverUrl: !!serverUrl, format: doc?.format, reason, findable: !!findable, findOpen: find.open,
    walk: !!walk, findCount, walkAt: walk ? { index: walk.index, length: walk.stops.length } : undefined, mode, changesShown, size, checkingUpdate, target: !!(doc || serverUrl || feedback),
  };
  // Opening a comparison from a menu leaves focus on a page that is no longer there: move it to the comparison's first control.
  const reviewing = comparison?.kind === "review";
  useEffect(() => {
    if (!reviewing) return;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body || !at.isConnected) document.querySelector<HTMLElement>(".comparison-help button")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewing]);
  const shownMode = shownChoice(mode, editing, comparison?.kind);
  // No folder, document, or server page: every sidebar view would be empty, so the sidebar offers only a folder.
  const nothingOpen = !workspace && !doc && !serverUrl;
  const native = JSON.stringify(menuState(NATIVE_IDS, facts, { theme, font: uiFont, sidebar, mode: shownMode === "source" ? "source" : "rendered", editing: shownMode === "edit", inspecting: inspect, fullWidth, shown }, surface));
  // The menu bar is native and only mirrors the window. If the call fails the menu keeps its last state.
  useEffect(() => { void api.setMenuState(JSON.parse(native)).catch(() => {}); }, [native]);
  useEffect(() => {
    const next = selectOnArrival(barBefore.current, barActive, barSelected);
    barBefore.current = barActive;
    if (next !== barSelected) setBarSelected(next);
  }, [barActive.join()]);
  // With the Changes bar up, the note about the last change to the text rides in its row, not in a footer of its own.
  const noticeInBar = !!doc && !serverUrl && barKind === "changes" && !!doc.notice && doc.notice !== "Saved";
  const changesParts = changesShown && changeSet ? changesBar({
    notice: noticeInBar ? doc!.notice : undefined,
    changes: changeSet.changes, index: changeNav.index, source: scope ? "request" : doc!.reviewFrom, label: doc!.reviewLabel,
    onShowAll: scope && doc!.review && doc!.review.text !== scope.before.text ? () => setRequestScope(undefined) : undefined,
    unmapped: changesUnmapped && doc!.format === "markdown" && mode === "rendered",
    canUndo: reverted?.path === doc!.path && reverted.after === doc!.text,
    onGo: (index) => { if (doc!.format === "html" && mode === "rendered") documents.setMode(doc!.path, "source"); goToChange(index); },
    onRevert: revertCurrent,
    onUndo: () => { if (reverted) { documents.edit(doc!.path, reverted.before); setReverted(undefined); } },
    onCompare: () => setCompare({ path: doc!.path, kind: "review", disk: reviewBase!, opened: doc!.disk.hash }),
    onDone: () => { setReverted(undefined); setRequestScope(undefined); documents.update(doc!.path, { review: undefined, reviewFrom: undefined, reviewLabel: undefined }); },
  }) : undefined;
  const walkParts = walk ? walkBar({ walk, onStep: stepThroughWalk, onDone: () => setWalk(undefined) }) : undefined;
  const findParts = findShown ? findBar({ query: find.query, count: findCount, index: find.index, focus: find.focus,
    onQuery: query => setFind(old => ({ ...old, query, index: 0, nonce: old.nonce + 1 })), onStep: stepFind, onClose: closeFind }) : undefined;
  const barParts = barKind === "changes" ? changesParts : barKind === "walk" ? walkParts : barKind === "find" ? findParts : undefined;
  // A note about the page in front of the person, in the status bar. It has no action.
  const statusNotes = !doc || comparison || serverUrl ? [] : [
    ...(mode === "rendered" && /^(---|\+\+\+)[ \t]*\r?\n/.test(doc.text) ? ["Frontmatter is kept unchanged. Use Source to edit metadata."] : []),
    ...(reason ? [`${reason} No content has been removed.`] : []),
  ];
  // Save is the one primary action when there is something to save. A conflict
  // makes Compare primary until it is open; a no-op save stays safe.
  const saveButton = doc ? saveState(doc, comparison?.kind === "conflict") : undefined;
  // The Save button leaves when its save finishes. Focus it held goes to the active tab, not to the page.
  const savedFromButton = useRef(false);
  const bar = toolbarItems({
    doc: !!doc, serverUrl: !!serverUrl, request: !!feedback, format: doc?.format, inspecting: inspect,
    notes: reviewState.record.notes.length, notesError: !!reviewState.error, notesOpen: reviewOpen, saveLabel: saveButton?.label,
  }, shown);
  useEffect(() => {
    if (bar.save || !savedFromButton.current) return;
    savedFromButton.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(".tab.active > button")?.focus();
  }, [bar.save]);
  const status = statusBar({
    doc: !!doc, serverUrl: !!serverUrl, kind: doc ? documentKind(doc) : undefined, notice: noticeInBar ? "" : doc?.notice ?? "", update: !!updateNotice,
    notes: statusNotes.length, crlf: !!doc?.text.includes("\r\n"),
  }, shown);
  // The bars that arrive and go sit below the document, so nothing above them moves.
  const conflictShown = !!(doc && doc.pending && !serverUrl && documentKind(doc));
  const stack = barStack({ conflict: conflictShown, document: !!(barKind && barParts), footer: status.visible });
  const conflictBar = conflictShown && doc ? (
    <ConflictBar kind={documentKind(doc)!} error={doc.pending!.error} comparing={!!comparison} canCompare={!!doc.pending!.snapshot}
      onCompare={() => setCompare(comparison ? null : doc.pending?.snapshot ? { path: doc.path, kind: "conflict", disk: doc.pending.snapshot, opened: doc.disk.hash } : null)}
      onReload={() => void reload()} onCopy={() => void copy(true)} />
  ) : null;
  const documentBar = barKind && barParts
    ? <DocumentBar active={barActive} selected={barKind} onSelect={setBarSelected} step={barParts.step} body={barParts.body} actions={barParts.actions} />
    : null;
  const footerBar = status.visible ? (
    <footer className="statusbar" role="region" aria-label="Status">
        {status.path && <span className="status-path" title={serverUrl || doc?.path}>{serverUrl || doc?.path}</span>}
        <span className="status-notices">
          {updateNotice && <span className="status-notice" role="status">
            <span className="status-text" title={updateNotice}>{updateNotice}</span>
            {update && <button disabled={checkingUpdate} title={checkingUpdate ? "Wait for the update check to finish" : undefined} onClick={() => void quit(update.version)}>Install & Restart</button>}
            <button onClick={() => setUpdateNotice("")}>Dismiss</button>
          </span>}
          {statusNotes.map(note => <span key={note} className="status-text" title={note}>{note}</span>)}
        </span>
        {status.state !== "none" && <span className="status-state" role="status">
          {status.state === "server" ? 'Development server' : status.state === "mark" && doc
            ? <Mark kind={documentMarks.get(doc.path)!} word large />
            : status.state === "notice" ? doc?.notice : "All changes saved"}
        </span>}
        {status.encoding && doc && <span className={"status-encoding" + (doc.text.includes("\r\n") ? " is-crlf" : "")}>{doc.text.includes("\r\n") ? "CRLF" : "LF"} · UTF-8</span>}
      </footer>
  ) : null;
  return (
    <div className="app" inert={locked || !initialized}>
      <header className="toolbar">
        <button
          className={'icon-button sidebar-toggle' + (sidebar ? ' is-open' : '')}
          title={`Toggle sidebar${hint("sidebar")}`}
          aria-label="Toggle sidebar"
          aria-expanded={sidebar}
          onClick={toggleSidebar}
        >
          <Icon type="sidebar" />
        </button>
        {bar.openFile && <button className="toolbar-action" aria-label="Open File" onClick={() => void api.choose(false).catch(report)} title={`Open File${hint("open")}`}>
          <Icon type="open" /><span>Open File</span>
        </button>}
        {bar.devServer && <button className="toolbar-action" aria-label="Dev Server" onClick={() => setServerDialog(true)} title="Connect to a running local development server">
          <Icon type="server" /><span>Dev Server</span>
        </button>}
        {bar.request && <button className={'toolbar-action feedback-button' + (selection || feedback ? ' tool-active' : '')} data-state={requestMark ?? 'none'} aria-label={requestMark ? `Request. ${MARKS[requestMark].word}` : 'Request'} aria-expanded={feedbackOpen} onClick={resumeFeedback} title={unsentFeedback ? `Resume unsent draft${hint('request')}. Kept until app exit.` : requestBegun ? `View request and delivery status${hint('request')}` : selection ? `Request about the selection${hint('request')}` : `Request about this document${hint('request')}`}>
          <Icon type="feedback" /><span>Request</span><span className="mark-slot">{requestMark && <Mark kind={requestMark} />}</span>
        </button>}
        {bar.notes && <button className="toolbar-action" aria-label={`Notes (${reviewState.record.notes.length})`} aria-expanded={reviewOpen} title={`Saved notes${hint("notes")}`} onClick={() => { dismissFeedback(); setReviewOpen(value => !value); }}>
          <Icon type="notes" /><span>Notes{reviewState.record.notes.length ? ` (${reviewState.record.notes.length})` : ''}{reviewState.error ? ' · error' : ''}</span>
        </button>}
        {bar.inspect && <button className={'toolbar-action' + (inspect ? ' tool-active' : '')} aria-label="Inspect" aria-pressed={inspect} onClick={() => { setFeedbackOpen(false); setReviewOpen(false); setInspect((value) => !value); }} title={`Inspect an element${hint("inspect")}`}>
          <Icon type="inspect" /><span>Inspect</span>
        </button>}
        <div className="toolbar-space" />
        {/* Items that come and go sit after the steady ones, so none of them moves another. */}
        {bar.save && (
          <Btn
            className={"save-button" + (saveButton?.kind === "primary" ? " primary" : saveButton?.kind === "standard" ? " standard" : "")}
            // Held exactly when the key and the menu item are: behind a dialog, a request, or Notes.
            why={saveWhy(!!doc?.saving, saveButton?.title, surface)}
            onFocus={() => { savedFromButton.current = true; }}
            onBlur={() => { savedFromButton.current = false; }}
            onClick={() => void save()}
            title={saveButton?.title}
          >
            {saveButton?.label}
          </Btn>
        )}
        <button className="palette-field" aria-label="Search commands" title={`Search commands${hint("palette")}`} onClick={() => actionRef.current("palette")}>
          <Icon type="search" /><span className="palette-field-text">Search commands</span><kbd>{COMMAND_KEY.palette}</kbd>
        </button>
        {doc && !serverUrl && (
          <div className="mode-switch" role="group" aria-label="Read, Edit, or Source">
            <Btn
              aria-pressed={shownMode === "read"}
              why={whyOff("mode-read", facts)}
              title={`Read the rendered page${hint("mode-read")}`}
              onClick={showRead}
            >
              Read
            </Btn>
            <Btn
              aria-pressed={shownMode === "edit"}
              why={whyOff("mode-edit", facts)}
              title={`Edit the rendered page${hint("mode-edit")}`}
              onClick={showEdit}
            >
              Edit
            </Btn>
            <button
              aria-pressed={shownMode === "source"}
              title={`Edit the source${hint("mode-source")}`}
              onClick={showSource}
            >
              Source
            </button>
          </div>
        )}
        {serverUrl && <button className="server-close" onClick={() => setServerUrl("")}>Close server preview</button>}
      </header>
      <div className="layout">
        {sidebar && (
          <>
            <aside
              ref={sidebarRef}
              className="sidebar"
              style={{ width }}
              aria-label="Document sidebar"
            >
              <div className="workspace-heading">
                <Icon type="folder" />
                <span title={workspace}>
                  {workspace ? name(workspace) : "No folder open"}
                </span>
              </div>
              {!nothingOpen && <div className="sidebar-views" role="group" aria-label="Sidebar view">
                <button aria-pressed={sidebarView === "files"} onClick={() => setSidebarView("files")}>Files</button>
                <button aria-pressed={sidebarView === "outline"} onClick={() => setSidebarView("outline")}>Outline</button>
                <button aria-pressed={sidebarView === "changed"} onClick={() => setSidebarView("changed")}>Changed{gitFiles.length ? ` ${gitFiles.length}` : ""}</button>
                {requestHistory.length > 0 && <button className="views-late" title="Requests" aria-pressed={sidebarView === "requests"} onClick={() => setSidebarView("requests")}>Requests</button>}
              </div>}
              {nothingOpen ? null : sidebarView === "requests" && requestHistory.length > 0 ? (
                <RequestsPanel store={requests} path={doc?.path} url={serverUrl || undefined} details={shown["request-details"]}
                  note={!requestsNoted.current} onNoted={noteRequests}
                  onInspect={() => { setFeedbackOpen(false); setReviewOpen(false); }} onError={report}
                  onReveal={revealFeedback} onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)} />
              ) : sidebarView === "outline" ? (
                doc && !serverUrl ? <Outline items={outline} onPick={pickHeading} /> : <div className="tree-empty">Open a document to see its headings</div>
              ) : sidebarView === "changed" ? (
                gitFiles.length ? <ul className="tree-list">
                  {gitFiles.map((file) => <li key={file.path}>
                    <button className={`tree-row ${active === file.path ? "selected" : ""}`} title={file.path} onClick={() => void openChanged(file.path).catch(report)}>
                      <Icon type="file" />
                      <span className="tree-name">{workspace && file.path.startsWith(workspace + "/") ? file.path.slice(workspace.length + 1) : name(file.path)}</span>
                      <GitMark status={file.status} />
                    </button>
                  </li>)}
                </ul> : <div className="tree-empty">No documents changed since the last commit</div>
              ) : workspace ? (
                <Folder
                  key={workspace}
                  path={workspace}
                  refresh={refresh}
                  active={active}
                  open={(p) => void open(p).catch(report)}
                  git={gitMarks}
                  marks={documentMarks}
                />
              ) : (
                <div className="sidebar-empty">
                  <button onClick={() => void api.choose(true).catch(report)}>
                    Open Folder…
                  </button>
                </div>
              )}
            </aside>
            <div
              className="resize-handle"
              role="separator"
              aria-label="Sidebar width"
              aria-orientation="vertical"
              aria-valuemin={170}
              aria-valuemax={440}
              aria-valuenow={width}
              tabIndex={0}
              onPointerDown={resize}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  setWidth(
                    Math.max(
                      170,
                      Math.min(
                        440,
                        width + (e.key === "ArrowRight" ? 10 : -10),
                      ),
                    ),
                  );
                }
              }}
            />
          </>
        )}
        <main className="main">
          {docs.length > 0 && (
            <nav className="tabs" aria-label="Open documents" ref={tabStrip}>
              {docs.map((d) => (
                <div
                  className={`tab ${d.path === active ? "active" : ""}`}
                  key={d.path}
                >
                  <button
                    title={d.path}
                    aria-current={d.path === active ? "page" : undefined}
                    // The tab strip is one Tab stop; the close button is reached with Delete or Backspace here.
                    onKeyDown={(e) => {
                      if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) { e.preventDefault(); void close(d); }
                    }}
                    onClick={() => {
                      setActive(d.path);
                      setServerUrl('');
                      setCompare(null);
                    }}
                  >
                    <Icon type="file" />
                    <span>{name(d.path)}</span>
                    {documentMarks.has(d.path) && <Mark kind={documentMarks.get(d.path)!} />}
                  </button>
                  <button
                    className="tab-close"
                    tabIndex={-1}
                    title={`Close ${name(d.path)}`}
                    aria-label={`Close ${name(d.path)}`}
                    onClick={() => void close(d)}
                  >
                    <Icon type="close" />
                  </button>
                </div>
              ))}
            </nav>
          )}
          {doc ? (
            <>
              {comparison ? (
                <>
                  <div className="comparison-help">
                    <span>{comparison.kind === "conflict" ? "Edit your draft or use a change arrow to take disk text. Save Merged checks the disk again before writing." : `${scope ? "The version when you sent this request" : doc.reviewFrom === "commit" ? doc.reviewLabel ?? "The last commit" : "The version you last reviewed"} and your current text. Both panes are read only.`}</span>
                    {comparison.kind === "conflict" && doc.pending?.snapshot && doc.pending.snapshot.hash !== comparison.disk.hash && <button onClick={() => setCompare({ ...comparison, disk: doc.pending!.snapshot! })}>Refresh disk pane</button>}
                    {(comparison.kind === "review" || !documentKind(doc)) && <button onClick={() => setCompare(null)}>Back to draft</button>}
                  </div>
                  <div className="compare-labels">
                    <span>{comparison.kind === "review" ? (scope ? "When the request was sent" : doc.reviewFrom === "commit" ? doc.reviewLabel ?? "Last commit" : "Last reviewed version") : doc.pending?.error ? "Last available disk version" : "Reviewed disk version"} · read only</span>
                    <span>{comparison.kind === "review" ? "Current text · read only" : "Your draft · editable"}</span>
                  </div>
                  <Suspense
                    fallback={
                      <div className="loading">Loading comparison…</div>
                    }
                  >
                    <Source
                      key={`${doc.path}:${comparison.kind}`}
                      path={doc.path}
                      text={doc.text}
                      original={comparison.disk.text}
                      theme={resolved}
                      fontSize={size}
                      readOnly={comparison.kind === "review"}
                      history={history}
                      onChange={(text) => documents.edit(doc.path, text)}
                    />
                  </Suspense>
                </>
              ) : serverUrl ? (
                <Preview
                  key={serverUrl}
                  format="url"
                  url={serverUrl}
                  refresh={previewRefresh}
                  onDismiss={dismissFeedback}
                  onShortcut={previewShortcut}
                  inspect={inspect}
                  onText={captureSelection}
                  onElement={openFeedback}
                  attachment={attachment}
                  reveal={reveal}
                  onError={report}
                />
              ) : mode === "source" ? (
                <Suspense
                  fallback={
                    <div className="loading">Loading source editor…</div>
                  }
                >
                  <Source
                    key={doc.path}
                    path={doc.path}
                    text={doc.text}
                    theme={resolved}
                    fontSize={size}
                    history={history}
                    onChange={(text) => documents.edit(doc.path, text)}
                    onTextSelection={captureSelection}
                    changes={changeSet}
                    changeNav={changeNav}
                    jump={jump?.path === doc.path ? jump : undefined}
                    onJumpMissed={jumpMissed}
                    follow={!!walk}
                  />
                </Suspense>
              ) : doc.format === "mdx" ? (
                <div className="mdx-split">
                  <Suspense fallback={<div className="loading">Loading source editor…</div>}>
                    <Source
                      key={doc.path}
                      path={doc.path}
                      text={doc.text}
                      theme={resolved}
                      fontSize={size}
                      history={history}
                      onChange={(text) => documents.edit(doc.path, text)}
                      onTextSelection={captureSelection}
                      changes={changeSet}
                      changeNav={changeNav}
                      jump={jump?.path === doc.path ? jump : undefined}
                    />
                  </Suspense>
                  <Preview
                    key={doc.path}
                    path={doc.path}
                    source={doc.text}
                    format="mdx"
                    jump={jump?.path === doc.path ? jump : undefined}
                    onJumpMissed={jumpMissed}
                    theme={resolved}
                    fontSize={size}
                    fullWidth={fullWidth}
                    refresh={refresh + previewRefresh}
                    onDismiss={dismissFeedback}
                    onShortcut={previewShortcut}
                    inspect={inspect}
                    onText={captureSelection}
                    onElement={openFeedback}
                    attachment={attachment}
                    reveal={reveal}
                    onError={report}
                  />
                </div>
              ) : doc.format === "markdown" ? (
                <Rich
                  key={doc.path}
                  path={doc.path}
                  text={doc.text}
                  refresh={refresh + previewRefresh}
                  onChange={(text) => documents.edit(doc.path, text)}
                  onError={report}
                  history={history}
                  inspect={inspect}
                  onTextSelection={captureSelection}
                  onElementInspect={openFeedback}
                  editable={editing}
                  attachment={attachment}
                  reveal={reveal}
                  changes={changeSet}
                  changeNav={changeNav}
                  jump={jump?.path === doc.path ? jump : undefined}
                  onJumpMissed={jumpMissed}
                  onChangesUnmapped={setChangesUnmapped}
                  search={find.open ? find : undefined}
                  onSearchCount={setFindCount}
                  follow={findShown || !!walk}
                />
              ) : (
                <Preview
                  key={doc.path}
                  path={doc.path}
                  source={doc.text}
                  format="html"
                  jump={jump?.path === doc.path ? jump : undefined}
                  onJumpMissed={jumpMissed}
                  theme={resolved}
                  fontSize={size}
                  fullWidth={fullWidth}
                  refresh={refresh + previewRefresh}
                  onDismiss={dismissFeedback}
                  onShortcut={previewShortcut}
                  inspect={inspect}
                  onText={captureSelection}
                  onElement={openFeedback}
                  attachment={attachment}
                  reveal={reveal}
                  onError={report}
                />
              )}
            </>
          ) : serverUrl ? (
            <Preview
              key={serverUrl}
              format="url"
              url={serverUrl}
              refresh={previewRefresh}
              onDismiss={dismissFeedback}
              onShortcut={previewShortcut}
              inspect={inspect}
              onText={captureSelection}
              onElement={openFeedback}
              attachment={attachment}
              reveal={reveal}
              onError={report}
            />
          ) : (
            <section className="empty">
              <picture className="empty-mark" aria-hidden="true">
                <source srcSet={darkIcon} media="(prefers-color-scheme: dark)" />
                <img src={lightIcon} width="48" height="48" alt="" />
              </picture>
              <h1>Open a Markdown, HTML, or MDX document.</h1>
              <div className="empty-actions">
                <button
                  className="primary"
                  onClick={() => void api.choose(false).catch(report)}
                >
                  Open a document
                </button>
                <button onClick={() => void api.choose(true).catch(report)}>
                  Open Folder…
                </button>
                <button onClick={() => void newFile()}>New Markdown file</button>
              </div>
              <div className="cli-hint">
                Or, from your terminal<code>sidelit path/to/notes.md</code>
              </div>
            </section>
          )}
          <div className="messages-anchor">
          <MessageBar messages={messages}
            onDismiss={(id) => setMessages(old => dismissAt(old, id, 0).queue)}
            onDismissAll={() => setMessages([])} />
          </div>
          {stack.map(slot => <Fragment key={slot}>{slot === "conflict" ? conflictBar : slot === "document" ? documentBar : footerBar}</Fragment>)}
        </main>
        {/* Where the composer and Notes sit. A column beside the document when there is room; otherwise
            the slot has no box and they float over it. They are always rendered here, so crossing the
            width never remounts them. */}
        <div ref={setPanelSlot} className={"panel-slot" + (column ? " is-column" : "")} style={column ? { width: column } : undefined} />
      </div>
      {installingUpdate && <Dialog title="Installing update" onClose={() => {}}>
        <p role="status">Downloading, checking the signature, and installing. Sidelit will restart when finished.</p>
        <p>Keep Sidelit open. The download can take up to two minutes. macOS may ask for permission to replace the app.</p>
      </Dialog>}
      {serverDialog && <DevServerDialog value={serverUrl} onOpen={(url) => { setCompare(null); setServerUrl(url); setServerDialog(false); }} onClose={() => setServerDialog(false)} />}
      {panelSlot && feedback && createPortal(<FeedbackComposer
        column={!!column}
        key={feedback.id}
        context={feedback}
        open={feedbackOpen}
        anchor={attachedHere ? feedbackAnchor : undefined}
        stale={feedbackStale}
        candidate={candidate}
        onReplace={() => { if (candidate) { setFeedback({ ...candidate, intent: feedback.intent, instruction: feedback.instruction }); setCandidate(null); setFeedbackAnchor(undefined); } }}
        onChange={change => setFeedback(value => value ? { ...value, ...change } : value)}
        onReveal={() => revealFeedback(feedback)}
        savedNote={!!reviewEditingId}
        details={shown["request-details"]}
        here={feedbackHere}
        pathInStatus={status.path}
        collectionBusy={!reviewState.ready || reviewState.busy}
        draft={feedbackDraft}
        onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)}
        onCollect={async (includeDraft) => {
          await reviews.save({ ...feedback, id: reviewEditingId ?? feedback.id, document: { ...feedback.document, unsavedChanges: includeDraft ? feedbackDraft?.text : undefined } });
          const edited = !!reviewEditingId;
          clearFeedback();
          if (edited) setReviewOpen(true);
        }}
        onDiscard={() => { const edited = !!reviewEditingId; clearFeedback(); if (edited) setReviewOpen(true); }}
        targets={targets}
        targetId={targetId}
        loading={targetsLoading}
        targetError={targetError}
        onRefreshTargets={() => setTargetRefresh(value => value + 1)}
        onTarget={id => { targetChosen.current = true; setTargetId(id); rememberTarget(targetKey(feedback.projectRoot, feedback.document.url), id); }}
        requests={requests}
        onClose={dismissFeedback}
      />, panelSlot)}
      {panelSlot && createPortal(<ReviewPanel store={reviews} details={shown["request-details"]} open={reviewOpen && !locked} onClose={() => setReviewOpen(false)} isStale={isFeedbackStale}
        onExport={(notes) => void exportNotes(notes)}
        onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)}
        confirm={async (title, detail) => (await ask(title, detail, ['Cancel', 'Remove'])) === 'Remove'}
        onReveal={revealFeedback} onEdit={note => {
          if (feedback && reviewEditingId === note.id) { setReviewOpen(false); setFeedbackOpen(true); return; }
          if (feedback) { say('Finish or discard the current request before editing a saved note.'); return; }
          setFeedback(structuredClone(note)); setReviewEditingId(note.id); setCandidate(null); setReviewAttachmentId(undefined);
          setFeedbackAnchor(undefined); setReviewOpen(false); setFeedbackOpen(true);
        }} />, panelSlot)}
      {selection && !feedbackOpen && !reviewOpen && !prompt && <SelectionActions selection={selection} onAction={intent => openFeedback(selection, intent)} />}
      {palette && <CommandPalette entries={buildEntries((id) => whyOff(id, { ...facts, historyReason: (() => { const t = historyTarget(paletteFrom.current, historyFacts(false)); return t.kind === "none" ? t.reason : undefined; })() }) ?? blockedReason(id, { ...surface, dialog: false }), shown)}
        run={(id) => { setPalette(false); setTimeout(() => actionRef.current(id), 0); }} close={() => setPalette(false)} />}
      {quick && <QuickOpen workspace={workspace} open={open} initialContents={quick === "contents"} close={() => setQuick(false)}
        find={async (path, text) => { await open(path); pointTo(path, { text }); }} />}
      {tool === "shortcuts" && <ShortcutsDialog close={() => setTool(undefined)} />}
      {tool === "compare" && doc && <CompareDialog doc={doc} close={() => setTool(undefined)} compare={async (revision) => {
        const committed = await api.gitCommitted(doc.path, revision);
        if (!committed) throw new Problem(`${name(doc.path)} is not in ${revision}.`);
        if (committed.text === documents.get(doc.path)?.text) throw new Problem(`No changes since ${revision}.`);
        if (!documents.compareWithCommit(doc.path, committed, revision)) throw new Problem("This document changed. Try again.");
        setCompare(null);
        goToChange(0);
      }} />}
      {tool === "links" && doc && <LinkCheckDialog doc={doc} close={() => setTool(undefined)}
        go={(problem) => pointTo(doc.path, { text: doc.mode === "source" ? problem.reference : problem.label || problem.reference })} />}
      {sessionDialog && <SessionDialog status={recovery} stored={recoveryStored} startup={!initialized} restore={restore}
        change={changeRecovery} close={() => setSessionDialog(false)} quit={api.quit} />}
      {prompt && (
        <PromptDialog
          prompt={prompt}
          done={(choice) => {
            const resolve = prompt.resolve;
            setPrompt(undefined);
            resolve(choice);
          }}
        />
      )}
    </div>
  );
}
