import { clipboardTitle, isClipboard } from "./clipboard-page";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Opened, type SystemFonts, type AgentTarget, type GitFile, type Snapshot, type RecoveryStatus, type AvailableUpdate, type UpdateChannel, type UpdateChannelChoice, type MachineWaiting, type RemoteStatus, type AgentSetup, type SavedUnsent, type Session } from "./api";
import { noticeWords, readNoticeSeen, readWelcomeOffered, writeNoticeSeen, writeWelcomeOffered } from "./setup-notice";
import { RECOVERY_NOTICE_WORDS, nextRecoveryNotice, readRecoveryNotice, writeRecoveryNotice, type RecoveryNotice } from "./recovery-notice";
import { NOT_TEXT, formatForPath, pdfPath } from "./formats";
import { TEXT_TOO_OLD, claudeHostOlder, isRemote, linkRefusal, machineOf, waitingKey, own, pagesNotFrom, remoteLink, remotePath, stateWords, waitingWords, whereOn } from "./remote-id";
import { Machines, notGranted, offline } from "./remote";
import RemoteDialog from "./RemoteDialog";
import MachineSwitcher, { MachineGlyph } from "./MachineSwitcher";
import MachineFiles from "./MachineFiles";
import { allWaiting, machineRows, machinesOf, switcherShown } from "./machine-list";
import type { RecoveryFooter, RemoteFooter, WaitingFooter } from "./StatusFooter";
import { changesBar } from "./ChangesBar";
import { MAX_DRAFT_BYTES, computeChanges, draftChanges, findChange, revertChange, sameChanges } from "./changes";
import { useSettled } from "./settled";
import { sizeReason } from "./fidelity";
import { ReadingTools } from "./ReadingTools";
import ReadingList, { readingRows, type Row as ReadingRow } from "./ReadingList";
import type { ReadingTarget, ReadingOrigin } from "./scorro/memory";
import { Back, inView, type Spot } from "./back";
import { Reading } from "./reading";
import { Baselines } from "./baselines";
import { findBar } from "./FindBar";
import { walkBar } from "./WalkBar";
import { useArrivals } from "./arrivals";
import { isWalk, stepWalk, type WalkStop } from "./walk";
import { headings, placeForAnchor, type Heading } from "./headings";
import type { Jump } from "./jump";
import {
  DEFAULT_FONT_SIZE,
  fontSize,
  savedFontSize,
  savedFullWidth,
  savedNotify,
  savedCaretBlink,
  CARET_KEY,
  NOTIFY_KEY,
  OPEN_SCORRO_KEY,
  readingWidthName,
  READING_WIDTH_KEY,
  readAppearance, saveAppearance, availableAppearance, appearanceChange, type Appearance,
  resolvedTheme,
  isLightTheme,
} from "./appearance";
import { fontStack, legacyFont, readFonts, saveFont, type FontChoice, type FontKey } from "./fonts";
import { dirty, comparisonStale, readAs, readOnly, returnedToBaseline, type Document } from "./documents";
import { documents } from "./open-documents";
import { checkDraft } from "./markdown-blocks";
import Contained from "./Contained";
import { annotations, type AnnotationFile } from "./annotations";
import { useReadingPreferences, papers } from "./scorro/Appearance";
import ReadingView, { prepareReadingView, rememberReadSelection } from "./ReadingView";
import DiagramView from "./DiagramView";
import { copyDiagnostics } from "./diagnostics";
import { hold, messageTexts, requestTexts } from "./held";
import { verdicts, waiter, open as reviewOpenFor, type Ended, type WaitingReview } from "./verdicts";
import { VerdictBar, VerdictNotes } from "./VerdictBar";
import { saveState } from "./save-state";
import Icon from "./Icon";
import Toolbar from "./Toolbar";
import Sidebar, { type SidebarView } from "./Sidebar";
import StatusFooter, { CHECKING_UPDATES, NIGHTLY_ON_STABLE, type SetupFooter } from "./StatusFooter";
import type { PdfFile, PdfPosition } from "./scorro/PdfReader";
import PdfTrial, { usePdfPreparation } from "./PdfTrial";
import Welcome from "./Welcome";
import Dialogs, { type Prompt } from "./Dialogs";
import { useKeyHandler } from "./key-handler";
import ConflictBar from "./ConflictBar";
import { barStack } from "./bars";
import DocumentBar, { pickKind, selectOnArrival, type BarKind } from "./DocumentBar";
import { EditEntry, closesComparison, readApplies, shownChoice } from "./mode-switch";
import { stepIndex } from "./stepping";
import { columnWidth, initialSidebar, sidebarOpened, sidebarResized, sidebarShown, sidebarToggled } from "./layout";
import { createPortal } from "react-dom";
import { Mark, Waiting, documentKind, type DocumentKind } from "./marks";
import { approveClose, approvalsCurrent, approveFeedbackClose, feedbackAbout, feedbackApprovalCurrent, type CloseApproval, type FeedbackCloseState } from "./closing";
import { RECOVERY_LEFT_ALONE, RecoveryWriter, sessionSnapshot } from "./recovery";
import { windowStore } from "./storage";
import { MACHINE_ENTRY, SHOW_EVERYTHING, SHOW_LESS, buildEntries, machineEntries } from "./command-list";
import { requestHere, sentLine } from "./request-view";
import { allShown, readShown, switchOf, writeShown } from "./shown";
import { saveWhy, statusBar, toolbarItems } from "./frame";
import type { EditorHistory } from "./history";
import { feedbackSelection, hasContent, type FeedbackMessage, type SelectionContext, type FeedbackIntent, type SelectionRect } from "./inspection";
import { EvidenceBar, useEvidence } from "./EvidenceBar";
import SelectionActions from './SelectionActions';
import Preview from "./Preview";
import FeedbackComposer from "./FeedbackComposer";
import { CLEAR_DETAIL, CLEAR_TITLE } from "./request-history";
import { Requests, buttonMark, dropsWhenHidden, mostUrgent, requestKind, selectRequest } from './requests';
import ReviewPanel from './ReviewPanel';
import { notesMarkdown, ReviewNotes } from './review';
import { listedTargets, nextTarget, rememberTarget, rememberedTarget, requestTargetKey, sessionsThere } from './agent-targets';
import { useTabStrip } from './tab-strip';
import { useRoving, tabStep, treeStep } from './roving';
import { COMMANDS, FRAME_KEYS } from './shortcuts';
import { blockedReason, historyTarget, menuState, surfaceBlocks, why as whyOff, type Facts, type HistoryFacts, type Surface } from './availability';
import { forgetPreviewPosition } from './preview-position';
import { themeRoles } from './themes';
import { Problem, explainError, notice, dismissAt, rawText, type Queued, type Message } from "./messages";
import MessageBar from "./MessageView";

// Why a Markdown document's size keeps it out of Read or Edit; other formats have no size limit here.
const sizeOff = (doc: Document, action: "read" | "edit") => doc.format === "markdown" ? sizeReason(doc.text.length, action) : undefined;

const NO_HEADINGS: Heading[] = [];
let richModule: typeof import("./Rich") | undefined;
let sourceModule: typeof import("./Source") | undefined;
// How long Quit waits for a session restore to finish before it asks about what is in the window.
const RESTORE_WAIT_MS = 10_000;
const Rich = lazy(async () => (richModule = await import("./Rich")));
const Source = lazy(async () => (sourceModule = await import("./Source")));
const NATIVE_IDS = COMMANDS.filter((command) => command.menu).map((command) => command.id);
const name = (path: string) => isClipboard(path) ? clipboardTitle(path) : path.split("/").pop() ?? path;
const readerFile = ({ path, stagedPlan }: Pick<Opened, "path" | "stagedPlan">) =>
  !stagedPlan && formatForPath(path) === "markdown";

// A tab may have a pending destination even when it was opened in the background.
// Let the workspace show Source, review controls, conflicts and directed jumps.
function readingTab(doc: Document) {
  const { arrival } = doc;
  const review = verdicts.forDocument(doc.path);
  return readerFile(doc) && (doc.mode === "rendered" || !!doc.editorPending) &&
    !doc.pending && !arrival?.source && !arrival?.find && !arrival?.walk &&
    !(review && reviewOpenFor(review));
}

interface PdfTab {
  id: string;
  file: PdfFile;
  path?: string;
  position: PdfPosition;
}

function newPdfPosition(): PdfPosition {
  return {
    page: 1,
    continuous: windowStore.getItem("pdfContinuousScrolling") !== "false",
    layoutChanged: on => windowStore.setItem("pdfContinuousScrolling", String(on)),
  };
}

function localPdf(path: string, bytes: ArrayBuffer): PdfFile {
  // PDF.js transfers this buffer. Revisit through the same native grant.
  let first: ArrayBuffer | undefined = bytes;
  return { name: name(path), size: bytes.byteLength, arrayBuffer: async () => {
    const buffer = first;
    first = undefined;
    return buffer ?? api.openPdf(path);
  } };
}

export default function App() {
  const docs = useSyncExternalStore(documents.subscribe, documents.snapshot);
  const [active, setActive] = useState("");
  const tabStrip = useRef<HTMLElement>(null);
  const [pdfTabs, setPdfTabs] = useState<PdfTab[]>([]);
  const activePdf = pdfTabs.find(tab => tab.id === active);
  const [sidebarElement, setSidebarElement] = useState<HTMLElement | null>(null);
  const [workspace, setWorkspace] = useState("");
  // The sidebar as the person left it, and whether a narrow window closed it for them.
  const [winWidth, setWinWidth] = useState(() => innerWidth);
  const [openScorro, setOpenScorro] = useState(() => windowStore.getItem(OPEN_SCORRO_KEY) !== "false");
  // A preference change must not restart the native request queue.
  const openScorroRef = useRef(openScorro);
  openScorroRef.current = openScorro;
  const readerOrigin = useRef<(() => ReadingOrigin) | null>(null);
  const pdfFind = useRef<((delta?: number) => void) | null>(null);
  const [pdfMatches, setPdfMatches] = useState<number>();
  const [macText, setMacText] = useState(false);
  const readerFind = useRef<(() => void) | null>(null);
  const readingPreferences = useReadingPreferences();
  const paper = readingPreferences[0].theme;
  const rememberPosition = useRef(readingPreferences[0].resume);
  rememberPosition.current = readingPreferences[0].resume;
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sidebarState, setSidebarState] = useState(() => initialSidebar(innerWidth));
  useEffect(() => {
    const resized = () => { setWinWidth(innerWidth); setSidebarState(state => sidebarResized(state, innerWidth)); };
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, []);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(240);
  const [refresh, setRefresh] = useState(0);
  const [messages, setMessages] = useState<Queued[]>([]);
  const messageId = useRef(0);
  const [prompt, setPrompt] = useState<Prompt>();
  const [compare, setCompare] = useState<{ path: string; kind: "conflict" | "review"; disk: Snapshot; opened?: string } | null>(null);
  const [quick, setQuick] = useState<false | "names" | "contents">(false);
  const [tool, setTool] = useState<"compare" | "links" | "shortcuts">();
  const [sessionDialog, setSessionDialog] = useState(false);
  const [settingsDialog, setSettingsDialog] = useState(false);
  const [setupDialog, setSetupDialog] = useState<"command-line" | "agents">();
  // What Set Up Agents last read, for the footer's notice when something is from an older Sidelit.
  const [agentSetup, setAgentSetup] = useState<AgentSetup>();
  const [noticeSeen, setNoticeSeen] = useState(() => readNoticeSeen());
  const [welcomeOffer, setWelcomeOffer] = useState(() => !readWelcomeOffered());
  // Whether the footer still has to say that recovery is on without the person having chosen it.
  const [recoveryNotice, setRecoveryNotice] = useState(readRecoveryNotice);
  const noteRecovery = useCallback((next: RecoveryNotice | null) => {
    if (!next) return;
    writeRecoveryNotice(next);
    setRecoveryNotice(next);
  }, []);
  // Open on Another Machine, at the machine list or, from the notice of documents waiting, at one machine.
  const [remoteDialog, setRemoteDialog] = useState<false | { at?: string }>(false);
  // A copy of a diagram's drawing, shown larger. Reader state: it is not the document and is never saved.
  const [diagram, setDiagram] = useState<{ drawing: SVGSVGElement; from: HTMLElement }>();
  // Other machines: their states, the ones remembered, and documents a replaced host no longer serves.
  const machines = useMemo(() => new Machines(windowStore), []);
  const allMachines = useSyncExternalStore(machines.subscribe, machines.snapshot);
  const [sshOnly, setSshOnly] = useState(false);
  // Pause Rex-only rows without forgetting the person's machines or their tints.
  const remote = useMemo(() => sshOnly ? {
    ...allMachines, remembered: allMachines.remembered.filter(m => allMachines.ssh.includes(m)),
  } : allMachines, [allMachines, sshOnly]);
  // The machine the sidebar lists (none for This Mac) and whether its switcher's menu is open. With one Mac and no other
  // machine there is no switcher, and this stays at This Mac.
  const [sidebarMachine, setSidebarMachine] = useState<string>();
  const [machineMenu, setMachineMenu] = useState(false);
  const switcher = switcherShown(remote);
  const shownMachine = sidebarMachine && machinesOf(remote).includes(sidebarMachine) ? sidebarMachine : undefined;
  const [initialized, setInitialized] = useState(false);
  const initializedRef = useRef(false);
  const drainRef = useRef(() => {});
  const [locked, setLocked] = useState(false);
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [updateNotice, setUpdateNotice] = useState("");
  const [checkedChannel, setCheckedChannel] = useState<UpdateChannel>();
  // The person's update channel, kept by Rust in its own saved choice (SID-108): null until it is read, and Stable
  // as the fallback, which is what no choice saved means.
  const [channelChoice, setChannelChoice] = useState<UpdateChannelChoice | null>(null);
  const channelRef = useRef<UpdateChannelChoice | null>(null);
  channelRef.current = channelChoice;
  const channelLoaded = channelChoice !== null;
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const checkingUpdateRef = useRef(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [reviewEditingId, setReviewEditingId] = useState<string>();
  // Before a request goes to an agent, a checkpoint without it is written, so a crash during delivery cannot bring it
  // back as unsent with a target to choose again (invariant 15).
  const beforeDelivery = useRef(async () => {});
  const requests = useMemo(() => new Requests({ ...api, sendFeedback: async (...args: Parameters<typeof api.sendFeedback>) => {
    await beforeDelivery.current();
    return api.sendFeedback(...args);
  }, remoteSend: async (...args: Parameters<typeof api.remoteSend>) => {
    await beforeDelivery.current();
    return api.remoteSend(...args);
  }, paneSend: async (...args: Parameters<typeof api.paneSend>) => {
    await beforeDelivery.current();
    return api.paneSend(...args);
  }, remoteClaudeSend: async (...args: Parameters<typeof api.remoteClaudeSend>) => {
    await beforeDelivery.current();
    return api.remoteClaudeSend(...args);
  }, claudeSend: async (...args: Parameters<typeof api.claudeSend>) => {
    await beforeDelivery.current();
    return api.claudeSend(...args);
  } }), []);
  // A request or note edit from a restored session, until it is back in the composer.
  const [restoredUnsent, setRestoredUnsent] = useState<SavedUnsent>();
  const requestHistory = useSyncExternalStore(requests.subscribe, requests.snapshot);
  const feedbackAttempt = requestHistory.find(item => item.context.id === feedback?.id);
  const feedbackAck = feedbackAttempt?.ack;
  const unsentFeedback = !!feedback && !feedbackAttempt && (!!reviewEditingId || hasContent(feedback));
  // Opening the composer and hiding it with nothing in it leaves no request behind.
  const requestBegun = !!feedbackAttempt || unsentFeedback;
  // The button opens the request in hand, so its mark and name describe that one, not the most urgent in history.
  const requestMark = buttonMark(feedbackAttempt, unsentFeedback);
  // A request typed into a pane says what Rex showed, and one sent to Claude Code what its hooks showed, not Pi's words.
  const requestWord = (feedbackAttempt?.target.route === "pane" || feedbackAttempt?.target.route === "claude") && requestMark && requestMark !== "draft" ? sentLine(feedbackAttempt).text : undefined;
  // The request or note edit as a checkpoint keeps it: only while unsent, and never once delivery has begun. One
  // restored and not yet back in the composer (Notes still loading) stays in the checkpoint meanwhile.
  const savedUnsent = useMemo<SavedUnsent | undefined>(() => unsentFeedback && feedback
    ? { kind: reviewEditingId ? "note" : "request", message: { ...feedback, id: reviewEditingId ?? feedback.id } } : restoredUnsent,
  [unsentFeedback, feedback, reviewEditingId, restoredUnsent]);
  const savedUnsentRef = useRef(savedUnsent);
  savedUnsentRef.current = savedUnsent;
  const restoredUnsentRef = useRef(restoredUnsent);
  restoredUnsentRef.current = restoredUnsent;
  // Requests and note edits that came back from a checkpoint: their capture is from another run, so sending one
  // needs the person's acknowledgment, as a restored note's does.
  const restoredRequests = useRef(new Set<string>());
  const documentMarks = useMemo(() => {
    const map = new Map<string, DocumentKind>();
    for (const d of docs) { const kind = documentKind(d); if (kind) map.set(d.path, kind); }
    // A document its machine no longer serves is shown as unavailable, not as a page that still follows it.
    for (const id of [...remote.lost, ...remote.older]) if (map.has(id) || docs.some(d => d.path === id)) map.set(id, "unavailable");
    return map;
  }, [docs, remote.lost, remote.older]);
  const settledRequests = requestHistory.filter(item => item.ack?.status === 'settled').map(item => item.context.id).join(',');
  // A turn's end counts as read once the composer is open on that request.
  useEffect(() => { if (feedbackOpen && feedbackAttempt) requests.markSeen(feedbackAttempt.context.id); }, [feedbackOpen, feedbackAttempt, requests]);
  useEffect(() => {
    const timer = setInterval(requests.poll, 1500);
    return () => clearInterval(timer);
  }, [requests]);
  const [reviewOpen, setReviewOpen] = useState(false);
  // Reviews an agent is waiting for, and whether their notes are open in the panel slot, with a note to focus.
  const verdictList = useSyncExternalStore(verdicts.subscribe, verdicts.snapshot);
  const [verdictNotes, setVerdictNotes] = useState<{ focus?: string }>();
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
  const [trail] = useState(() => new Back());
  const [, refreshTrail] = useReducer(n => n + 1, 0);
  const [jump, setJump] = useState<Jump>();
  const jumps = useRef(0);
  const [sidebarView, setSidebarView] = useState<SidebarView>("files");
  const [gitFiles, setGitFiles] = useState<GitFile[]>([]);
  const [changeNav, setChangeNav] = useState({ index: 0, nonce: 0 });
  const [changesUnmapped, setChangesUnmapped] = useState(false);
  const [reverted, setReverted] = useState<{ path: string; before: string; after: string }>();
  // The text an editor last reported. While the draft is that text the person is typing, so work on the
  // whole document waits for a pause (src/settled.ts).
  // The document as an editor last left it. Every change of text bumps the revision, so text another program
  // wrote, even text the same as was typed earlier, is not taken for typing.
  const typed = useRef<{ path: string; revision: number; text: string }>(undefined);
  const typeInto = (path: string, text: string) => {
    documents.edit(path, text);
    const now = documents.get(path);
    typed.current = now && { path, revision: now.revision, text: now.text };
  };
  const typingIn = (d?: Document) => !!d && typed.current?.path === d.path && typed.current.revision === d.revision && typed.current.text === d.text;
  // Narrows the marks to one request; the document's own baseline stays underneath.
  const [requestScope, setRequestScope] = useState<{ path: string; before: Snapshot }>();
  const [find, setFind] = useState({ open: false, query: "", index: 0, nonce: 0, focus: 0 });
  const [findCount, setFindCount] = useState(0);
  const [barSelected, setBarSelected] = useState<BarKind>();
  const barBefore = useRef<BarKind[]>([]);
  const [editing, setEditing] = useState(false);
  // Edit chosen from Source: the mode change below returns to reading unless this is set.
  const editEntry = useRef(new EditEntry());
  const [selection, setSelection] = useState<SelectionContext | null>(null);
  const selectionSnapshot = useRef<FeedbackMessage | null>(null);
  const [previewRefresh, setPreviewRefresh] = useState(0);
  // A remote document's images are read again when it is, not on every change on this Mac or to another document.
  const [remoteRefresh, setRemoteRefresh] = useState<Record<string, number>>({});
  const [targetRefresh, setTargetRefresh] = useState(0);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetError, setTargetError] = useState<unknown>('');
  const [targets, setTargets] = useState<AgentTarget[]>([]);
  const [targetId, setTargetId] = useState("");
  const targetIdNow = useRef(targetId);
  targetIdNow.current = targetId;
  const targetChosen = useRef(false);
  const [serverUrl, setServerUrl] = useState("");
  const [serverDialog, setServerDialog] = useState(false);
  const [recovery, setRecovery] = useState<RecoveryStatus>({ enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 });
  const [recoveryStored, setRecoveryStored] = useState(false);
  // Asked of Rust each time the dialog opens or recovery changes, since an unreadable file shows up nowhere else.
  const checkStored = () => { void api.recoveryStored().then(setRecoveryStored).catch(() => setRecoveryStored(false)); };
  useEffect(() => { if (sessionDialog) checkStored(); }, [sessionDialog]);
  // Only reads: nothing is installed until the person chooses to.
  useEffect(() => { if (initialized) api.agentSetupStatus().then(setAgentSetup, () => {}); }, [initialized]);
  const [savedAppearance, setAppearance] = useState(readAppearance);
  const appearance = availableAppearance(savedAppearance);
  // Two menu events can arrive before React draws the first choice.
  const latestAppearance = useRef(savedAppearance);
  const chooseAppearance = (change: Partial<Appearance>) => {
    const next = { ...latestAppearance.current, ...change };
    latestAppearance.current = next;
    saveAppearance(next);
    setAppearance(next);
  };
  const [systemDark, setSystemDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [size, setSize] = useState(() =>
    savedFontSize(windowStore.getItem("fontSize")),
  );
  const [fonts, setFonts] = useState(readFonts);
  const [installed, setInstalled] = useState<SystemFonts>();
  // Ask once, only when the Fonts panel or a saved family needs the list; for a saved family, after
  // startup's own requests, since Rust builds the list on the main thread.
  const [needFonts, setNeedFonts] = useState(false);
  const showFonts = useCallback(() => setNeedFonts(true), []);
  useEffect(() => {
    if (!initialized || !Object.values(fonts).some(f => typeof f.choice === "object")) return;
    const timer = setTimeout(() => setNeedFonts(true), 500);
    return () => clearTimeout(timer);
  }, [initialized]);
  useEffect(() => {
    if (needFonts) void api.systemFonts().then(setInstalled, () => setInstalled({ version: 1, families: [], fixed: [] }));
  }, [needFonts]);
  const chooseFont = useCallback((key: FontKey, choice: FontChoice) => {
    saveFont(key, choice);
    setFonts(old => ({ ...old, [key]: { ...old[key], choice } }));
  }, []);
  const uiFont = fontStack(fonts.uiFont.choice, installed?.families);
  const readingFont = fontStack(fonts.readingFont.choice, installed?.families);
  const codeFont = fontStack(fonts.codeFont.choice, installed?.fixed, true);
  const [fullWidth, setFullWidth] = useState(() => savedFullWidth(windowStore.getItem(READING_WIDTH_KEY)));
  const [notify, setNotify] = useState(() => savedNotify(windowStore.getItem(NOTIFY_KEY)));
  const [pdf, setPdf] = useState<{ file: PdfFile; key: number; position: PdfPosition }>();
  const pdfVisit = useRef(0);
  const pdfPicker = useRef<HTMLInputElement>(null);
  const pdfPreparation = usePdfPreparation();
  const choosePdf = () => {
    if (openScorroRef.current) { void api.choosePdf().catch(report); return; }
    const picker = pdfPicker.current;
    if (!picker) return;
    picker.addEventListener("cancel", pdfPreparation.cancel, { once: true });
    pdfPreparation.prepare();
    picker.click();
  };
  // Whether the editors' caret blinks (Settings → Appearance, SID-109); off, both draw it solid.
  const [caretBlink, setCaretBlink] = useState(() => savedCaretBlink(windowStore.getItem(CARET_KEY)));
  // The Show switches change only what is drawn; `shown` is read where each one applies.
  const [shown, setShown] = useState(readShown);
  // The Requests tab's note about this session shows the first time the tab opens, and not again until the app restarts.
  const requestsNoted = useRef(false);
  const noteRequests = useCallback(() => { requestsNoted.current = true; }, []);
  // Undo and Redo target the original focus. Typing into the palette can replace the Read selection before Scorro opens.
  type ReadSelection = ReturnType<typeof rememberReadSelection>;
  type FromPalette = { focus: Element | null; restore: ReadSelection };
  const [palette, setPalette] = useState<FromPalette | false>(false);
  const [scorroSession, setScorroSession] = useState<{ inline: boolean; path: string; restore: ReadSelection; file: AnnotationFile; target?: ReadingTarget; key: number }>();
  const readerVisit = useRef(0);
  const startScorro = useCallback((path: string, restore: ReadSelection, target?: ReadingTarget) => {
    const inline = openScorroRef.current;
    if (inline) documents.enterReader(path);
    const session = { inline, path, restore, file: annotations.open(path), target, key: ++readerVisit.current };
    setScorroSession(old => old?.path === path ? { ...session, restore: old.restore } : session);
  }, []);
  const scorroPath = scorroSession?.path;
  const inReader = !!scorroSession?.inline && scorroPath === active && !serverUrl;
  const home = openScorro && !active && !serverUrl;
  useEffect(() => {
    // Use a Home frame to load just the reader module for a later open.
    // Keep parser workers and document access tied to a real open.
    if (import.meta.env.SIDELIT_PLATFORM !== "darwin" || !initialized || !home || activePdf) return;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (memory !== undefined && memory <= 4) return;
    const frame = requestAnimationFrame(() => {
      if (!document.hidden) prepareReadingView();
    });
    return () => cancelAnimationFrame(frame);
  }, [initialized, home, activePdf]);
  const readingWindow = inReader || home || (!!activePdf && !serverUrl);
  // Keep the opening order when alternating between text and PDF documents.
  const tabOrder = useRef(new Map<string, number>());
  const tabs = [...docs, ...pdfTabs];
  const tabId = (tab: typeof tabs[number]) => "id" in tab ? tab.id : tab.path;
  const rank = (tab: typeof tabs[number]) => tabOrder.current.get(tabId(tab)) ?? tabOrder.current.size;
  tabs.sort((a, b) => rank(a) - rank(b));
  useLayoutEffect(() => { tabOrder.current = new Map(tabs.map((tab, i) => [tabId(tab), i])); }, [docs, pdfTabs]);
  const showTabs = tabs.length > (readingWindow || (openScorro && !serverUrl) ? 1 : 0);
  useTabStrip(tabStrip, active, showTabs, tabs.map(tabId).join("\n"));
  useRoving(tabStrip, '.tab > button:first-child', tabStep, '[aria-current="page"]', showTabs);
  const sidebar = readingWindow ? libraryOpen : sidebarShown(sidebarState);
  const toggleSidebar = () => {
    if (readingWindow) setLibraryOpen(value => !value);
    else setSidebarState(sidebarToggled);
  };
  useRoving(sidebarElement, '.tree-row, .reading-resume, .reading-forget', treeStep, '[aria-current="page"], .selected', sidebar);
  const closeScorro = useCallback(() => {
    readerVisit.current++;
    setScorroSession(undefined);
  }, []);
  const resolved = resolvedTheme(appearance, systemDark);
  const dark = !isLightTheme(resolved);
  const changeSize = (delta: number) =>
    setSize((current) => fontSize(current + delta));
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const quitting = useRef(false);
  const modalBusy = useRef(false);
  const history = useRef<EditorHistory | null>(null);
  const editLink = useRef<(() => boolean) | null>(null);
  const push = useCallback((message: Message) => setMessages(old => [...old.slice(-19), { ...message, id: ++messageId.current }]), []);
  // A failure: a sentence, what to do next, and the system's text under Details.
  const report = useCallback((e: unknown, doing?: string) => push(explainError(e, doing)), [push]);
  // Something that happened, not something that failed.
  const say = useCallback((text: string, next?: string) => push(notice(text, next)), [push]);
  const reading = useMemo(() => new Reading(api, say, path => documents.get(path)?.disk), [say]);
  const places = useSyncExternalStore(reading.subscribe, reading.snapshot);
  // Forgetting a row here never dismisses a host's handoff for another Mac.
  const [hiddenWaiting, setHiddenWaiting] = useState(new Set<string>());
  const waitingPlaces = useMemo(() => allWaiting(remote.waiting, machinesOf(remote), remote.away), [remote]);
  const visibleWaiting = waitingPlaces.filter(w => !hiddenWaiting.has(waitingKey(w.machine, w.entry.id)));
  const hideWaiting = (path?: string) => {
    const hidden = new Set<string>();
    for (const { machine, entry } of waitingPlaces) {
      const key = waitingKey(machine, entry.id);
      if (!path || path === entry.path || hiddenWaiting.has(key)) hidden.add(key);
    }
    setHiddenWaiting(hidden);
  };
  const journal = useMemo(() => new RecoveryWriter(api.storeSession, report), [report]);
  // A failed write is reported and does not stop the request: recovery must never keep a person from sending.
  beforeDelivery.current = () => journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current)).catch(report);
  requests.tell = { report, say };
  // Read once at startup; what it holds is shown as from before the restart.
  useEffect(() => { void requests.load(); }, [requests]);
  const baselines = useMemo(() => new Baselines(documents, api, report,
    (path) => say(`Marks a newer Sidelit saved for ${path.split("/").pop()} were left alone: this version cannot read them.`)), [report, say]);
  useEffect(() => { baselines.sync(); }, [baselines, docs]);
  // Rust keeps the channel choice in its own saved file; the window reads it and sends back only its word. A file
  // this Sidelit cannot read leaves the choice where it was: Stable is checked, and the error is said.
  useEffect(() => {
    let valid = true;
    api.getUpdateChannel()
      .then((choice) => { if (valid) setChannelChoice(choice); })
      .catch((e) => { if (valid) { setChannelChoice({ channel: "stable", newer: null, nightly: false }); report(e, "read the update channel"); } });
    return () => { valid = false; };
  }, [report]);
  const chooseChannel = useCallback(async (channel: UpdateChannel) => {
    try { setChannelChoice(await api.setUpdateChannel(channel)); }
    catch (e) { report(e, "save the update channel"); }
  }, [report]);
  const checkUpdates = useCallback(async (manual = false) => {
    if (checkingUpdateRef.current || quitting.current || !initializedRef.current) return;
    checkingUpdateRef.current = true;
    setCheckingUpdate(true);
    if (manual) setUpdateNotice(CHECKING_UPDATES);
    try {
      const choice = channelRef.current;
      setCheckedChannel(choice?.channel ?? "stable");
      const available = await api.checkUpdate(choice?.channel ?? "stable");
      setUpdate(available);
      if (available) setUpdateNotice(`Sidelit ${available.version} is available.`);
      else if (manual) {
        // A nightly build is newer than Stable's latest until the next release, so "up to date" would be wrong.
        setUpdateNotice(choice && choice.channel === "stable" && choice.nightly ? NIGHTLY_ON_STABLE : "Sidelit is up to date.");
      } else setUpdateNotice("");
      return available;
    } catch (e) {
      if (manual) { setUpdateNotice(""); report(e, "check for updates"); }
    } finally {
      checkingUpdateRef.current = false;
      setCheckingUpdate(false);
    }
  }, [report]);
  useEffect(() => {
    if (!initialized || !channelLoaded) return;
    void checkUpdates();
    const timer = setInterval(() => void checkUpdates(), 24 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [initialized, channelLoaded, checkUpdates]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const doc = docs.find((d) => d.path === active);
  // The sidebar follows the document: activating a tab from arthur shows arthur, and one from this Mac shows This Mac.
  const activePath = doc?.path;
  const clipboard = isClipboard(activePath);
  useEffect(() => { if (activePath && !isClipboard(activePath)) setSidebarMachine(machineOf(activePath)); }, [activePath]);
  // The machine the document on screen lives on, when it is on another machine. It is read only there.
  const docMachine = serverUrl ? undefined : (isRemote(doc?.path) ? machineOf(doc.path) ?? "another machine" : undefined);
  // Whether a request about it can go to Pi on that machine: the host there can pass one, and a Pi session there has
  // its folder as the project. Asked again when the document or its connection changes, on focus, and now and then.
  const [remoteAgents, setRemoteAgents] = useState<{ path: string; ready: boolean; why?: string; install?: boolean }>();
  // Never asked for a code or other text file there: no request goes about one.
  const remotePath_ = docMachine && doc && doc.format !== "text" ? doc.path : undefined;
  const remoteConnected = !!docMachine && remote.states[docMachine]?.state === "connected";
  useEffect(() => {
    if (!remotePath_ || !remoteConnected) { setRemoteAgents(undefined); return; }
    let live = true;
    const machine = machineOf(remotePath_)!;
    // Claude Code there through its hook counts too, whatever Pi's lookup said: why Pi could not be asked never
    // stands in the way of a session there that can take the request.
    const check = () => void Promise.allSettled([api.remoteAgentTargets(remotePath_), api.remoteClaudeTargets(remotePath_)]).then(
      ([pi, claude]) => { if (live) setRemoteAgents({ path: remotePath_, ...sessionsThere(machine, pi, claude) }); });
    check();
    const timer = setInterval(check, 20_000);
    addEventListener("focus", check);
    return () => { live = false; clearInterval(timer); removeEventListener("focus", check); };
  }, [remotePath_, remoteConnected, targetRefresh]);
  // Claude Code or Codex in a Rex pane on that machine whose folder holds the document can take a request too. Rex is
  // asked when the document or its connection changes, on focus, and on Refresh, not on a timer: listing panes runs
  // several rex commands on that machine.
  const [remotePanes, setRemotePanes] = useState<{ path: string; ready: boolean }>();
  useEffect(() => {
    if (!remotePath_ || !remoteConnected) { setRemotePanes(undefined); return; }
    let live = true;
    const check = () => void api.paneTargets(remotePath_).then(
      (list) => { if (live) setRemotePanes({ path: remotePath_, ready: list.some((t) => t.connected) }); },
      () => { if (live) setRemotePanes({ path: remotePath_, ready: false }); });
    check();
    addEventListener("focus", check);
    return () => { live = false; removeEventListener("focus", check); };
  }, [remotePath_, remoteConnected, targetRefresh]);
  const panesThere = !!remotePanes && remotePanes.path === remotePath_ && remotePanes.ready;
  const remoteAgent = remoteAgents && remoteAgents.path === remotePath_ ? remoteAgents : undefined;
  // A request about the document on screen can go to a session on its machine, or to an agent in a Rex pane there.
  const remoteReady = !!remoteAgent?.ready || panesThere;
  // Why not, while it cannot.
  const remoteRequestWhy = !docMachine || remoteReady ? undefined
    : doc?.format === "text" ? NOT_TEXT
    : !remoteConnected ? `Not connected to ${docMachine}` : remoteAgent?.why ?? `Looking for a session on ${docMachine}…`;
  // The review of the document on screen, waiting or just ended.
  const verdict = doc && !serverUrl ? verdictList.find((r) => r.path === doc.path) : undefined;
  const verdictNotesOpen = !!(verdictNotes && verdict && !locked);
  const column =(feedback && feedbackOpen) || (reviewOpen && !locked) || verdictNotesOpen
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
  // Over the size limit in Source, marks and the outline read lines: no Markdown parse after each pause in typing.
  const docAs = doc && readAs(doc);
  const changeText = scope ? doc?.disk.text : doc?.text;
  const excludedDraft = !!(scope && doc && dirty(doc));
  const changes = useSettled(doc && !doc.editorPending && reviewBase ? [doc.path, docAs, reviewBase.text] : undefined, changeText ?? "", !scope && typingIn(doc),
    (text) => computeChanges(reviewBase!.text, text, docAs!));
  const changeSet = changes.value;
  const changesNow = () => {
    const live = doc && documents.get(doc.path);
    return live && changes.now(scope ? live.disk.text : live.text);
  };
  const richMarkdown = doc?.format === "markdown" && mode === "rendered" && !comparison && !serverUrl;
  const outlined = useSettled(doc && !doc.editorPending && !serverUrl && sidebarView === "outline" ? [doc.path, docAs] : undefined, doc?.text ?? "", typingIn(doc),
    (text) => headings(text, docAs!));
  const outline = outlined.value ?? NO_HEADINGS;
  const gitMarks = useMemo(() => {
    const marks = new Map<string, GitFile["status"] | "folder">();
    for (const file of gitFiles) {
      marks.set(file.path, file.status);
      for (let at = file.path.lastIndexOf("/"); at > workspace.length; at = file.path.lastIndexOf("/", at - 1)) marks.set(file.path.slice(0, at), "folder");
    }
    return marks;
  }, [gitFiles, workspace]);
  const feedbackDoc = feedback?.document.path ? docs.find(d => d.path === feedback.document.path) : undefined;
  const feedbackAs = feedbackDoc && readAs(feedbackDoc);
  const draft = useSettled(feedbackDoc ? [feedbackDoc.path, feedbackAs, feedbackDoc.disk.text] : undefined, feedbackDoc?.text ?? "", typingIn(feedbackDoc),
    (text) => text !== feedbackDoc!.disk.text ? draftChanges(feedbackDoc!.disk.text, text, feedbackAs!) : undefined);
  const feedbackDraft = draft.value;
  // The unsaved changes as they are when a request leaves, not as last shown.
  const draftNow = () => feedbackDoc ? draft.now(documents.get(feedbackDoc.path)?.text) : undefined;
  // Neither a clipboard page nor a document on another machine has a project on this Mac.
  // A dev-server page opened over a clipboard tab takes the workspace, as it would with no tab.
  const projectRoot = clipboard ? (serverUrl ? workspace || undefined : undefined) : doc && isRemote(doc.path) ? undefined
    : (!doc || !workspace || doc.path.startsWith(workspace + '/') ? workspace : '') || doc?.path.split("/").slice(0, -1).join("/") || undefined;
  const captureFeedback = (selection: SelectionContext, intent: FeedbackIntent): FeedbackMessage => {
    const document = serverUrl
      ? { url: selection.pageUrl ?? serverUrl, format: "url" as const }
      : doc
        ? { path: doc.path, format: doc.format, revision: doc.revision, diskHash: doc.disk.hash, unsaved: !isRemote(doc.path) && dirty(doc) }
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
  const clearSelection = useCallback(() => { setSelection(null); window.getSelection()?.removeAllRanges(); }, []);
  const evidence = useEvidence(docs, doc, selection, clearSelection, path => {
    setCompare(null); setActive(path); setServerUrl(""); documents.setMode(path, "rendered", true);
  });
  const captureSelection = (selected: SelectionContext | null) => {
    if (clipboard && !serverUrl) return;
    evidence.capture(serverUrl || comparison ? null : selected);
    selectionSnapshot.current = selected && (serverUrl || doc?.format !== "text") ? captureFeedback(selected, 'edit') : null;
    if (selected && feedbackAttempt && (serverUrl || doc?.format !== "text")) setFeedbackOpen(false);
    setSelection(selected);
  };
  // Clicking inside a highlight can collapse it after mouseup. The palette uses the
  // captured passage even while its input has focus. Source and previews own their selections.
  useLayoutEffect(() => {
    if (!richMarkdown || selection?.type !== "text" || palette || scorroPath) return;
    const clearCollapsed = () => {
      if (window.getSelection()?.isCollapsed) captureSelection(null);
    };
    document.addEventListener("selectionchange", clearCollapsed);
    return () => document.removeEventListener("selectionchange", clearCollapsed);
  }, [richMarkdown, selection, palette, scorroPath]);
  const openFeedback = (selected: SelectionContext, intent: FeedbackIntent = 'edit') => {
    // A request about a document on another machine goes to a session there, only once one there can take it.
    if (!serverUrl && (clipboard || doc?.format === "text")) return;
    if (docMachine && !remoteReady) return;
    const next =selected === selection && selectionSnapshot.current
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
    if (!feedback && docMachine && !remoteReady) return;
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
  // The limit for Edit is checked when Edit is chosen. A page being edited stays in Edit past it: a rich edit can
  // lengthen the whole text (it pads tables), and one keystroke must not end editing.
  // Past the limit for Read, a page shown rendered goes to Source; only its mode changes.
  const readTooLarge = !!doc && mode === "rendered" && !!sizeOff(doc, "read");
  useEffect(() => { if (readTooLarge && doc) { documents.setMode(doc.path, "source"); } }, [readTooLarge]);
  // A new request starts without a choice; refreshing the list for the same request keeps the person's.
  useEffect(() => { targetChosen.current = false; setTargetId(''); setTargets([]); }, [feedback?.id]);
  useEffect(() => {
    if (!feedback) return;
    let valid = true;
    setTargetsLoading(true); setTargetError('');
    // A request about a document on another machine lists only the sessions there; any other, only this Mac's.
    const there = isRemote(feedback.document.path) ? feedback.document.path : undefined;
    // And the agents in Rex panes whose folder holds the document, on the same machine. A page is named by its project.
    const panes = feedback.document.path ? api.paneTargets(feedback.document.path) : feedback.projectRoot ? api.paneTargets(undefined, feedback.projectRoot) : Promise.resolve([]);
    // And, for a document on this Mac, the Claude Code sessions whose Sidelit hook waits for a request, in any terminal.
    const hooked = there ? api.remoteClaudeTargets(there) : feedback.document.path ? api.claudeTargets(feedback.document.path) : feedback.projectRoot ? api.claudeTargets(undefined, feedback.projectRoot) : Promise.resolve([]);
    void Promise.allSettled([there ? api.remoteAgentTargets(there) : api.agentTargets(feedback.projectRoot), panes, hooked]).then(([pi, inPanes, claude]) => {
      if (!valid) return;
      // Pi's lookup failing is said only when no pane or session can take the request either: a notice that is no
      // destination does not hide it.
      const keep = [rememberedTarget(requestTargetKey(feedback))];
      if (targetChosen.current) keep.push(targetIdNow.current);
      if (feedbackAttempt) keep.push(feedbackAttempt.target.id);
      const listed = listedTargets(pi, inPanes, claude, keep);
      const list = listed.targets;
      setTargets(list);
      if ("error" in listed) throw listed.error;
      setTargetId(current => nextTarget(current, targetChosen.current, list, rememberedTarget(requestTargetKey(feedback)), feedback.projectRoot ?? (there && there.slice(0, there.lastIndexOf("/")))));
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
    return reviews.restored(message.id) || restoredRequests.current.has(message.id) || (!!message.document.path && (!current || message.document.revision !== current.revision || message.document.diskHash !== current.disk.hash));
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
  // What Rust says of a machine. When it comes back, each open document from it is read again: a change made while it
  // was away shows, and one a replaced host no longer serves is shown as unavailable.
  // Reads a remote document again. One its machine no longer serves (gone, or not granted by a replaced host) is shown
  // as unavailable; while the machine is away, its state says so instead.
  // Its images are read again too; nothing watches them there.
  // A code or text file whose machine came back as an older host keeps its text and says so, and is read again when a
  // host that serves such files answers: Rust asks the older one nothing about it.
  const catchUp = useCallback((path: string) => documents.refresh(path).then(
    () => { machines.served(path); setRemoteRefresh((all) => ({ ...all, [path]: (all[path] ?? 0) + 1 })); return true; },
    (e) => { if (rawText(e) === TEXT_TOO_OLD) machines.unserved(path); else if (!offline(e)) machines.lose(path); return false; },
  ), [machines]);
  const applyStatus = useCallback((status: RemoteStatus) => {
    const before = machines.status(status);
    // Away, its documents waiting cannot be taken: the last list is kept, greyed, until it answers with a new one.
    if (status.state !== "connected") { machines.wentAway(status.machine); return; }
    if (before?.state === "connected") return;
    // Rust has the machine's list before it says it is connected. Nothing on it opens until the person chooses it.
    void api.remoteWaiting().then((all) => {
      if (machines.snapshot().states[status.machine]?.state !== "connected") return;
      machines.waitingList(status.machine, all.find((list) => list.machine === status.machine)?.entries ?? []);
    }).catch(() => {});
    for (const d of documents.docs) {
      if (machineOf(d.path) !== status.machine || machines.snapshot().lost.includes(d.path)) continue;
      // Armed again too: a watch asked for while the link was dropping never reached Rust, so it has none to re-arm.
      void catchUp(d.path).then((read) => { if (read) void api.remoteWatch(d.path, documents.get(d.path)?.disk.hash).catch(() => {}); });
    }
  }, [machines, catchUp]);
  const record = useCallback((from: Spot) => {
    const to = reading.capture(activeRef.current);
    if (!to || !documents.get(from.path)) return;
    trail.push(from, to);
    refreshTrail();
  }, [reading, trail]);
  const pointTo = useCallback((path: string, target: Pick<Jump, "text" | "heading" | "restore">, from?: Spot) => {
    const nonce = ++jumps.current;
    const file = documents.get(path);
    // Both panes of a split page must finish scrolling before we take its place.
    let waiting = file?.format === "mdx" && file.mode === "rendered" ? 2 : 1;
    const arrived = () => {
      if (--waiting || nonce !== jumps.current || activeRef.current !== path) return;
      if (from) record(from);
      setJump(undefined);
    };
    setJump({ nonce, path, ...target, arrived: from || target.restore ? arrived : undefined });
  }, [record]);
  const pointToAnchor = useCallback((path: string, anchor: string, from?: Spot) => {
    const opened = documents.get(path);
    const heading = opened && placeForAnchor(opened.text, opened.format, anchor);
    if (!heading) say(`There is no ${opened?.format === "text" ? "line" : "heading"} for #${anchor} in ${name(path)}.`);
    if (heading || (from && from.path !== path)) pointTo(path, { heading }, from);
  }, [pointTo, say]);
  const { walk, setWalk, navigation, append, start, defer, visit, forget, notice: arrival } = useArrivals(serverUrl ? "" : active, pointTo, report);
  const server = useRef(serverUrl);
  server.current = serverUrl;
  const activate = useCallback((path: string, reader: boolean, target?: ReadingTarget) => {
    const doc = documents.get(path);
    if (reader && doc && readerFile(doc)) {
      const restore = path === activeRef.current ? rememberReadSelection(doc) : undefined;
      startScorro(path, restore, target);
    }
    if (innerWidth <= 720) setLibraryOpen(false);
    activeRef.current = path;
    setActive(path);
    setServerUrl("");
    setCompare(null);
  }, [startScorro]);
  const activateTab = (path: string) => {
    const tab = documents.get(path);
    if (inReader && path === active && !tab?.arrival) {
      if (winWidth <= 720) setLibraryOpen(false);
      return;
    }
    const read = !!tab && openScorroRef.current && readingTab(tab);
    visit(path);
    activate(path, read);
  };
  const addPdfTab = useCallback((file: PdfFile, id: string, path?: string) => {
    const saved = path && rememberPosition.current ? reading.pdf(path) : undefined;
    let first = true;
    const position: PdfPosition = {
      ...newPdfPosition(),
      page: saved?.page ?? 1, level: saved?.level,
      changed(page, total, level) {
        if (path) reading.recordPdf(path, rememberPosition.current ? { page, total, level } : undefined, first);
        first = false;
      },
    };
    setPdfTabs(old => old.some(tab => tab.id === id) ? old : [...old, { id, file, path, position }]);
  }, [reading]);
  const openPdfTab = useCallback((file: PdfFile, key: number, path?: string) => {
    if (!openScorroRef.current) { setPdf({ file, key, position: newPdfPosition() }); return; }
    const id = "pdf:" + (path ?? key);
    addPdfTab(file, id, path);
    activate(id, false);
  }, [activate, addPdfTab]);
  const nextTab = (closing: string) => {
    const order = [...tabOrder.current.keys()];
    const index = order.indexOf(closing);
    return order[index + 1] ?? order[index - 1] ?? "";
  };
  const closingPdfs = useRef(new Set<string>());
  const closePdfTab = async (id: string) => {
    const tab = pdfTabs.find(item => item.id === id);
    if (!tab || closingPdfs.current.has(id)) return;
    closingPdfs.current.add(id);
    const key = tab.path ?? id;
    try {
      if (annotations.dirty(key)) await annotations.flush(key);
      if (annotations.dirty(key)) throw new Problem("Reading annotations changed. Try closing again.");
      annotations.forget(key);
      setPdfTabs(old => old.filter(item => item !== tab));
      if (activeRef.current === id) activateTab(nextTab(id));
    } catch (error) { report(error); }
    finally { closingPdfs.current.delete(id); }
  };
  const open = useCallback(async (path: string, { source, background, turn, destination, preferReader, reveal, search }: {
    source?: boolean; background?: () => void; turn?: number;
    destination?: { anchor?: string; text?: string };
    preferReader?: boolean; reveal?: boolean; search?: ReadingTarget["search"];
  } = {}) => {
    let from: Spot | undefined;
    let inReadingView = false;
    const show = (file: Opened) => {
      // Decide after the read. Another tab may have opened in the meantime, even in this same batch.
      const quiet = background && (activeRef.current || server.current);
      // Background handoffs can defer the editor too, but never take focus.
      // documents.open preserves an existing tab and its undo history.
      const direct = !!(preferReader && openScorroRef.current && !source && readerFile(file));
      documents.open(file, source ? "source" : direct ? "reader" : "rendered");
      // A late stop still has a tab and a watch, but cannot take the current stop's place.
      if (turn !== undefined && turn !== navigation.current) return;
      // Reveal a pointer or review in this tab without displacing an existing editor.
      if (quiet && !server.current && activeRef.current === file.path) {
        if (reveal) {
          if (source && documents.get(file.path)?.editorPending) documents.setMode(file.path, "source");
          closeScorro();
        }
        return;
      }
      if (quiet) { background(); return; }
      // A confirmed file link can point back to this very tab. Reveal its destination even then.
      if ((destination?.anchor != null || reveal) && activeRef.current === file.path) closeScorro();
      if (destination || search) from = reading.capture(activeRef.current);
      if (source) documents.setMode(file.path, "source");
      inReadingView = direct && readingTab(documents.get(file.path)!);
      if (search && !inReadingView && activeRef.current === file.path) closeScorro();
      activate(file.path, inReadingView, search ? { search } : undefined);
    };
    if (isRemote(path)) {
      const format = formatForPath(path);
      if (format !== "markdown" && format !== "text") throw new Problem(pagesNotFrom(machineOf(path) ?? "another machine"));
      const file = await api.remoteOpen(path);
      const known = documents.get(file.path);
      show(file);
      if (known && known.disk.hash !== file.snapshot.hash) await documents.refresh(file.path);
      machines.found(file.path);
      // A request can arrive from a host before this window has heard its state.
      if (!machines.snapshot().states[machineOf(file.path)!]) void api.remoteStatus().then((all) => all.forEach(applyStatus)).catch(() => {});
      await api.remoteWatch(file.path, (known ?? documents.get(file.path))?.disk.hash).catch(report);
    } else {
      if (preferReader && !source && openScorroRef.current && formatForPath(path) === "markdown") prepareReadingView();
      const file = await api.open(path);
      show(file);
      if (!workspaceRef.current) await root(file.parent);
      if (destination?.anchor) await documents.refresh(path);
    }
    if (activeRef.current !== path) return;
    if (search && !inReadingView) pointTo(path, { text: search.text }, from);
    if (!destination || inReadingView) return;
    if (from?.path === path) from = reading.capture(path);
    if (destination.anchor) pointToAnchor(path, destination.anchor, from);
    else if (destination.text || from) pointTo(path, { text: destination.text }, from);
  }, [machines, report, applyStatus, navigation, reading, pointTo, pointToAnchor, closeScorro, activate]);
  const openClipboard = async () => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const text = await api.readClipboard();
      if (!text) { say("The clipboard holds no text."); return; }
      const path = documents.openClipboard(text, openScorroRef.current);
      activate(path, openScorroRef.current);
    } catch (error) {
      say(typeof error === "string" ? error : "Sidelit could not read the clipboard.");
    } finally { modalBusy.current = false; }
  };
  const openReading = async (row: ReadingRow | string, resume = false, target?: ReadingTarget) => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const { path, waiting, away } = typeof row === "string" ? { path: row } : row;
      if (away) return;
      if (waiting) { await api.remoteTake(waiting.machine, waiting.entry.id); return; }
      if (target ? !readerFile({ path }) : !reading.has(path)) return;
      if (!target && pdfPath(path)) {
        const id = "pdf:" + path;
        if (pdfTabs.some(tab => tab.id === id)) { activateTab(id); return; }
        const machine = machineOf(path);
        const key = ++pdfVisit.current;
        if (machine) {
          openPdfTab({ name: name(path), machine, arrayBuffer: (signal?: AbortSignal) => api.remotePdf(path, signal) }, key, path);
          return;
        }
        const index = reading.index(path);
        const bytes = index === undefined ? await api.openPdf(path) : await api.openReadingPdf(index);
        if (bytes.byteLength && key === pdfVisit.current && reading.has(path) && !quitting.current) {
          openPdfTab(localPdf(path, bytes), key, path);
        }
        return;
      }
      const explicit = !!target || (resume && !!reading.scorro(path).load());
      const existing = documents.get(path);
      if (existing) {
        if (explicit && readerFile(existing)) activate(path, true, target);
        else if (!target) activateTab(path);
        return;
      }
      if (isRemote(path)) { await open(path, { preferReader: true }); return; }
      // Neither the library nor a saved position grants access. The slot
      // requires native approval and a current-session path requires a grant.
      const index = reading.index(path);
      const visit = readerVisit.current;
      const file = index === undefined ? await api.open(path) : await api.openReading(index);
      if (!file || file.path !== path || quitting.current) return;
      if (target && (!readerFile(file) || readerVisit.current !== visit)) return;
      const direct = (explicit || openScorroRef.current) && !documents.get(path) && readerFile(file);
      documents.open(file, direct ? "reader" : "rendered");
      activate(path, direct || explicit, target);
      if (!workspaceRef.current) await root(file.parent);
    } catch { say("Sidelit could not reopen that document."); }
    finally { modalBusy.current = false; }
  };
  const clearReading = async () => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const detail = "Your reading places will be forgotten. Open tabs and files stay as they are." +
        (waitingPlaces.length ? " Documents waiting on other machines stay there." : "");
      if (await ask("Clear the reading list?", detail, ["Cancel", "Clear List"]) === "Clear List") {
        hideWaiting();
        await reading.forget();
      }
    } finally { modalBusy.current = false; }
  };
  // The row clicked may be from an outline that typing has since moved. Go to the same heading in the outline as
  // it is now, found by level, text, and which of those it was; if it is gone, go nowhere.
  const pickHeading = (heading: Heading) => {
    const current = doc && outlined.now(documents.get(doc.path)?.text);
    if (!doc || !current) return;
    const alike = (h: Heading) => h.level === heading.level && h.text === heading.text;
    const found = current.filter(alike)[outline.slice(0, outline.indexOf(heading)).filter(alike).length];
    if (found) pointTo(doc.path, { heading: { index: found.index, line: found.line } }, reading.capture(doc.path));
  };
  const jumpMissed = useCallback((missed: Jump) => { if (missed.text) say(`Could not find “${missed.text}” in ${name(missed.path)}.`); }, [say]);
  // A document on another machine that Rust has not granted yet: its native dialog names the machine and the path
  // and asks once. Declining opens nothing.
  const openChosen = async (id: string, destination?: { anchor?: string }) => {
    const options = { destination, preferReader: !destination?.anchor };
    try { await open(id, options); return true; }
    catch (e) { if (!notGranted(e)) throw e; }
    const granted = await api.remoteChoose(id, false);
    if (!granted) return false;
    await open(granted, options);
    return true;
  };
  // A link in a document on another machine: Markdown on the same machine opens as a document there, a code or other
  // text file opens when Rust grants it (in this document's folder or one allowed there) and goes to its line, an
  // anchor goes to its heading, a web or mail address goes to the browser, and anything else is refused with a reason.
  const openRemoteLink = async (from: string, href: string) => {
    const link = remoteLink(from, href);
    if (link.kind === "anchor") pointToAnchor(from, link.anchor, reading.capture(from));
    else if (link.kind === "web") await api.webLink(link.url);
    else if (link.kind === "refused") throw new Problem(link.why);
    else if (link.kind === "file") {
      const id = await api.remoteLinked(from, link.reference);
      // Rust asked the person about a hidden file, and they said no.
      if (!id) return;
      await open(id, { destination: { anchor: link.anchor } });
    } else await openChosen(link.id, { anchor: link.anchor });
  };
  const followRemoteLink = (from: string, href: string) => {
    void openRemoteLink(from, href).catch(e => {
      const refused = linkRefusal(rawText(e));
      report(refused ? new Problem(refused) : e, `open that file on ${machineOf(from) ?? "that machine"}`);
    });
  };
  const goToChange = useCallback((index: number) => {
    setChangeNav(old => ({ index, nonce: old.nonce + 1 }));
  }, []);
  useEffect(() => { setChangeNav({ index: 0, nonce: 0 }); setReverted(undefined); }, [active, reviewBase?.hash]);
  useEffect(() => { setFind(old => ({ ...old, index: 0 })); setFindCount(0); }, [active]);
  useEffect(() => {
    const count = changeSet?.changes.length ?? 0;
    if (changeNav.index >= count && count) setChangeNav(old => ({ ...old, index: count - 1 }));
    // Nothing left to review, such as after reverting the only change or an agent undoing its edit.
    if (doc && changeSet && !count && !reverted && !changes.behind) {
      if (scope) setRequestScope(undefined);
      else if (doc.review) documents.update(doc.path, { review: undefined, reviewFrom: undefined, reviewLabel: undefined });
    }
  }, [changeSet]);
  const stepChange = (delta: number) => {
    const shown = changeSet?.changes ?? [], fresh = changesNow()?.changes ?? [], count = fresh.length;
    if (!count || !doc) return;
    let from = changeNav.index;
    // Typing has changed the list: step from where the selected change is now, or from its place if it is gone.
    if (!sameChanges(shown, fresh)) {
      const at = findChange(fresh, shown[from], from);
      from = at >= 0 ? at : Math.min(from, count) - (delta > 0 ? 1 : 0);
    }
    const next = stepIndex(from, delta, count, 1);
    if (next === undefined) return;
    // An HTML page has no marks to step through, so changes are shown in its source.
    if (doc.format === "html" && doc.mode === "rendered") documents.setMode(doc.path, "source");
    goToChange(next);
  };
  // The changes as they are now, if they are the list the bar shows. If typing has changed the list, `changesNow`
  // has drawn the current one, so the person sees what Revert this or Mark reviewed would act on before it does.
  const changesAsShown = () => {
    const shown = changeSet?.changes, fresh = changesNow()?.changes;
    return shown && fresh && sameChanges(shown, fresh) ? fresh : undefined;
  };
  const revertCurrent = () => {
    // Disk offsets cannot be applied to a different draft.
    const live = doc && documents.get(doc.path);
    if (!live || (scope && dirty(live))) return;
    const change = changesAsShown()?.[changeNav.index], text = live.text;
    if (!doc || !change) return;
    const after = revertChange(text, change);
    setReverted({ path: doc.path, before: text, after });
    typed.current = undefined;
    documents.edit(doc.path, after);
  };
  const openFromRequest = async (id: string, path: string) => {
    await open(path);
    const before = await (isRemote(path) ? api.remoteRequestBaseline(id, path) : api.requestBaseline(id, path));
    const opened = documents.get(path);
    setRequestScope(undefined);
    if (!before) say('No before-version is available for this document in this request.', 'Showing all unreviewed changes.');
    if (before && opened && before.text !== opened.disk.text) {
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
    const turn = navigation.current;
    await open(stop.path, { source: stop.source, turn });
    if (turn !== navigation.current) return;
    // An agent often writes a file and points at it at once; look at what it wrote.
    await documents.refresh(stop.path);
    if (turn === navigation.current) pointTo(stop.path, { text: stop.find });
  }, [open, pointTo, navigation]);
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
    void Promise.all([api.recoveryStatus(), reading.load()]).then(([status]) => {
      if (!valid) return;
      setRecovery(status);
      noteRecovery(nextRecoveryNotice(readRecoveryNotice(), status));
      // Where a restore would have been offered. Recovery is off while it is there, so the footer's notice that
      // recovery is on does not show with it.
      if (status.newer) say(RECOVERY_LEFT_ALONE);
      if (status.available) setSessionDialog(true);
      else finishStartup(status.enabled);
    }).catch((e) => { if (valid) { report(e); finishStartup(false); } });
    return () => { valid = false; void journal.stop(); };
  }, [journal, report, noteRecovery, say, reading]);
  // Opening, switching or closing a clipboard tab alone must not schedule even an empty checkpoint.
  const previousSession = useRef<{ files: Document[]; workspace: string; active: string; savedUnsent?: SavedUnsent }>(undefined);
  useEffect(() => {
    if (!initialized || quitting.current) return;
    const files = docs.filter(d => !isClipboard(d.path));
    const before = previousSession.current;
    const current = isClipboard(active) ? before?.active ?? "" : active;
    if (before && before.active === current && before.workspace === workspace && before.savedUnsent === savedUnsent
      && files.length === before.files.length && files.every((file, i) => before.files[i] === file)) return;
    previousSession.current = { files, workspace, active: current, savedUnsent };
    journal.queue(sessionSnapshot(documents, workspace, current, [], savedUnsent));
  }, [docs, workspace, active, initialized, journal, savedUnsent]);
  const changeRecovery = async (enabled: boolean) => {
    await journal.stop();
    try {
      const status = await api.setRecovery(enabled);
      setRecovery(status);
      // A choice made: the notice that it was on by default has nothing more to say.
      noteRecovery("seen");
      checkStored();
      if (enabled) {
        journal.start();
        await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current, [], savedUnsentRef.current));
      }
      if (!initializedRef.current) finishStartup(enabled);
    } catch (e) {
      if (recovery.enabled && initializedRef.current) journal.start();
      throw e;
    }
  };
  // The restore under way at startup, which Quit waits for before it asks about the drafts it brings back.
  const restoring = useRef<Promise<void>>(undefined);
  const receivedSession = useRef(false);
  const restore = () => {
    const run = restoreSession();
    restoring.current = run;
    return run.finally(() => { if (restoring.current === run) restoring.current = undefined; });
  };
  const restoreSession = async () => {
    const session: Session | null = await api.restoreSession();
    if (!session) return;
    for (const saved of session.documents) documents.restore(saved, openScorroRef.current && !session.unsent);
    // Quit can outlast its wait for the folder or disk. Keep the request with its drafts from this point.
    restoredUnsentRef.current = session.unsent;
    setRestoredUnsent(session.unsent);
    receivedSession.current = true;
    if (session.workspace) await root(session.workspace).catch(report);
    const path = session.active ?? documents.docs.at(-1)?.path ?? "";
    await Promise.all(documents.docs.filter((d) => !isRemote(d.path) && !isClipboard(d.path)).map((d) => documents.refresh(d.path)));
    // Restore the composer and any conflicts in front of the document.
    if (session.unsent || quitting.current) setActive(path);
    else activateTab(path);
    finishStartup(recovery.enabled);
  };
  useEffect(() => {
    // Back in the composer only once startup finished, never behind the restore dialog. Until then Quit keeps it.
    if (!initialized || !restoredUnsent || (restoredUnsent.kind === "note" && !reviewState.ready)) return;
    setRestoredUnsent(undefined);
    const { kind, message } = restoredUnsent;
    if (feedback) { say("A request from the last session was not restored, because another is open."); return; }
    const note = kind === "note" ? reviewState.record.notes.find((n) => n.id === message.id) : undefined;
    if (kind === "note" && (!note || reviews.locked(message.id))) {
      say("An edit to a saved note from the last session was not restored.", "The note is no longer in Notes, or is being sent.");
      return;
    }
    restoredRequests.current.add(message.id);
    setFeedback(message); setReviewEditingId(kind === "note" ? message.id : undefined);
    setCandidate(null); setReviewAttachmentId(undefined); setFeedbackAnchor(undefined);
    setReviewOpen(false); setFeedbackOpen(true);
  }, [initialized, restoredUnsent, reviewState.ready]);
  useEffect(() => {
    let stopped = false;
    const off: (() => void)[] = [];
    let requests = Promise.resolve();
    let earlyEnds: Map<string, Ended> | undefined;
    const drain = () => {
      if (!initializedRef.current) return;
      requests = requests
        .then(async () => {
          // Rust omits reviews already gone. Remember ends in flight with the reply, then
          // register the whole batch before waiting for any document or watch.
          earlyEnds = new Map();
          const batch = await api.ready();
          if (stopped) return;
          for (const { review, path, machine } of batch) {
            if (!review) continue;
            verdicts.arrive(review, path, machine ?? null);
            const ended = earlyEnds.get(review.id);
            if (ended) verdicts.ended(review.id, ended);
          }
          earlyEnds = undefined;
          for (const request of batch) {
            if (stopped) return;
            if (request.review && !verdicts.get(request.review.id)) continue;
            try {
              if (request.directory && isRemote(request.path)) throw new Problem("A folder on another machine cannot be opened as the workspace.");
              if (request.directory) {
                await root(request.path);
                if (request.chosen) { setLibraryOpen(true); setSidebarView("files"); }
              }
              else {
                // A review is waiting in its own bar, here or through a host, and is no handoff to read later.
                const handoff = !request.review && (request.handed || !!request.machine);
                if (append(request)) { if (handoff) reading.handoff(request.path); continue; }
                let deferred = false;
                try {
                  const reveal = !!(request.source || request.review || request.stops.length || request.anchor != null);
                  if (request.machine && pdfPath(request.path)) {
                    const { path, machine } = request;
                    if (machineOf(path) !== machine || reveal || request.append) throw new Problem("Invalid PDF handoff.");
                    // Keep the server in the identity. Fetch only on activation so a large
                    // paper can't block the queue or interrupt a draft on another tab.
                    const id = "pdf:" + path;
                    // Warm the viewer while the tab waits. The host read still
                    // belongs to activation, and unused workers expire.
                    const foreground = request.chosen || (!activeRef.current && !server.current);
                    if (!foreground && activeRef.current !== id) pdfPreparation.prepare();
                    const file = { name: name(path), machine, arrayBuffer: (signal?: AbortSignal) => api.remotePdf(path, signal) };
                    addPdfTab(file, id, path);
                    if (!reading.has(path)) reading.handoff(path);
                    if (!machines.snapshot().states[machine]) void api.remoteStatus().then(all => all.forEach(applyStatus)).catch(() => {});
                    if (foreground) activate(id, false);
                    continue;
                  }
                  // A selected PDF is a read-only snapshot. Keep it out of
                  // the text editor, watches and session recovery.
                  if (!reveal && !handoff && !request.append && !isRemote(request.path) &&
                      (request.chosen || (!activeRef.current && !server.current)) && pdfPath(request.path)) {
                    const key = ++pdfVisit.current;
                    pdfPreparation.prepare();
                    try {
                      const bytes = await api.openPdf(request.path);
                      if (!stopped && !quitting.current && key === pdfVisit.current) {
                        openPdfTab(localPdf(request.path, bytes), key, request.path);
                      }
                    } catch {
                      if (key === pdfVisit.current) {
                        pdfPreparation.cancel();
                        say("Couldn’t read this PDF. Choose a local PDF of 64 MiB or less.");
                      }
                    }
                    continue;
                  }
                  await open(request.path, {
                    source: request.source,
                    reveal,
                    // A native file link with an empty fragment has no jump to reveal.
                    preferReader: !request.source && !request.review && !request.stops.length && !request.anchor && !request.append,
                    destination: request.anchor != null ? { anchor: request.anchor } : undefined,
                    background: request.chosen ? undefined : () => {
                      deferred = true;
                      // A review already in front announces itself in its bar. Only mark a tab still to visit.
                      if (server.current || request.path !== activeRef.current || request.source || request.stops.length) defer(request);
                    },
                  });
                } catch (e) {
                  if (request.review && !documents.get(request.path)) {
                    await verdicts.dismiss(request.review.id, "closed");
                    verdicts.forget(request.review.id);
                  }
                  throw e;
                }
                // Only a document that opened waits to be read; a failed open leaves no Unread row.
                if (handoff) reading.handoff(request.path);
                if (deferred) continue;
                if (isWalk(request)) start(request, false);
                const turn = navigation.current;
                if (request.stops.length) await documents.refresh(request.path);
                if (request.stops[0] && turn === navigation.current) pointTo(request.path, { text: request.stops[0].find });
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
          for (const d of documents.docs) if (!isRemote(d.path) && !isClipboard(d.path)) void documents.refresh(d.path);
        }),
      );
      off.push(await listen<RemoteStatus>("remote-state", (event) => applyStatus(event.payload)));
      off.push(await listen<MachineWaiting>("remote-waiting", (event) => {
        const list = event.payload;
        if (!list || typeof list.machine !== "string" || !Array.isArray(list.entries)) return;
        if (list.away === true) machines.wentAway(list.machine); else machines.waitingList(list.machine, list.entries);
      }));
      // A watched document changed on its machine. The page reads it again and marks what changed.
      off.push(await listen<{ id: string }>("remote-changed", (event) => {
        const id = event.payload?.id;
        if (id && isRemote(id) && documents.get(id)) void catchUp(id);
      }));
      off.push(
        await listen<string>("service-error", (event) => report(event.payload, "finish that")),
      );
      // A review ended without a verdict from here: the agent stopped waiting, its machine was lost, or it was replaced.
      off.push(await listen<{ id: string; why: Ended }>("review-ended", (event) => {
        const { id, why } = event.payload ?? {};
        if (typeof id === "string" && (why === "withdrawn" || why === "lost" || why === "replaced" || why === "answered")) {
          earlyEnds?.set(id, why);
          verdicts.ended(id, why);
        }
      }));
      if (stopped) off.forEach((fn) => fn());
      else { drainRef.current = drain; drain(); }
    })().catch(report);
    return () => {
      stopped = true;
      drainRef.current = () => {};
      off.forEach((fn) => fn());
    };
  }, [open, report, pointTo, append, start, defer, applyStatus, catchUp, reading, navigation]);
  // Machines the person connected to before are reached again in the background, so an agent's request finds the
  // app there. Nothing waits on it, and someone who never connected to one has nothing here.
  useEffect(() => {
    const remembered = machines.snapshot().remembered;
    if (!remembered.length) return;
    let live = true;
    const routes = api.remoteMachines().then(({ ssh }) => {
      if (live) machines.routes(ssh);
      return ssh;
    }).catch(() => []);
    void api.rexPreference().then(p => p.active, () => false).then(async active => {
      if (!live) return;
      setSshOnly(!active);
      // Keep parallel reconnection with Rex. When off, only reconnect to
      // destinations the person already approved in the native SSH dialog.
      const allowed = active ? remembered : await routes;
      for (const machine of remembered) {
        if (!live || !allowed.includes(machine) || !machines.snapshot().remembered.includes(machine)) continue;
        void api.remoteConnect(machine).then(applyStatus)
          .catch((e) => applyStatus({ machine, state: "notConnected", reason: e instanceof Error ? e.message : String(e) }));
      }
    });
    return () => { live = false; };
  }, [machines, applyStatus]);
  // Shows a machine's lists in the sidebar, opening the sidebar if a narrow window closed it. From the footer's Show,
  // focus goes to what waits there, as it did in the dialog's list.
  // One request, spent on the sidebar it was made for: a sidebar drawn again later never takes focus for it.
  const [toWaiting, setToWaiting] = useState(false);
  const showMachine = (machine: string | undefined, waiting = false) => {
    setSidebarMachine(machine);
    setSidebarView("files");
    if (!sidebar) toggleSidebar();
    if (waiting) setToWaiting(true);
  };
  useEffect(() => {
    if (!toWaiting || !sidebarElement) return;
    setToWaiting(false);
    sidebarElement.querySelector<HTMLElement>(".machine-waiting .tree-row")?.focus();
  }, [toWaiting, sidebarElement]);
  const openMachineMenu = () => { if (!sidebar) toggleSidebar(); setMachineMenu(true); };
  const forgetMachine = (machine: string) => {
    machines.forget(machine);
    void api.remoteDisconnect(machine).catch(report);
  };
  const reconnect = (machine: string) => {
    applyStatus({ machine, state: "connecting" });
    void api.remoteConnect(machine).then(applyStatus)
      .catch((e) => applyStatus({ machine, state: "notConnected", reason: e instanceof Error ? e.message : String(e) }));
  };
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved;
    // Only a variable changes: no editor is remounted and no text is written.
    document.documentElement.style.setProperty("--font-ui", uiFont);
    document.documentElement.style.setProperty("--font-prose", readingFont);
    document.documentElement.style.setProperty("--font-mono", codeFont);
    document.documentElement.dataset.readingWidth = readingWidthName(fullWidth);
    document.documentElement.dataset.caretBlink = caretBlink ? "blink" : "solid";
    document.documentElement.style.setProperty(
      "--document-font-size",
      `${size}px`,
    );
  }, [resolved, size, uiFont, readingFont, codeFont, fullWidth, caretBlink]);
  // The transparent macOS title bar shows the native window background.
  // Paper stays fixed across system appearance changes, including at launch.
  const paperColor = readingWindow ? papers[paper][1] : undefined;
  const frameColor = paperColor ?? themeRoles(resolved).chrome;
  useEffect(() => { void api.setFrameColor(frameColor).catch(() => {}); }, [frameColor]);
  useEffect(() => {
    if (!appearance.newer) void api.rememberFrame(appearance.mode,
      paperColor ?? themeRoles(appearance.light).chrome,
      paperColor ?? themeRoles(appearance.dark).chrome).catch(() => {});
  }, [appearance.mode, appearance.light, appearance.dark, appearance.newer, paperColor]);
  useEffect(() => {
    windowStore.setItem("fontSize", String(size));
  }, [size]);
  useEffect(() => {
    windowStore.setItem(READING_WIDTH_KEY, String(fullWidth));
  }, [fullWidth]);
  // Rust holds back a notification until the window has said whether to post it.
  useEffect(() => {
    windowStore.setItem(NOTIFY_KEY, String(notify));
    void api.setNotify(notify).catch(() => {});
  }, [notify]);
  useEffect(() => {
    windowStore.setItem(CARET_KEY, String(caretBlink));
  }, [caretBlink]);
  useEffect(() => { writeShown(shown); }, [shown]);
  // What the error screen needs if App fails: the request or note edit not yet saved, and where the window was.
  useEffect(() => {
    hold({
      unsent: unsentFeedback && feedback ? { kind: reviewEditingId ? "note" : "request", id: reviewEditingId ?? feedback.id, instruction: feedback.instruction, quote: feedback.selection.text } : undefined,
      workspace, active, initialized,
      // Pi's answers are dropped from the log too: they are the agent's words about the person's documents.
      // Review notes and the passages they quote are the person's words too.
      texts: [...messageTexts(reviewState.record.notes), ...requestTexts(requestHistory), ...verdicts.texts(),
        ...places.flatMap(p => [p.path, p.seen?.hash ?? "", p.scorro?.revision ?? "", p.scorro?.fingerprint ?? ""]),
        ...evidence.texts],
    });
  }, [unsentFeedback, feedback, reviewEditingId, workspace, active, initialized, reviewState.record.notes, requestHistory, verdictList, places, evidence.texts]);
  // One panel at a time in the slot: the composer or Notes coming forward puts the review's notes away.
  useEffect(() => { if (feedbackOpen || reviewOpen) setVerdictNotes(undefined); }, [feedbackOpen, reviewOpen]);
  const save = async (d = doc) => {
    if (!d) return false;
    try {
      // Documents.save refuses it too; a key or a late menu event must not get that far.
      if (isRemote(d.path)) throw new Problem(`On ${machineOf(d.path)}: read only.`, "Use Save As to keep a copy on this Mac.");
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
    if (d.path !== activeRef.current && d.editorPending) activateTab(d.path);
    else setActive(d.path);
    setCompare(null);
    return ask(`Save changes to ${name(d.path)}?`,
      "Your unsaved changes will be lost if you discard this draft.", ["Discard", "Cancel", "Save"]);
  };
  const chooseRequest = (leaving: string) => (note: FeedbackMessage, editing: boolean) => isRemote(note.document.path) ? ask(
    `Discard this unsent request before ${leaving}?`,
    `${name(note.document.path)}: this request will be lost. A request about a document on another machine cannot be kept in Notes.`,
    ['Discard', 'Cancel'],
  ) : ask(
    `${editing ? 'Save note changes' : 'Save this unsent request'} before ${leaving}?`,
    `${name(note.document.path ?? note.document.url ?? 'Document')}: ${editing ? 'your unsaved note changes' : 'this request'} will be lost if you discard. Save to Notes keeps it on this computer and sends nothing.`,
    ['Discard', 'Cancel', 'Save to Notes'],
  );
  // An agent waiting for a verdict is asked about once; going on gives it none, and its notes go with it.
  const approveVerdicts = async (waiting: WaitingReview[], title: string, go: string) => {
    if (!waiting.length) return true;
    const detail = waiting.length === 1
      ? `${waiter(waiting[0])} is waiting for your review of ${name(waiting[0].path)}. It gets no verdict and asks in its own terminal, and your notes on it are not kept.`
      : `${waiting.length} agents are waiting for your review. They get no verdict and ask in their own terminals, and your notes on them are not kept.`;
    return (await ask(title, detail, ["Cancel", go])) === go;
  };
  const sameReviews = (asked: WaitingReview[], now: WaitingReview[]) =>
    asked.length === now.length && now.every((r) => asked.some((a) => a.id === r.id));
  const close = async (d: Document) => {
    if (modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    setLocked(true);
    try {
      if (annotations.dirty(d.path)) await annotations.flush(d.path);
      const review = verdicts.forDocument(d.path);
      if (review?.state === "sending") throw new Problem("Wait for the verdict to finish sending before closing this tab.");
      const waitingHere = review && reviewOpenFor(review) ? [review] : [];
      if (!(await approveVerdicts(waitingHere, "Close without a verdict?", "Close Without Verdict"))) return;
      // A request drafted about this document is lost with its tab unless the person keeps it.
      const about = feedbackAbout(() => feedbackRef.current, d.path);
      const requestApproval = await approveFeedbackClose(about, reviews, chooseRequest('closing this tab'));
      if (!requestApproval) return;
      if (!feedbackApprovalCurrent(about(), requestApproval, reviews)) throw new Problem("The request changed during confirmation. Try closing again.");
      const approval = await approveClose(documents, d.path, chooseClose);
      if (!approval) return;
      if (!approvalsCurrent(documents, [approval])) throw new Problem("The draft changed. Try closing again.");
      if (!feedbackApprovalCurrent(about(), requestApproval, reviews)) throw new Problem("The request changed during confirmation. Try closing again.");
      if (!sameReviews(waitingHere, verdicts.waiting().filter((r) => r.path === d.path))) throw new Problem("A review of this document arrived. Try closing again.");
      if (waitingHere.length) await verdicts.dismiss(waitingHere[0].id, "closed");
      const current = verdicts.forDocument(d.path);
      if (current && (current.id !== review?.id || current.state === "sending" || reviewOpenFor(current))) {
        throw new Problem("The review changed. Try closing again.");
      }
      if (!approvalsCurrent(documents, [approval])) throw new Problem("The draft changed. Try closing again.");
      if (!feedbackApprovalCurrent(about(), requestApproval, reviews)) throw new Problem("The request changed during confirmation. Try closing again.");
      if (annotations.dirty(d.path)) throw new Problem("Reading annotations changed. Try closing again.");
      // Only an unsent draft goes with its tab; a request already sent keeps its status.
      if (requestApproval.state.message && !requestApproval.state.attempted) clearFeedback();
      if (review) verdicts.forget(review.id);
      forget(d.path);
      evidence.close(documents.get(d.path) ?? d);
      trail.drop(d.path);
      annotations.forget(d.path);
      const adjacent = nextTab(d.path);
      documents.remove(d.path);
      sourceModule?.disposeSource(d.path);
      richModule?.closeRich(d.path);
      forgetPreviewPosition(d.path);
      requestAnimationFrame(() => { if (!documents.get(d.path)) richModule?.disposeRich(d.path); });
      // A waiting handoff may get its first visit when the tab in front closes.
      // Select the adjacent tab in the mixed strip, even across formats.
      const next = documents.docs.at(-1);
      if (activeRef.current === d.path && !server.current && (openScorroRef.current || pdfTabs.length)) activateTab(adjacent);
      else if (activeRef.current === d.path && next && !server.current && (next.editorPending || inReader)) activateTab(next.path);
      else setActive(current => current === d.path ? next?.path ?? "" : current);
      setCompare(null);
      if (isClipboard(d.path)) return;
      // Closing a document on another machine releases its watch there.
      if (isRemote(d.path)) { machines.found(d.path); await api.remoteClose(d.path); }
      else await api.close(d.path);
      await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current, [], savedUnsentRef.current));
    } catch (e) { report(e); }
    finally { modalBusy.current = false; setLocked(false); }
  };
  const quit = async (updateVersion?: string) => {
    // Before startup has put anything in the window there is nothing to ask about: a session offered for restore
    // stays on disk. Once a restore has begun, its drafts are asked about like any others.
    if (!initializedRef.current && !restoring.current && !documents.docs.length) { await api.quit(); return; }
    if (quitting.current || modalBusy.current) return;
    quitting.current = true;
    setLocked(true);
    setQuick(false);
    setPalette(false);
    if (!inReader) closeScorro();
    setSessionDialog(false);
    setSettingsDialog(false);
    let exiting = false;
    try {
      // A restore still reading its documents is waited for, but not for ever: past the bound, what is in the window
      // is asked about as it stands, and the saved session stays on disk.
      if (annotations.dirty()) await annotations.flush();
      const running = restoring.current;
      if (running) await Promise.race([running.catch(() => {}), new Promise((resolve) => setTimeout(resolve, RESTORE_WAIT_MS))]);
      if (reviews.snapshot().busy) throw new Problem('Wait for review notes to finish saving or sending before quitting.');
      if (verdicts.snapshot().some((r) => r.state === "sending")) throw new Problem("Wait for the verdict to finish sending before quitting.");
      const waitingReviews = verdicts.waiting();
      if (!(await approveVerdicts(waitingReviews, updateVersion ? "Restart without a verdict?" : "Quit without a verdict?", updateVersion ? "Restart Without Verdict" : "Quit Without Verdict"))) return;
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
      // Never replace a session still awaiting native approval, or one the person declined to restore.
      if (!initializedRef.current && receivedSession.current && recovery.enabled) journal.start();
      // The request or note edit in the composer was answered for (discarded or saved to Notes), so the final
      // checkpoint leaves it out. A restored one not yet back in the composer was never asked about and stays.
      await journal.flush(sessionSnapshot(documents, workspaceRef.current, activeRef.current, approvals, restoredUnsentRef.current));
      if (!approvalsCurrent(documents, approvals, true)) throw new Problem("The session changed during Quit. Try again.");
      await baselines.flush();
      await reading.flush(true);
      // The history is written once more. A write that fails is said, and does not keep Sidelit from closing.
      await requests.flush().catch(() => {});
      const sendingVerdict = () => verdicts.snapshot().some(r => r.state === "sending");
      const checkQuit = (expected: WaitingReview[]) => {
        if (annotations.dirty()) throw new Problem("Reading annotations changed during Quit. Try again.");
        if (!approvalsCurrent(documents, approvals, true)) throw new Problem("The session changed during Quit. Try again.");
        if (reviews.snapshot().busy) throw new Problem('Notes changed during Quit. Try again.');
        if (!feedbackApprovalCurrent(feedbackRef.current, requestApproval, reviews)) throw new Problem('The request changed during Quit. Try again.');
        if (sendingVerdict() || !sameReviews(expected, verdicts.waiting())) throw new Problem("A review changed during Quit. Try again.");
      };
      checkQuit(waitingReviews);
      await verdicts.endAll("quit");
      checkQuit([]);
      if (updateVersion) {
        setInstallingUpdate(true);
        await api.installUpdate(updateVersion);
        // Both installation and the last writes can outlive the approvals.
        const checkRestart = () => {
          if (annotations.dirty() || !approvalsCurrent(documents, approvals, true) || reviews.snapshot().busy || !feedbackApprovalCurrent(feedbackRef.current, requestApproval, reviews)
            || sendingVerdict() || verdicts.waiting().length) {
            throw new Problem(`Sidelit ${updateVersion} is installed and applies the next time Sidelit opens. Something changed while it installed, so Sidelit did not restart.`,
              "Choose Install & Restart again to be asked about what is unsaved now, or Quit.");
          }
        };
        checkRestart();
        // What arrived while the update came down is kept too.
        await requests.flush().catch(() => {});
        await reading.flush(true);
        checkRestart();
        await api.restartAfterUpdate();
      } else await api.quit();
      exiting = true;
    } catch (e) { report(e); }
    finally {
      if (!exiting) {
        quitting.current = false;
        setLocked(false);
        setInstallingUpdate(false);
        journal.queue(sessionSnapshot(documents, workspaceRef.current, activeRef.current, [], savedUnsentRef.current));
      }
    }
  };
  // Clear History…, from the Requests tab and the action table: asks once, then removes the entries and the file.
  const clearHistory = async () => {
    if (modalBusy.current || quitting.current || (!requests.snapshot().length && !requests.broken)) return;
    modalBusy.current = true;
    try {
      if ((await ask(CLEAR_TITLE, CLEAR_DETAIL, ["Cancel", "Clear History"])) !== "Clear History") return;
      await requests.clear(feedback?.id);
    } catch (e) { report(e, "clear the request history"); }
    finally { modalBusy.current = false; }
  };
  const installOfferedUpdate = async (version: string) => {
    // Nightly reuses one archive URL. An offer left open overnight can hold yesterday's
    // signature. Refresh before asking about drafts, and never transfer consent to a new build.
    if (version.includes("-nightly.")) {
      const current = await checkUpdates(true);
      if (!current || current.version !== version || channelRef.current?.channel !== "nightly") return;
    }
    await quit(version);
  };
  const quitRef = useRef(quit);
  quitRef.current = quit;
  const surface: Surface = { dialog: !!(prompt || quick || palette || tool || sessionDialog || settingsDialog || serverDialog || remoteDialog || setupDialog || diagram || (scorroPath && !inReader) || pdf), panel: feedbackOpen || reviewOpen, busy: locked || !initialized, settings: settingsDialog };
  const historyFacts = (dialog: boolean): HistoryFacts => ({
    doc: !!doc, serverUrl: !!serverUrl, format: doc?.format, mode: doc?.mode, editing, comparison: comparison?.kind, notes: reviewOpen, dialog, remote: docMachine, clipboard,
  });
  const actionRef = useRef((action: string, source?: "toolbar" | FromPalette) => {});
  actionRef.current = (action, source) => {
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
    // What the sidebar lists is a view, like the sidebar itself: it works behind a panel. Only a machine listed now.
    if (action.startsWith(MACHINE_ENTRY)) {
      const machine = action.slice(MACHINE_ENTRY.length) || undefined;
      if (switcher && !surface.dialog && (!machine || machinesOf(remote).includes(machine))) showMachine(machine);
      return;
    }
    // One check for a key and a menu item: no dialog, no lock, and no request panel for what it does not serve.
    if (surfaceBlocks(action, surface)) return;
    // The menu greys these out, but a key or a late event can still arrive.
    if (whyOff(action, facts)) return;
    if (action === "back" || action === "forward") {
      const spot = action === "back" ? trail.back() : trail.forward();
      const target = spot && documents.get(spot.path);
      if (!spot || !target) return;
      activeRef.current = spot.path;
      setActive(spot.path);
      setServerUrl("");
      setCompare(null);
      pointTo(spot.path, { restore: inView(spot, target) });
    }
    if (action === "show-me" || action === "use-evidence") evidence.run();
    if (action === "new") void newFile();
    if (action === "save-as") void copy(false);
    if (action === "export-html" || action === "print") void exportPage(action);
    if (action === "palette") {
      // macOS can deliver ⌘K through the native menu before the webview sees a key.
      if (source !== "toolbar" && editLink.current?.()) { setSelection(null); return; }
      setPalette({ focus: document.activeElement, restore: doc && richMarkdown && !editing ? rememberReadSelection(doc) : undefined });
    }
    if (action === "quick") setQuick("names");
    if (action === "search") setQuick("contents");
    if (action === "session") setSessionDialog(true);
    if (action === "settings") setSettingsDialog(true);
    if (action === "updates") void checkUpdates(true);
    if (action === "command-line" || action === "agents") setSetupDialog(action);
    if (action === "close" && activePdf) closePdfTab(activePdf.id);
    if (action === "close" && doc) void close(doc);
    if (action === "save" && (!inReader || (doc && dirty(doc)))) void save();
    if (action === "open" || action === "folder")
      void api.choose(action === "folder").catch(report);
    if (action === "clipboard") void openClipboard();
    if (action === "remote") setRemoteDialog({});
    if (action === "compare") setTool("compare");
    if (action === "links") setTool("links");
    if (action === "shortcuts") setTool("shortcuts");
    if (action === "diagnostics") void copyDiagnostics().then(() => say("Diagnostics copied.")).catch((e) => report(e, "copy the diagnostics"));
    if (action === "server") setServerDialog(true);
    if (action === "notes") { dismissFeedback(); setReviewOpen(value => !value); }
    if (action === "request") resumeFeedback();
    if (action === "clear-history") void clearHistory();
    // The toolbar button also puts the panels away; the key and the menu only toggle, so a request being typed stays.
    if (action === "inspect") setInspect(value => !value);
    if (action === "refresh") { setPreviewRefresh(value => value + 1); if (doc && !clipboard) void documents.refresh(doc.path).catch(report); }
    if (action === "sidebar") toggleSidebar();
    if (action === "machines" && switcher) openMachineMenu();
    if (action === "mode-read") showRead();
    if (action === "mode-edit") showEdit();
    if (action === "mode-source") showSource();
    if (action === "mode-toggle") toggleMode();
    if (action === "scorro" && doc && !inReader) {
      const restore = typeof source === "object" ? source.restore : rememberReadSelection(doc);
      startScorro(doc.path, restore);
    }
    if (activePdf && !serverUrl && (action === "find" || action === "find-next" || action === "find-prev")) {
      pdfFind.current?.(action === "find" ? undefined : action === "find-next" ? 1 : -1);
      return;
    }
    if (action === "find") { if (inReader) readerFind.current?.(); else openFind(); }
    if (action === "find-next" || action === "find-prev") { setBarSelected("find"); stepFind(action === "find-next" ? 1 : -1); }
    if (action === "change-next" || action === "change-prev") { setBarSelected("changes"); stepChange(action === "change-next" ? 1 : -1); }
    if (action === "stop-next" || action === "stop-prev") { setBarSelected("walk"); stepThroughWalk(action === "stop-next" ? 1 : -1); }
    // The same setters as the old Actions menu: nothing here touches an editor or a document.
    const change = appearanceChange(action);
    if (change) chooseAppearance(change);
    if (action === "font-plex" || action === "font-system") chooseFont("uiFont", action === "font-plex" ? "sidelit" : "system");
    if (action === "size-up") changeSize(1);
    if (action === "size-down") changeSize(-1);
    if (action === "size-reset") setSize(DEFAULT_FONT_SIZE);
    if (action === "full-width") setFullWidth(value => !value);
    if (action === "notify") setNotify(value => !value);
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
      if (openScorroRef.current && readerFile(file)) editEntry.current.arm(file.path);
      activate(file.path, false);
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
      documents.open(file, openScorroRef.current && readerFile(file) ? "reader" : "rendered");
      activateTab(file.path);
      setReviewOpen(false);
    } catch (e) { report(e); }
    finally { modalBusy.current = false; }
  };
  const copy = async (resolveConflict: boolean) => {
    if (!doc || modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      // A code or other text file is read only, here or on another machine; Save As is off for it, and a late menu
      // event goes no further.
      if (clipboard || doc.format === "text") return;
      if (isRemote(doc.path)) {
        // A copy on this Mac, through the same native Save dialog, with only the file name suggested. The tab on the
        // other machine stays as it is; the copy is a new local document that does not follow it.
        const file = await api.copy(null, doc.text, name(doc.path));
        if (!file) return;
        documents.open(file, inReader && readerFile(file) ? "reader" : doc.mode);
        activate(file.path, inReader);
        say("Saved a copy on this Mac.", `It does not follow changes on ${machineOf(doc.path)}.`);
        return;
      }
      checkDraft(doc.path);
      const now = documents.get(doc.path) ?? doc;
      const file = await api.copy(now.path, now.text);
      if (!file) return;
      documents.open(file, inReader && readerFile(file) ? "reader" : doc.mode);
      activate(file.path, inReader);
      if (resolveConflict) {
        if (documents.get(doc.path)?.revision === now.revision)
          await documents.refresh(doc.path, true);
        else say("Copy saved.", "The original draft has newer edits and was kept.");
      }
    } catch (e) {
      report(e);
    } finally {
      modalBusy.current = false;
    }
  };
  // Export as HTML and Print take the draft as it stands and draw it as Read does, off screen (export-draw.tsx). They
  // write nothing to the document: Export writes a new file the person chooses in a native dialog, and Print hands the
  // window to the system's print dialog with only that page showing.
  const exportPage = async (action: "export-html" | "print") => {
    if (!doc || clipboard || modalBusy.current || quitting.current) return;
    modalBusy.current = true;
    try {
      const now = documents.get(doc.path) ?? doc;
      const drawing = await import("./export-draw");
      if (action === "print") {
        await drawing.preparePrint(now.path, now.text);
        await api.printPage();
        return;
      }
      const html = await drawing.exportHtml(now.path, now.text, name(now.path).replace(/\.[^.]*$/, ""));
      if (await api.exportHtml(html, name(now.path))) say("Exported the page as HTML.", "It is one file, with its images inside, and runs nothing when opened.");
    } catch (e) { report(e, action === "print" ? "print the page" : "export the page"); }
    finally { modalBusy.current = false; }
  };
  // Read, from the button or the key. The fidelity gate can keep the file in Source;
  // then nothing changed, and an open comparison stays.
  const readInScorro = !!doc && openScorro && readerFile(doc) && !comparison && !serverUrl;
  const showRead = () => {
    if (!doc) return;
    if (readInScorro) {
      if (inReader) return;
      setEditing(false);
      startScorro(doc.path, rememberReadSelection(doc));
      return;
    }
    if (reason || sizeOff(doc, "read")) return;
    if (mode === "rendered") setEditing(false);
    else {
      documents.setMode(doc.path, "rendered", true);
      // A document over the size limit opened without the gate: say why it stays in Source.
      if (!readApplies(documents.get(doc.path)?.mode)) { const why = documents.get(doc.path)?.reason; if (why) say(why); return; }
    }
    if (closesComparison("read", comparison?.kind)) setCompare(null);
  };
  const showEdit = () => {
    if (!doc || readOnly(doc) || (!editing && sizeOff(doc, "edit"))) return;
    if (inReader) closeScorro();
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
    if (inReader) closeScorro();
    documents.setMode(doc.path, "source");
    const result = inReader && scorroSession?.target?.search;
    if (result) pointTo(doc.path, { heading: { index: 0, line: result.line } });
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
    if (mode === "source" && !inReader) showRead();
    else showSource();
  };
  // What the bar above the document can show, and which of them its Previous and Next step.
  const changesShown = !!(doc && reviewBase && changeSet && !doc.pending && !comparison && !serverUrl);
  const findable = richMarkdown;
  const findShown = !!(find.open && findable);
  const barActive: BarKind[] = [...(walk ? ["walk" as const] : []), ...(changesShown ? ["changes" as const] : []), ...(findShown ? ["find" as const] : [])];
  const barKind = pickKind(barActive, barSelected);
  // What applies right now. The toolbar's reasons and the native menu's greyed items both come from this.
  const facts: Facts = {
    pdf: !!activePdf, canBack: trail.canBack, canForward: trail.canForward,
    doc: !!doc, serverUrl: !!serverUrl, format: doc?.format, reason, length: doc?.text.length, editing, findable: inReader || !!findable || (!!activePdf && !serverUrl),
    findOpen: activePdf ? pdfMatches !== undefined : find.open,
    walk: !!walk, findCount: activePdf ? pdfMatches : findCount, walkAt: walk ? { index: walk.index, length: walk.stops.length } : undefined, mode, changesShown, size, checkingUpdate, target: !!(doc || serverUrl || feedback),
    pairing: !!evidence.cancel, selectionWhy: comparison ? "Close the comparison first" : evidence.reason,
    clipboard, readInScorro, stagedPlan: doc?.stagedPlan, comparing: !!comparison, remote: docMachine, remoteRequest: remoteRequestWhy, requests: requestHistory.length || (requests.broken ? 1 : 0),
  };
  // A confirmed link or a file chosen outside the window can replace the active tab while reading.
  // Native dialog close would restore focus to the old tab, or nowhere if that editor has gone.
  const scorro = doc && doc.path === scorroPath && !whyOff("scorro", facts) ? doc : undefined;
  useLayoutEffect(() => {
    // Resolve the ordinary Read/Source choice against the latest revision,
    // even if another Reader visit left this tab in the background.
    if (doc?.editorPending && !scorro) documents.setMode(doc.path, "rendered");
  }, [doc, scorro]);
  useLayoutEffect(() => {
    if (!scorroPath || scorro) return;
    closeScorro();
    tabStrip.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
  }, [scorroPath, scorro, closeScorro]);
  const pairingAction = evidence.cancel && !serverUrl && (doc?.format === "markdown" || doc?.format === "text")
    ? "use-evidence" : findable && !editing ? "show-me" : undefined;
  const askSelection = (!!serverUrl || (!clipboard && doc?.format !== "text")) && (!docMachine || remoteReady);
  useKeyHandler({
    cancelEvidence: evidence.cancel,
    actionRef, surface, facts, dialogOpen: surface.dialog, reviewOpen, feedbackOpen, reviewAttachmentId, inspect, selection,
    findOpen: find.open, findable, closeNotes: () => setReviewOpen(false), dismissFeedback, closeFind,
    machineMenu: switcher ? openMachineMenu : undefined,
  });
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
  const shownMode = inReader ? "read" : shownChoice(mode, editing, comparison?.kind);
  // Saved reading places are available before a folder is open.
  const nothingOpen = !workspace && !doc && !serverUrl;
  // This Mac and every other machine, each with its state in words and what waits there, for the switcher and the palette.
  const waitingReviews = verdictList.filter(reviewOpenFor);
  const machineList = machineRows(remote, waitingReviews, workspace, remote.looks.tints);
  const machineFilesShown = switcher && (!!shownMachine || remote.looks.shows === "all");
  const native = JSON.stringify(menuState(NATIVE_IDS, facts, { appearance, font: legacyFont(fonts.uiFont.choice), sidebar, mode: shownMode === "source" ? "source" : "rendered", editing: shownMode === "edit", inspecting: inspect, fullWidth, notify, shown }, surface));
  // The menu bar is native and only mirrors the window. If the call fails the menu keeps its last state.
  useEffect(() => { void api.setMenuState(JSON.parse(native)).catch(() => {}); }, [native]);
  useEffect(() => {
    const next = selectOnArrival(barBefore.current, barActive, barSelected);
    barBefore.current = barActive;
    if (next !== barSelected) setBarSelected(next);
  }, [barActive.join()]);
  // With the Changes bar up, the note about the last change to the text rides in its row, not in a footer of its own.
  const noticeInBar = !!doc && !serverUrl && barKind === "changes" && !!doc.notice && doc.notice !== "Saved";
  const changesBarParts = changesShown && changeSet ? changesBar({
    notice: noticeInBar ? doc!.notice : undefined, excludedDraft,
    changes: changeSet.changes, index: changeNav.index, source: scope ? "request" : doc!.reviewFrom, label: doc!.reviewLabel,
    onShowAll: scope && doc!.review && doc!.review.text !== scope.before.text ? () => setRequestScope(undefined) : undefined,
    // While the marks are behind the text, a new paragraph has no place in them yet; that is not this notice.
    unmapped: changesUnmapped && !changes.behind && doc!.format === "markdown" && mode === "rendered",
    canUndo: reverted?.path === doc!.path && reverted.after === doc!.text,
    onGo: (index) => { if (doc!.format === "html" && mode === "rendered") documents.setMode(doc!.path, "source"); goToChange(index); },
    // A read-only document cannot be changed, so there is nothing to revert; Mark reviewed still works.
    onRevert: excludedDraft || readOnly(doc!) ? undefined : revertCurrent,
    onUndo: () => { if (reverted) { typed.current = undefined; documents.edit(doc!.path, reverted.before); setReverted(undefined); } },
    onCompare: () => setCompare({ path: doc!.path, kind: "review", disk: reviewBase!, opened: doc!.disk.hash }),
    // Only the changes the bar showed can be marked reviewed.
    onDone: () => {
      if (!changesAsShown()) return;
      setReverted(undefined);
      setRequestScope(undefined);
      documents.markReviewed(doc!.path, reviewBase!);
    },
  }) : undefined;
  // Previous and Next count the changes as they are now, which may be ahead of the ones drawn.
  const changesParts = changesBarParts && { ...changesBarParts, step: { ...changesBarParts.step, onPrev: () => stepChange(-1), onNext: () => stepChange(1) } };
  const walkParts = walk ? walkBar({ walk, onStep: stepThroughWalk, onDone: () => setWalk(undefined) }) : undefined;
  const findParts = findShown ? findBar({ query: find.query, count: findCount, index: find.index, focus: find.focus,
    onQuery: query => setFind(old => ({ ...old, query, index: 0, nonce: old.nonce + 1 })), onStep: stepFind, onClose: closeFind }) : undefined;
  const barParts = barKind === "changes" ? changesParts : barKind === "walk" ? walkParts : barKind === "find" ? findParts : undefined;
  // A note about the page in front of the person, in the status bar. It has no action.
  const statusNotes = !doc || comparison || serverUrl ? [] : [
    ...(mode === "rendered" && /^(---|\+\+\+)[ \t]*\r?\n/.test(doc.text) ? [clipboard ? "Use Source to see the frontmatter." : "Frontmatter is kept unchanged. Use Source to edit metadata."] : []),
    ...(reason ? [`${reason} No content has been removed.`] : []),
  ];
  if (arrival) statusNotes.unshift(`${name(arrival.path)} arrived.`);
  // Save is the one primary action when there is something to save. A conflict
  // makes Compare primary until it is open; a no-op save stays safe.
  const saveButton = doc && !doc.stagedPlan ? saveState(doc, comparison?.kind === "conflict") : undefined;
  // The Save button leaves when its save finishes. Focus it held goes to the active tab, not to the page.
  const savedFromButton = useRef(false);
  const bar = toolbarItems({
    doc: !!doc, serverUrl: !!serverUrl, request: !!feedback, format: doc?.format, inspecting: inspect,
    notes: reviewState.record.notes.length, notesError: !!reviewState.error, notesOpen: reviewOpen, saveLabel: saveButton?.label,
    clipboard, remote: !!docMachine && !remoteReady,
  }, shown);
  useEffect(() => {
    if (bar.save || !savedFromButton.current) return;
    savedFromButton.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(".tab.active > button")?.focus();
  }, [bar.save]);
  // Said once per app version: dismissing it, or choosing Update, lets it go until the next version.
  const setupWords = noticeWords(agentSetup, noticeSeen);
  const seeNotice = (version: string) => { writeNoticeSeen(version); setNoticeSeen(version); };
  const offered = () => { writeWelcomeOffered(); setWelcomeOffer(false); };
  const status = statusBar({
    doc: !!doc, serverUrl: !!serverUrl, kind: doc ? documentKind(doc) : undefined, notice: noticeInBar ? "" : doc?.notice ?? "", update: !!updateNotice, waiting: !!remote.notice, setup: !!setupWords, recovery: recoveryNotice === "due" && recovery.enabled && initialized,
    clipboard, notes: statusNotes.length, crlf: !!doc?.text.includes("\r\n"), remote: !!docMachine,
  }, shown);
  const docStatus = docMachine ? remote.states[docMachine] : undefined;
  // Said once, the first time recovery is on without the person having chosen it.
  const recoveryFooter: RecoveryFooter | undefined = recoveryNotice === "due" && recovery.enabled && initialized ? {
    words: RECOVERY_NOTICE_WORDS,
    onOpen: () => { noteRecovery("seen"); setSessionDialog(true); },
    onDismiss: () => noteRecovery("seen"),
  } : undefined;
  const setupFooter: SetupFooter | undefined = setupWords && agentSetup ? {
    words: setupWords,
    onUpdate: () => { seeNotice(agentSetup.version); setSetupDialog("agents"); },
    onDismiss: () => seeNotice(agentSetup.version),
  } : undefined;
  const waitingNotice = remote.notice;
  const waitingFooter: WaitingFooter | undefined = waitingNotice ? {
    words: waitingWords(waitingNotice),
    // Show switches the sidebar to the machine with documents waiting, or, when several have some, to All machines,
    // which lists what waits on each first. Either way every list the notice counted is then on screen.
    onShow: () => {
      machines.announce();
      if (waitingNotice.machines.length > 1) { machines.setShows("all"); showMachine(shownMachine, true); }
      else showMachine(waitingNotice.machines[0], true);
    },
    onDismiss: () => machines.announce(),
  } : undefined;
  const remoteFooter: RemoteFooter | undefined = doc && docMachine ? {
    machine: docMachine, path: remotePath(doc.path),
    connected: docStatus?.state === "connected", connecting: docStatus?.state === "connecting",
    words: stateWords(docStatus, docMachine), lost: remote.lost.includes(doc.path), older: remote.older.includes(doc.path),
    agents: remoteAgent?.install ? remoteAgent.why : undefined,
    onReconnect: () => reconnect(docMachine),
    onReopen: () => void openChosen(doc.path).catch(report),
  } : undefined;
  // The bars that arrive and go sit below the document, so nothing above them moves.
  const conflictShown = !!(doc && doc.pending && !serverUrl && documentKind(doc));
  const stack = barStack({ conflict: conflictShown, review: !!verdict, document: !!(barKind && barParts), footer: status.visible });
  const reviewBar = verdict && doc ? <VerdictBar review={verdict} doc={doc} store={verdicts} notesOpen={verdictNotesOpen}
    onNotes={() => { if (verdictNotesOpen) setVerdictNotes(undefined); else { setFeedbackOpen(false); setReviewOpen(false); setVerdictNotes({}); } }} /> : null;
  const conflictBar = conflictShown && doc ? (
    <ConflictBar kind={documentKind(doc)!} error={doc.pending!.error} comparing={!!comparison} canCompare={!!doc.pending!.snapshot}
      onCompare={() => setCompare(comparison ? null : doc.pending?.snapshot ? { path: doc.path, kind: "conflict", disk: doc.pending.snapshot, opened: doc.disk.hash } : null)}
      onReload={() => void reload()} onCopy={() => void copy(true)} />
  ) : null;
  const documentBar = barKind && barParts
    ? <DocumentBar active={barActive} selected={barKind} onSelect={setBarSelected} step={barParts.step} body={barParts.body} actions={barParts.actions} />
    : null;
  const footerBar = status.visible && (!readingWindow || !!updateNotice || !!waitingFooter || !!setupFooter || !!recoveryFooter ||
    !!doc?.notice || (remoteFooter && !remoteFooter.connected)) ? (
    <StatusFooter status={status} doc={doc} serverUrl={serverUrl} updateNotice={updateNotice} update={update}
      checkingUpdate={checkingUpdate} notes={statusNotes} mark={doc ? documentMarks.get(doc.path) : undefined} remote={remoteFooter} waiting={waitingFooter} setup={setupFooter} recovery={recoveryFooter}
      onInstall={(version) => void installOfferedUpdate(version)} onDismissUpdate={() => setUpdateNotice("")} />
  ) : null;
  const actions = {
    editWhy: whyOff("mode-edit", facts),
    canSave: !!doc && dirty(doc) && !doc.saving && !whyOff("save", facts),
    canSaveAs: !whyOff("save-as", facts),
    action: (id: string) => actionRef.current(id, "toolbar"),
  };
  const searchOrigin = scorroSession?.target?.search?.from;
  const readerView = scorro && scorroSession && (
    <ReadingView key={scorroSession.key} reading={reading} preferences={readingPreferences} file={scorroSession.file} doc={scorro}
      workspace={inReader ? {
        ...actions, tabbed: showTabs, sidebar, path: scorro.path, origin: readerOrigin,
        macText: import.meta.env.SIDELIT_PLATFORM === "darwin" && !scorroSession.target
          ? { enabled: macText, set: setMacText } : undefined,
        back: searchOrigin && documents.get(searchOrigin.path) ? () => {
          const origin = searchOrigin;
          const previous = documents.get(origin.path);
          if (previous && readingTab(previous)) activate(origin.path, true, { restore: origin });
          else if (previous) activateTab(previous.path);
        } : undefined,
        find: readerFind, close: () => void close(scorro),
      } : undefined}
      direct={!!scorro.editorPending} target={scorroSession.target} visit={(path, target) => void openReading(path, true, target)}
      onRemoteLink={openRemoteLink}
      title={name(scorro.path)} onClose={() => {
        if (inReader) { showSource(); return; }
        const restored = scorroSession.restore?.(scorro);
        if (!restored && richMarkdown && !editing && selection?.type === "text") captureSelection(null);
        closeScorro();
        if (scorro.editorPending) tabStrip.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
      }} />
  );
  const strip = showTabs && (
    <nav className="tabs" aria-label="Open documents" ref={tabStrip}>
      {tabs.map(item => {
        const pdf = "id" in item ? item : undefined;
        const document = "id" in item ? undefined : item;
        const id = tabId(item);
        const path = item.path ?? id;
        const title = pdf?.file.name ?? name(path);
        const machine = machineOf(path);
        const label = title + (machine ? " on " + machine : "");
        const dismiss = () => { if (document) void close(document); else closePdfTab(id); };
        return <div key={id} className={`tab${active === id ? " active" : ""}`}>
          <button title={machine ? whereOn(path) : isClipboard(path) ? title : path}
            aria-current={active === id ? "page" : undefined}
            onClick={() => activateTab(id)}
            onKeyDown={e => {
              if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                dismiss();
              }
            }}>
            <Icon type="file" /><span>{title}</span>
            {machine && <span className="tab-machine">{remote.looks.tints[machine] && <MachineGlyph tint={remote.looks.tints[machine]} />}on {machine}</span>}
            {document?.arrival && <Mark kind="arrival" />}
            {documentMarks.has(path) && <Mark kind={documentMarks.get(path)!} />}
          </button>
          <button className="tab-close" tabIndex={-1} title={"Close " + label} aria-label={"Close " + title}
            aria-description={machine ? "On " + machine : undefined}
            onClick={dismiss}><Icon type="close" /></button>
        </div>;
      })}
    </nav>
  );
  return (
    <div data-workspace={openScorro || undefined} className={readingWindow ? "app scorro" : "app"} data-paper={readingWindow ? paper : undefined} data-reading={inReader || undefined} data-home={home || undefined} inert={locked || !initialized}>
      {openScorro && strip}
      {!readingWindow && <Contained name="The toolbar" note="Save is in the File menu." className="contained-bar">
      <Toolbar
        title={openScorro && !showTabs && doc && <span className="editor-title">{name(doc.path)}{docMachine && " on " + docMachine}</span>}
        actions={openScorro && doc && !serverUrl && <>
          <ReadingTools key={doc.path} workspace={{ ...actions, editor: true, readWhy: whyOff("mode-read", facts) }} />
          {!showTabs && <button className="icon-button" title="Close document" aria-label="Close document" onClick={() => void close(doc)}><Icon type="close" /></button>}
        </>}
        bar={bar}
        sidebar={sidebar}
        onToggleSidebar={toggleSidebar}
        report={report}
        onDevServer={() => setServerDialog(true)}
        requestMark={requestMark}
        requestWord={requestWord}
        hasSelection={!!selection}
        hasRequest={!!feedback}
        requestBegun={requestBegun}
        unsentRequest={unsentFeedback}
        requestOpen={feedbackOpen}
        onRequest={resumeFeedback}
        notesCount={reviewState.record.notes.length}
        notesError={!!reviewState.error}
        notesOpen={reviewOpen}
        onNotes={() => { dismissFeedback(); setReviewOpen(value => !value); }}
        inspect={inspect}
        onInspect={() => { setFeedbackOpen(false); setReviewOpen(false); setInspect((value) => !value); }}
        saveButton={saveButton}
        saveWhy={saveWhy(!!doc?.saving, saveButton?.title, surface)}
        onSaveFocus={() => { savedFromButton.current = true; }}
        onSaveBlur={() => { savedFromButton.current = false; }}
        onSave={() => void save()}
        onPalette={() => actionRef.current("palette", "toolbar")}
        modes={!!doc && !serverUrl}
        shownMode={shownMode}
        readWhy={whyOff("mode-read", facts)}
        editWhy={whyOff("mode-edit", facts)}
        onRead={showRead}
        onEdit={showEdit}
        onSource={showSource}
        serverUrl={serverUrl}
        onCloseServer={() => setServerUrl("")}
      />
      </Contained>}
      <div className="layout" onKeyDown={event => {
        if (event.key !== "Escape" || !readingWindow || !sidebar || event.defaultPrevented) return;
        if (event.target instanceof Element && event.target.closest(".sidebar, .home-bar, .pdf-reader")) {
          setLibraryOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>('button[aria-label="Library"]')?.focus();
        }
      }}>
        {sidebar && (
          <Contained name="The sidebar" className="contained-bar">
          <Sidebar
            asideRef={setSidebarElement}
            width={width}
            setWidth={setWidth}
            workspace={workspace}
            nothingOpen={!home && nothingOpen && !machineFilesShown && !waitingPlaces.length && !places.length && sidebarView !== "reading"}
            reading={<Contained name="The reading list"><ReadingList onPdf={choosePdf} places={places} docs={docs} refresh={refresh}
              remote={remote} waiting={visibleWaiting} preferences={readingPreferences[0]}
              active={activePdf?.path ?? active} workspace={workspace} onOpen={openReading}
              onForget={row => { hideWaiting(row.path); void reading.forget(row.path); }} onClear={() => void clearReading()} beforeCheck={() => reading.flush()} /></Contained>}
            view={readingWindow && sidebarView === "outline" ? "files" : sidebarView}
            readingView={readingWindow}
            setView={setSidebarView}
            gitFiles={gitFiles}
            requestCount={requestHistory.length}
            requests={requests}
            docPath={doc?.path}
            hasDoc={!!doc}
            serverUrl={serverUrl}
            outline={outline}
            onPickHeading={pickHeading}
            details={shown["request-details"]}
            requestsNote={!requestsNoted.current}
            onRequestsNoted={noteRequests}
            onInspect={() => { setFeedbackOpen(false); setReviewOpen(false); }}
            report={report}
            onReveal={revealFeedback}
            onClearHistory={() => void clearHistory()}
            onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)}
            onOpenChanged={openChanged}
            active={active}
            refresh={refresh}
            open={path => open(path, { preferReader: true })}
            gitMarks={gitMarks}
            documentMarks={documentMarks}
            switcher={switcher ? <MachineSwitcher rows={machineList} chosen={shownMachine} shows={remote.looks.shows} newer={!!remote.looks.newer}
              open={machineMenu} setOpen={setMachineMenu} onChoose={(machine) => { if (machine) machines.announce(machine); showMachine(machine); }} onShows={(shows) => machines.setShows(shows)}
              onTint={(machine, tint) => machines.setTint(machine, tint)} onRetry={reconnect} onConnect={() => setRemoteDialog({})} /> : undefined}
            files={machineFilesShown ? { list: <MachineFiles machine={shownMachine} shows={remote.looks.shows} remote={remote} reviews={waitingReviews}
              docs={docs} active={active} tints={remote.looks.tints} report={report}
              onTake={async (machine, entry) => { await api.remoteTake(machine, entry.id); }}
              onActivate={activateTab}
              onOpen={async (id) => { if (!(await openChosen(id))) throw new Problem("Nothing was opened.", "Sidelit was not allowed to read it."); }}
              onUngranted={(machine) => machines.ungranted(machine)} />,
              hideLocal: !!shownMachine, localLabel: shownMachine ? undefined : workspace ? name(workspace) : "No folder open" } : undefined}
            changedHere={!shownMachine}
          />
          </Contained>
        )}
        <main className="main" onClickCapture={event => {
          if (!readingWindow || !sidebar || winWidth > 720 || !(event.target instanceof Element)) return;
          if (!event.target.closest('button[aria-label="Library"], button[aria-label="Contents"]')) setLibraryOpen(false);
        }} onMouseUpCapture={event => {
          if ((event.button !== 3 && event.button !== 4) ||
            !(event.target as Element).closest(".rich-editor, .source-editor, .preview-shell")) return;
          event.preventDefault();
          event.stopPropagation();
          actionRef.current(event.button === 3 ? "back" : "forward");
        }}>
          {!openScorro && strip}
          <Contained name="The document view" note={doc ? "Your draft is kept, and Save still works." : undefined}
            resetKey={`${active}\n${serverUrl}\n${mode}\n${comparison?.kind ?? ""}`} className="contained-fill">
          {activePdf && !serverUrl ? (
            <PdfTrial key={activePdf.id} preparation={pdfPreparation} file={activePdf.file} position={activePdf.position}
              workspace={{ openNotes: () => annotations.open(activePdf.path ?? activePdf.id), find: pdfFind, findCount: setPdfMatches, sidebar, toggleSidebar, tabbed: showTabs, action: actions.action }}
              onClose={() => closePdfTab(activePdf.id)} />
          ) : inReader && readerView ? readerView : doc?.editorPending ? null : doc ? (
            <>
              {comparison ? (
                <>
                  <div className="comparison-help">
                    <span>{comparison.kind === "conflict" ? "Edit your draft or use a change arrow to take disk text. Save Merged checks the disk again before writing." : `${scope ? "The version when you sent this request" : doc.reviewFrom === "commit" ? doc.reviewLabel ?? "The last commit" : "The version you last reviewed"} and ${scope ? "the version on disk" : "your current text"}. Both panes are read only.`}</span>
                    {comparison.kind === "conflict" && doc.pending?.snapshot && doc.pending.snapshot.hash !== comparison.disk.hash && <button onClick={() => setCompare({ ...comparison, disk: doc.pending!.snapshot! })}>Refresh disk pane</button>}
                    {(comparison.kind === "review" || !documentKind(doc)) && <button onClick={() => setCompare(null)}>Back to draft</button>}
                  </div>
                  <div className="compare-labels">
                    <span>{comparison.kind === "review" ? (scope ? "When the request was sent" : doc.reviewFrom === "commit" ? doc.reviewLabel ?? "Last commit" : "Last reviewed version") : doc.pending?.error ? "Last available disk version" : "Reviewed disk version"} · read only</span>
                    <span>{comparison.kind === "review" ? (scope ? "On disk · read only" : "Current text · read only") : "Your draft · editable"}</span>
                  </div>
                  <Suspense
                    fallback={
                      <div className="loading"><Waiting word="Loading comparison…" /></div>
                    }
                  >
                    <Source
                      key={`${doc.path}:${comparison.kind}`}
                      path={doc.path}
                      text={comparison.kind === "review" && scope ? doc.disk.text : doc.text}
                      original={comparison.disk.text}
                      theme={resolved}
                      fontSize={size}
                      fontFamily={codeFont}
                      caret={caretBlink}
                      readOnly={comparison.kind === "review"}
                      history={history}
                      onChange={(text) => typeInto(doc.path, text)}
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
                    <div className="loading"><Waiting word="Loading source editor…" /></div>
                  }
                >
                  <Source
                    reading={reading}
                    key={doc.path}
                    path={doc.path}
                    text={doc.text}
                    theme={resolved}
                    fontSize={size}
                    fontFamily={codeFont}
                    caret={caretBlink}
                    readOnly={readOnly(doc)}
                    history={history}
                    onChange={(text) => typeInto(doc.path, text)}
                    onTextSelection={clipboard || (doc.format === "text" && (!evidence.cancel || docMachine)) ? undefined : captureSelection}
                    changes={excludedDraft ? undefined : changeSet}
                    changeNav={changeNav}
                    jump={jump?.path === doc.path ? jump : undefined}
                    onJumpMissed={jumpMissed}
                    follow={!!walk}
                    onLink={(href) => followRemoteLink(doc.path, href)}
                  />
                </Suspense>
              ) : doc.format === "mdx" ? (
                <div className="mdx-split">
                  <Suspense fallback={<div className="loading"><Waiting word="Loading source editor…" /></div>}>
                    <Source
                      reading={reading}
                      key={doc.path}
                      path={doc.path}
                      text={doc.text}
                      theme={resolved}
                      fontSize={size}
                      fontFamily={codeFont}
                      caret={caretBlink}
                      history={history}
                      onChange={(text) => typeInto(doc.path, text)}
                      onTextSelection={captureSelection}
                      changes={excludedDraft ? undefined : changeSet}
                      changeNav={changeNav}
                      jump={jump?.path === doc.path ? jump : undefined}
                    />
                  </Suspense>
                  <Preview
                    key={doc.path}
                    path={doc.path}
                    source={doc.text}
                    reading={reading}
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
                <Suspense fallback={<div className="loading"><Waiting word="Loading document…" /></div>}>
                  <Rich
                    reading={reading}
                    key={doc.path}
                    path={doc.path}
                    text={doc.text}
                    refresh={(isRemote(doc.path) ? remoteRefresh[doc.path] ?? 0 : refresh) + previewRefresh}
                    onChange={(text) => typeInto(doc.path, text)}
                    onError={report}
                    history={history}
                    editLink={editLink}
                    inspect={inspect}
                    onTextSelection={clipboard ? undefined : captureSelection}
                    onElementInspect={clipboard ? undefined : openFeedback}
                    evidence={!editing && !inspect ? evidence.drawings : undefined}
                    onDiagram={setDiagram}
                    editable={editing && !readOnly(doc)}
                    attachment={attachment}
                    reveal={reveal}
                    changes={excludedDraft ? undefined : changeSet}
                    changeNav={changeNav}
                    jump={jump?.path === doc.path ? jump : undefined}
                    onJumpMissed={jumpMissed}
                    onNote={record}
                    onChangesUnmapped={setChangesUnmapped}
                    search={find.open ? find : undefined}
                    onSearchCount={setFindCount}
                    follow={findShown || !!walk}
                    onLink={(href) => followRemoteLink(doc.path, href)}
                  />
                </Suspense>
              ) : (
                <Preview
                  key={doc.path}
                  path={doc.path}
                  source={doc.text}
                  reading={reading}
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
            <Welcome home={home ? { sidebar, toggleSidebar, preferences: readingPreferences[0],
              rows: readingRows(places, docs, new Set(), remote, visibleWaiting), open: row => void openReading(row, readingPreferences[0].resume),
              palette: () => actionRef.current("palette", "toolbar") } : undefined} onPdf={choosePdf} report={report} dark={home ? paper === "deep" || paper === "dusk" : dark} onNew={() => void newFile()} offer={welcomeOffer ? {
              onCommandLine: () => { offered(); setSetupDialog("command-line"); },
              onAgents: () => { offered(); setSetupDialog("agents"); },
              onDismiss: offered,
            } : undefined} />
          )}
          </Contained>
          <div className="messages-anchor">
          <MessageBar messages={messages}
            onDismiss={(id) => setMessages(old => dismissAt(old, id, 0).queue)}
            onDismissAll={() => setMessages([])} />
          </div>
          {evidence.cancel && <Contained name="Show me" className="contained-bar"><EvidenceBar cancel={evidence.cancel} /></Contained>}
          {stack.map(slot => <Fragment key={slot}>
            <Contained name={slot === "conflict" ? "The conflict bar" : slot === "review" ? "The review bar" : slot === "document" ? "The bar" : "The status bar"} className="contained-bar">
              {slot === "conflict" ? conflictBar : slot === "review" ? reviewBar : slot === "document" ? documentBar : footerBar}
            </Contained>
          </Fragment>)}
        </main>
        {/* Where the composer and Notes sit. A column beside the document when there is room; otherwise
            the slot has no box and they float over it. They are always rendered here, so crossing the
            width never remounts them. */}
        <div ref={setPanelSlot} className={"panel-slot" + (column ? " is-column" : "")} style={column ? { width: column } : undefined} />
      </div>
      {panelSlot && feedback && createPortal(<Contained name="The request" note="It is kept." resetKey={feedback.id} hidden={!feedbackOpen} box="feedback-panel"><FeedbackComposer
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
        currentDraft={draftNow}
        onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)}
        onSetUpAgents={() => setSetupDialog("agents")}
        claudeHostOlder={claudeHostOlder(own(remote.states, machineOf(feedback.document.path) ?? ""))}
        onCollect={isRemote(feedback.document.path) ? undefined : async (includeDraft) => {
          const now = includeDraft ? draftNow() : undefined;
          await reviews.save({ ...feedback, id: reviewEditingId ?? feedback.id, document: { ...feedback.document, unsavedChanges: now && now.bytes <= MAX_DRAFT_BYTES ? now.text : undefined } });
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
        onTarget={id => { targetChosen.current = true; setTargetId(id); rememberTarget(requestTargetKey(feedback), id); }}
        requests={requests}
        onClose={dismissFeedback}
      /></Contained>, panelSlot)}
      {panelSlot && createPortal(<Contained name="Notes" note="Saved notes are kept." hidden={!(reviewOpen && !locked)} box="review-panel"><ReviewPanel store={reviews} details={shown["request-details"]} open={reviewOpen && !locked} onClose={() => setReviewOpen(false)} isStale={isFeedbackStale}
        onExport={(notes) => void exportNotes(notes)}
        onOpenChange={(id, path) => void openFromRequest(id, path).catch(report)}
        onSetUpAgents={() => setSetupDialog("agents")}
        confirm={async (title, detail) => (await ask(title, detail, ['Cancel', 'Remove'])) === 'Remove'}
        onReveal={revealFeedback} onEdit={note => {
          if (feedback && reviewEditingId === note.id) { setReviewOpen(false); setFeedbackOpen(true); return; }
          if (feedback) { say('Finish or discard the current request before editing a saved note.'); return; }
          setFeedback(structuredClone(note)); setReviewEditingId(note.id); setCandidate(null); setReviewAttachmentId(undefined);
          setFeedbackAnchor(undefined); setReviewOpen(false); setFeedbackOpen(true);
        }} /></Contained>, panelSlot)}
      {panelSlot && verdict && createPortal(<Contained name="The review notes" note="They are kept." hidden={!verdictNotesOpen} box="review-panel">
        <VerdictNotes review={verdict} store={verdicts} open={verdictNotesOpen} focus={verdictNotes?.focus} onClose={() => setVerdictNotes(undefined)} /></Contained>, panelSlot)}
      <input ref={pdfPicker} hidden type="file" accept=".pdf,application/pdf" aria-label="Choose a PDF"
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) openPdfTab(file, ++pdfVisit.current);
          else pdfPreparation.cancel();
          event.target.value = "";
        }} />
      {pdf && <PdfTrial key={`pdf-${pdf.key}`} preparation={pdfPreparation} file={pdf.file} position={pdf.position} onClose={() => setPdf(undefined)} />}
      {!inReader && readerView}
      {diagram && <Contained name="The diagram" note="The document is not affected.">
        <DiagramView drawing={diagram.drawing} from={diagram.from} onClose={() => setDiagram(undefined)} />
      </Contained>}
      {remoteDialog && <Contained name="Open on Another Machine" note="Open documents are not affected.">
        <RemoteDialog remote={remote} at={remoteDialog ? remoteDialog.at : undefined} onStatus={applyStatus} onRoutes={(ssh) => machines.routes(ssh)} onRemember={(machine) => machines.remember(machine)} onForget={forgetMachine}
          onOpen={async (id) => { if (!(await openChosen(id))) throw new Problem("Nothing was opened.", "Sidelit was not allowed to read it."); }}
          onSeen={() => machines.announce()}
          onGranted={(machine, folder) => machines.granted(machine, folder)}
          confirm={async (title, detail) => (await ask(title, detail, ["Cancel", "Dismiss All"])) === "Dismiss All"}
          close={() => setRemoteDialog(false)} />
      </Contained>}
      <Dialogs
        machinesInUse={switcher}
        installingUpdate={installingUpdate}
        serverDialog={serverDialog}
        serverUrl={serverUrl}
        onServerOpen={(url) => { setCompare(null); setServerUrl(url); setServerDialog(false); }}
        onServerClose={() => setServerDialog(false)}
        selectionActions={selection && (askSelection || (pairingAction && !docMachine && !clipboard) || (verdict && reviewOpenFor(verdict))) && !feedbackOpen && !reviewOpen && !prompt && <SelectionActions selection={selection}
          evidence={pairingAction ? { id: pairingAction, why: whyOff(pairingAction, facts), run: () => actionRef.current(pairingAction) } : undefined}
          ask={askSelection} onAction={intent => openFeedback(selection, intent)}
          onNote={verdict && reviewOpenFor(verdict) ? () => {
            // The passage as it is now, captured once: later edits to the file never change it.
            const quote = (selectionSnapshot.current?.selection.text ?? selection.text).trim();
            const id = verdicts.addNote(verdict.id, quote);
            if (id) { setFeedbackOpen(false); setReviewOpen(false); setVerdictNotes({ focus: id }); }
          } : undefined} />}
        paletteEntries={palette ? buildEntries((id) => whyOff(id, { ...facts, historyReason: (() => { const t = historyTarget(palette.focus, historyFacts(false)); return t.kind === "none" ? t.reason : undefined; })() }) ?? blockedReason(id, { ...surface, dialog: false }), shown)
          .concat(switcher ? machineEntries(machineList, shownMachine) : []) : undefined}
        onPaletteRun={(id) => { setPalette(false); setTimeout(() => actionRef.current(id, palette || undefined), 0); }}
        onPaletteClose={() => setPalette(false)}
        quick={quick}
        workspace={workspace}
        open={path => open(path, { destination: {}, preferReader: true })}
        onQuickFind={(path, text, line) => open(path, { preferReader: true,
          search: { text, line, from: readerOrigin.current?.() } })}
        onQuickClose={() => setQuick(false)}
        tool={tool}
        doc={docMachine || clipboard ? undefined : doc}
        onToolClose={() => setTool(undefined)}
        onCompare={async (revision) => {
          if (!doc) return;
          const committed = await api.gitCommitted(doc.path, revision);
          if (!committed) throw new Problem(`${name(doc.path)} is not in ${revision}.`);
          if (committed.text === documents.get(doc.path)?.text) throw new Problem(`No changes since ${revision}.`);
          if (!documents.compareWithCommit(doc.path, committed, revision)) throw new Problem("This document changed. Try again.");
          setCompare(null);
          goToChange(0);
        }}
        onLinkGo={(problem) => { if (doc) pointTo(doc.path, { text: doc.mode === "source" ? problem.reference : problem.label || problem.reference }); }}
        sessionDialog={sessionDialog}
        recovery={recovery}
        recoveryStored={recoveryStored}
        startup={!initialized}
        restore={restore}
        changeRecovery={changeRecovery}
        onSessionClose={() => setSessionDialog(false)}
        settings={settingsDialog ? {
          readingPreferences, appearance, onAppearance: chooseAppearance, fonts, installed, onFontsOpen: showFonts, onFont: chooseFont, size, onSize: changeSize,
          fullWidth, onFullWidth: setFullWidth, caret: caretBlink, onCaret: setCaretBlink,
          shown, onShown: (name, on) => setShown(old => ({ ...old, [name]: on })),
          notify, onNotify: setNotify, recovery,
          openScorro, onOpenScorro: on => { setOpenScorro(on); windowStore.setItem(OPEN_SCORRO_KEY, String(on)); },
          version: agentSetup?.version,
          updateNotice: checkedChannel === channelChoice?.channel ? updateNotice : "",
          channel: channelChoice?.channel ?? "stable", channelNewer: channelChoice?.newer ?? null, onChannel: chooseChannel,
          // The same action as Sidelit → Check for Updates…, which stays live behind this dialog.
          onUpdates: () => actionRef.current("updates"),
          onRecovery: () => { setSettingsDialog(false); setSessionDialog(true); },
          close: () => setSettingsDialog(false),
        } : undefined}
        setupDialog={setupDialog}
        onSetupClose={() => setSetupDialog(undefined)}
        onAgentSetup={setAgentSetup}
        prompt={prompt}
        onPromptDone={(choice) => {
          const resolve = prompt!.resolve;
          setPrompt(undefined);
          resolve(choice);
        }}
      />
    </div>
  );
}
