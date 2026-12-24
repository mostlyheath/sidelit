// A fake Tauri backend for the browser suite. `installMock` runs in the page before the app loads
// (Playwright serializes it with `addInitScript`), so it must not use anything from this module's scope.
// It records every command the app invokes, with its arguments and result.
import type { AgentAnswer, AgentSetup, AgentTarget, ClaudeHook, RecoveryStatus, Session, CommandLine, DeliveryAck, PlaceState, Entry, GitFile, MachineWaiting, OpenRequest, PreviewAsset, RemoteListing, RemoteStatus, RequestReport, SaveResult, Snapshot, SystemFonts, WaitingEntry } from "../src/api";
import type { LinkTarget } from "../src/links";
import type { ReviewRecord } from "../src/review";
import type { Place } from "../src/reading";
import type { AnnotationData } from "../src/scorro/memory";
import type { SavedRequest } from "../src/request-history";

export interface MockConfig {
  clipboard?: string;
  /** The folder the app starts with; empty for none. */
  root: string;
  /** Every file on the fake disk, by absolute path. */
  files: Record<string, string>;
  /** Documents the app is asked to open at start, after the folder. */
  open?: string[];
  /** Pi sessions `agent_targets` lists. */
  targets?: AgentTarget[];
  /** Agents in this Mac's Rex panes `pane_targets` lists, each for a document its folder (`projectRoot`) holds. */
  panes?: AgentTarget[];
  /** Claude Code sessions on this Mac `claude_targets` lists, each with its Sidelit hook, for a document its folder
   * (`projectRoot`) holds. */
  claude?: AgentTarget[];
  /** Sidelit's folder for requests to Claude Code is there and cannot be used, or cannot be named: `claude_targets`
   * lists only its notice, not connected, and that only while this app's request entries are on
   * (`setup.requests.state` "current"), as claude.rs. */
  claudeFolder?: "unusable" | "missing";
  /** What `claude_answer` gives once the turn ended, for an Explain or Review sent from here. Default: none kept. */
  claudeAnswer?: AgentAnswer;
  /** Saved review baselines `load_baseline` returns, by path: the text a document was last reviewed at. */
  baselines?: Record<string, string>;
  /** What `git_status` reports as changed since the last commit. */
  git?: GitFile[];
  /** Saved notes `load_review` returns. */
  review?: ReviewRecord;
  /** The request history `load_history` returns, as the file kept across a restart; `historyNewer` is a newer Sidelit's format. */
  history?: SavedRequest[];
  historyNewer?: number;
  reading?: Place[];
  /** Keep the native reading file across a simulated restart in place tests. */
  persistReading?: boolean;
  readingNewer?: number;
  approveReading?: boolean;
  /** What `agent_answer` and `remote_answer` give, once the turn ended, for an Explain or Review sent from here to a
   * session whose extension gives answers (`answers` on its target). Default: none kept. */
  answer?: AgentAnswer;
  /** What `request_changes` reports for a sent request. */
  report?: RequestReport;
  /** localStorage entries set before the app starts: the theme, the Show switches. */
  storage?: Record<string, string>;
  fonts?: SystemFonts;
  /** What `image_data` returns for an image on the fake disk, as a data: URL, by absolute path; others get one clear pixel.
   * An SVG's viewBox size, which service.rs sends when the file gives no size of its own, can be given alongside. */
  images?: Record<string, string | { url: string; size: [number, number] | null }>;
  /** Commands held from the start, as `hold` would, so even the first calls wait for `release`. */
  hold?: string[];
  /** What `reveal_in_finder` refuses with, as service.rs does on a system that is not macOS. Default: it shows the file. */
  revealError?: string;
  /** Machines Rex lists and the files their Sidelit hosts serve. Defaults to `arthur` with one document. */
  remote?: {
    /** False as when the rex command is not found. */
    rex?: boolean;
    machines?: string[];
    /** Machines the person added over SSH and Rust remembered: listed after Rex's, a label Rex lists too being Rex's. */
    ssh?: string[];
    /** Every file on the machines' fake disks, by remote identity (`remote://MACHINE/PATH`). */
    files?: Record<string, string>;
    /** What `remote_image` returns for an image on a machine's fake disk, by remote identity, as `images` does here. */
    images?: Record<string, string | { url: string; size: [number, number] | null }>;
    /** Machines whose host is from before images: `remote_image` fails as an unknown request does. */
    noImages?: string[];
    /** Machines whose host is from before code and text files: Rust says so of a link to one, and of one that is open,
     * and asks the host nothing about it. `remote.noText` holds them while the page runs. */
    noText?: string[];
    /** Each host's root folder. Defaults to /home/me. */
    root?: string;
    /** Whether the person declines the native dialog `remote_choose` shows, and `remote_linked` shows for a hidden file. */
    decline?: boolean;
    /** Where `remote_connect` leaves each machine instead of connected, such as `notInstalled`. */
    states?: Record<string, RemoteStatus>;
    /** Documents each machine's host kept while no app took them, newest first, with the stops `take` returns. */
    waiting?: Record<string, MockWaiting[]>;
    /** Machines whose host is from before the list: it never has one. */
    older?: string[];
    /** Pi sessions on each machine, as its host lists them; one is listed for a document its project holds. */
    pi?: Record<string, AgentTarget[]>;
    /** Machines whose host is from before requests to Pi: it lists no sessions and passes nothing on. */
    noPi?: string[];
    /** Machines whose host passes requests to Pi but is from before answers: `remote_answer` says `hostOlder`. */
    noAnswers?: string[];
    /** Claude Code sessions on each machine, as its host lists them through `remote_claude_targets`; one is listed for a
     * document its folder (`projectRoot`, a remote identity) holds. */
    claude?: Record<string, AgentTarget[]>;
    /** Machines whose host is from before requests to Claude Code: it lists none, and its connected state says so
     * (`claudeRequests` false), as link.rs says what the host listed in `hello`. */
    noClaude?: string[];
    /** What `remote_claude_send` refuses with, before anything reached a session. */
    claudeRefuse?: string;
    /** Agents in Rex panes on each machine, as `pane_targets` lists them there; `projectRoot` is the folder there. */
    panes?: Record<string, AgentTarget[]>;
  };
  /** Where the native Save dialog of `save_copy` puts the copy. Left out: the person cancels it. */
  copyTo?: string;
  /** The person cancels the native Save dialog of `export_html`. Left out: the page is written, and kept in `exports`. */
  cancelExport?: boolean;
  /** What set-up finds, as setup.rs and integrations.rs would. Defaults: nothing installed, no ~/.claude, version 0.0.0. */
  setup?: {
    commandLine?: Partial<CommandLine>;
    places?: Partial<Record<"pi" | "skill" | "claude", PlaceState>>;
    claude?: boolean;
    version?: string;
    /** Pi's agent folder as Rust decided it. Default: ~/.pi/agent, the default. */
    folder?: AgentSetup["folder"];
    /** The folder the native folder dialog returns. Left out: the person cancels it. */
    chosen?: string;
    /** Claude Code's plan hook as hooks.rs finds it. Default: off, in ~/.claude/settings.json. */
    hook?: Partial<ClaudeHook>;
    /** Requests to Claude Code, as Set Up Agents shows them. */
    requests?: Partial<ClaudeHook>;
  };
  /** The person confirms the native dialog a link to a local file shows: `open_link` queues the file on the fake disk,
   * with its anchor, as service.rs does. Left out: the call is only recorded. */
  confirmLinks?: boolean;
  /** Where recovery stands when the profile starts, as recovery.rs reads it: `default` a copy that never chose (on),
   * `on` turned on, `off` turned off (the default here, so other specs write no checkpoints). What the app then
   * stores lives in sessionStorage, so it outlasts `page.reload()`, which stands for the app being killed and
   * started again; the native question `restore_session` asks is answered OK. */
  recovery?: "default" | "on" | "off";
  /** The update channel as updates.rs keeps it (SID-108): the choice, a newer Sidelit's file left alone, and this
   * running version, so a nightly build is said in words as `nightly` is. */
  update?: {
    channel?: "stable" | "nightly";
    newer?: number;
    version?: string;
    /** Successive results for the rolling Nightly feed. By default there is no offer. */
    nightlies?: string[];
  };
}

/** An entry on a host's list of documents waiting, with the stops only `take` returns. */
export type MockWaiting = WaitingEntry & { stops?: { find: string; note?: string | null }[] };

export interface Call {
  cmd: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: string;
}

export interface MockState {
  clipboard: string;
  disk: Record<string, string>;
  /** The private annotation files are separate from the directory the app opened. */
  annotations: Record<string, { version: number; [field: string]: unknown }>;
  annotationWriteError: string | null;
  calls: Call[];
  /** Bytes that reached the fake disk through `save_document`, as files.rs would write them. */
  writes: { path: string; text: string }[];
  /** Commands the app invoked that have no handler here. */
  unhandled: string[];
  /** Pages `export_html` wrote, with the file name the window suggested. */
  exports: { name: string; html: string }[];
  /** Whether `feedback_status` reports Pi's turn as ended. */
  settled: boolean;
  /** The local hooks available on the next refresh. A pane can gain a hook while the picker is open. */
  claude: AgentTarget[];
  /** Once settled, what `claude_status` says of a Claude Code request's record (its revision, and whether it is final)
   * and what `claude_answer` gives, when set, as claude.rs: a turn whose end another `Stop` hook blocked goes on. */
  claudeTurn: { revision: string; final: boolean; answer?: AgentAnswer };
  /** While set, `remote_claude_status` says the machine could not be asked just now, as remote/claude.rs does when Rex
   * no longer lists it or its host does not answer: nothing about the request. */
  claudeAway: boolean;
  /** What `verdict_send` refuses with, as verdicts.rs does when the command is gone or a write fails; null sends. */
  verdictError: string | null;
  /** Pages handed to `publish_preview`, by id. The fixture serves them at `PREVIEW_ORIGIN`. */
  previews: Record<string, string>;
  handlers: Record<string, (args: any) => unknown>;
  hash(text: string): string;
  emit(event: string, payload?: unknown): void;
  queue(requests: OpenRequest[]): void;
  /** The machines' fake disks, their states, and what Rust has granted, as remote.rs keeps them. */
  remote: { disk: Record<string, string>; states: Record<string, RemoteStatus>; grants: string[]; open: string[]; watched: string[]; noText: string[]; outcome: Record<string, RemoteStatus>; waiting: Record<string, MockWaiting[]> };
  /** The host's list of documents waiting changes, as when an agent there hands another over or another Mac takes one. */
  setWaiting(machine: string, entries: MockWaiting[]): void;
  /** Changes a file on a machine's fake disk, as an editor there would, and reports it if it is watched. */
  changeRemote(id: string, text: string): void;
  /** Rust reports a machine's state, as link.rs does when the link drops or comes back. Watches survive a drop. */
  setRemote(status: RemoteStatus): void;
  /** The link comes back to a different host under the same label: Rust drops the label's grants, open documents, and watches. */
  replaceRemote(machine: string): void;
  /** The next calls of `cmd` wait until `release(cmd)`. */
  hold(cmd: string): void;
  release(cmd: string): void;
}

declare global {
  interface Window {
    __mock: MockState;
    // @tauri-apps/api declares the event plugin's internals but not these.
    __TAURI_INTERNALS__: unknown;
  }
}

/**
 * Commands the frontend can invoke that the mock leaves out on purpose. `drift.spec.ts` fails
 * when `src/api.ts` gains a command that is in neither this list nor the mock's handlers.
 */
export const NOT_MOCKED: Record<string, string> = {
  choose: "Opens a native file dialog.",
  install_update: "Replaces the app bundle.",
  restart_after_update: "Restarts the app.",
  focus_agent: "Focuses a Rex pane outside the app.",
};

/** Where published previews are served. The fixture routes it to `MockState.previews`; the frame's sandbox makes its origin opaque. */
export const PREVIEW_ORIGIN = "http://preview.invalid";

export function installMock(cfg: MockConfig) {
  // Init scripts run in every frame; a preview frame is the page's own, not the app.
  if (window !== window.top) return;
  for (const [key, value] of Object.entries(cfg.storage ?? {})) localStorage.setItem(key, value);
  // Not SHA-256: the app only compares hashes, so any stable digest of the text will do.
  const hash = (text: string) => {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return "h" + (h >>> 0).toString(16) + "-" + text.length;
  };
  const disk: Record<string, string> = { ...cfg.files };
  const snapshot = (path: string): Snapshot => {
    if (!(path in disk)) throw `No such file: ${path}`;
    return { text: disk[path], hash: hash(disk[path]) };
  };
  const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
  let pending: OpenRequest[] = [
    ...(cfg.root ? [{ path: cfg.root, directory: true, source: false, stops: [], append: false }] : []),
    ...(cfg.open ?? []).map((path) => ({ path, directory: false, source: false, stops: [], append: false })),
  ];
  const savedReading = cfg.persistReading && sessionStorage.getItem("mock-reading");
  if (savedReading) cfg.reading = JSON.parse(savedReading);
  const listedReading = [...(cfg.reading ?? [])];
  const annotations: MockState["annotations"] = {};
  const annotationId = (path: string) => hash(path).slice(1).split("-")[0].padStart(64, "0");
  const annotationToken = (path: string) => annotations[path] ? hash(JSON.stringify(annotations[path])) : null;
  const localRoots = new Set(cfg.root ? [cfg.root] : []);
  const covered = (path: string) => [...localRoots].some(folder => path.startsWith(folder + "/"));
  const remoteCfg = cfg.remote ?? {};
  // The Explain and Review requests sent from here, by session (and machine), as agents.rs and remote/pi.rs remember them.
  const asked = new Set<string>();
  // The ids of the last `pane_targets` list for each machine ("" for this Mac), as panes.rs keeps them.
  const paneLists: Record<string, string[]> = {};
  // The ids of the last `claude_targets` list, and the requests sent to each session with their intent, as claude.rs
  // keeps them.
  let claudeList: string[] = [];
  let claudeNoteList: string[] = [];
  const claudeSent = new Map<string, string>();
  let remoteClaudeList: string[] = [];
  const remoteClaudeSent = new Map<string, string>();
  // A refusal made before anything reached a session, as claude.rs sends it: the value decides, not the words.
  const unsent = (why: string) => ({ why, nothingSent: true });
  const remoteRoot = remoteCfg.root ?? "/home/me";
  const rexActive = sessionStorage.getItem("mock-rex-enabled") !== "false";
  const rex = rexActive && (remoteCfg.rex ?? true);
  const machines = rex ? remoteCfg.machines ?? ["arthur"] : [];
  const ssh = [...(remoteCfg.ssh ?? [])];
  // As remote/ssh.rs's `destination_ok`.
  const destinationOk = (text: string) => text.length >= 1 && text.length <= 64 && /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(text);
  const viaSsh = () => ssh.filter((m) => !machines.some((r) => r.toLowerCase() === m.toLowerCase()));
  const known = () => [...machines, ...viaSsh()];
  const remote: MockState["remote"] = {
    disk: { ...(remoteCfg.files ?? { "remote://arthur/home/me/notes.md": "# Notes on arthur\n" }) },
    states: {}, grants: [], open: [], watched: [], outcome: { ...remoteCfg.states }, noText: [...(remoteCfg.noText ?? [])],
    waiting: Object.fromEntries(Object.entries(remoteCfg.waiting ?? {}).filter(([machine]) => !(remoteCfg.older ?? []).includes(machine))),
  };
  // As remote/mod.rs tells the window: entries without their stops, and none while the machine is away.
  const listed = (machine: string): MachineWaiting => remote.states[machine]?.state === "connected"
    ? { machine, entries: (remote.waiting[machine] ?? []).map(({ id, path, at, walk }) => ({ id, path, at, walk })) }
    // As remote/mod.rs says it when the link drops: empty because none can be taken now.
    : { machine, entries: [], away: true };
  const machineOf = (id: string) => {
    const match = /^remote:\/\/((?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*)(\/.*)$/.exec(id);
    if (!match) throw "Not a document on another machine.";
    if (!known().includes(match[1])) throw "Rex does not list that machine.";
    if (remote.states[match[1]]?.state !== "connected") throw "The Sidelit host on that machine is not connected.";
    return match[1];
  };
  const granted = (id: string) => remote.grants.some((g) => id === g || id.startsWith(g + "/"));
  // As remote/mod.rs's `readable`: Markdown by its own grant or its folder's; a code or other text file only by its
  // own (an agent's request, the list, or a link from an open document); a page never.
  // ASCII letters only, as Rust's `eq_ignore_ascii_case`.
  const kindOf = (id: string) => { const name = id.slice(id.lastIndexOf("/") + 1), dot = name.lastIndexOf("."), ext = dot > 0 ? name.slice(dot + 1).replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32)) : ""; return ext === "md" || ext === "markdown" ? "markdown" : ext === "html" || ext === "htm" || ext === "mdx" ? "page" : "text"; };
  const readable = (id: string) => kindOf(id) === "markdown" ? granted(id) : kindOf(id) === "text" && remote.grants.includes(id);
  const NOT_SUPPORTED = "Sidelit cannot open that kind of file from another machine.";
  const TEXT_TOO_OLD = "The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
  const AFTER_INSTALL = "then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
  // As link.rs's `asked`: a host that did not list `textFiles` is asked about Markdown only.
  const servedThere = (id: string, machine: string) => { if (kindOf(id) !== "markdown" && remote.noText.includes(machine)) throw TEXT_TOO_OLD; };
  const remoteStatus = (machine: string): RemoteStatus => remote.states[machine] ?? { machine, state: "notConnected", reason: "Not connected." };
  // Rust learns the list before it says the machine is connected, and drops it when it is not.
  const setRemote = (given: RemoteStatus) => {
    // As link.rs: a connected state says whether the host there listed `claudeRequests`.
    const status: RemoteStatus = given.state === "connected" && given.claudeRequests === undefined ? { ...given, claudeRequests: !(remoteCfg.noClaude ?? []).includes(given.machine) } : given;
    const was = remote.states[status.machine]?.state;
    remote.states[status.machine] = status;
    if ((status.state === "connected") !== (was === "connected") && remote.waiting[status.machine]?.length) state.emit("remote-waiting", listed(status.machine));
    state.emit("remote-state", status);
    return status;
  };
  const callbacks = new Map<number, (event: unknown) => void>();
  const listeners = new Map<number, string>();
  let nextCallback = 0;
  let nextPdfTransfer = 0;
  const pdfTransfers = new Map<number, { id: string; file: string }>();
  const pdfBlock = 1024 * 1024;
  const gates = new Map<string, (() => void)[]>((cfg.hold ?? []).map((cmd) => [cmd, []]));

  // Set-up: what is at ~/.local/bin/sidelit, and each place Set Up Agents writes, changed only by its commands.
  const setupCfg = cfg.setup ?? {};
  let commandLine: CommandLine = { link: "~/.local/bin/sidelit", state: "missing", existing: null, refused: null, ...setupCfg.commandLine };
  let agentFolder: AgentSetup["folder"] = setupCfg.folder ?? { path: "~/.pi/agent", from: "default", missing: null };
  const placeStates: Record<string, PlaceState> = { pi: "missing", skill: "missing", ...(setupCfg.claude ? { claude: "missing" as PlaceState } : {}), ...setupCfg.places };
  let hook: ClaudeHook = { path: "~/.claude/settings.json", state: "missing", reason: null, outcome: null, error: null, refused: null, ...setupCfg.hook };
  let claudeRequests: ClaudeHook = { path: "~/.claude/settings.json", state: "missing", reason: null, outcome: null, error: null, refused: null, ...setupCfg.requests };
  const agentSetup = (outcomes: Record<string, "installed" | "updated"> = {}, hookOutcome: ClaudeHook["outcome"] = null, requestsOutcome: ClaudeHook["outcome"] = null): AgentSetup => ({
    version: setupCfg.version ?? "0.0.0",
    hook: { ...hook, outcome: hookOutcome },
    requests: { ...claudeRequests, outcome: requestsOutcome },
    folder: agentFolder,
    claude: !!setupCfg.claude,
    places: (["pi", "skill", "claude"] as const).filter((id) => id in placeStates).map((id) => ({
      id, state: placeStates[id], outcome: outcomes[id] ?? null, error: null,
      path: id === "pi" ? `${agentFolder.path}/extensions/sidelit` : id === "skill" ? "~/.agents/skills/sidelit" : "~/.claude/skills/sidelit",
    })),
  });

  // Recovery as recovery.rs keeps it: a folder, and a file in it.
  type Recovery = { folder: boolean; record: { enabled: boolean; savedAt: number; session: Session | null } | null };
  const RECOVERY_KEY = "__mockRecovery";
  const readRecovery = (): Recovery => {
    const saved = sessionStorage.getItem(RECOVERY_KEY);
    if (saved) return JSON.parse(saved);
    const start = cfg.recovery ?? "off";
    return start === "default" ? { folder: false, record: null } : { folder: true, record: start === "on" ? { enabled: true, savedAt: 0, session: null } : null };
  };
  const writeRecovery = (value: Recovery) => sessionStorage.setItem(RECOVERY_KEY, JSON.stringify(value));
  const recoveryStatus = (): RecoveryStatus => {
    const { folder, record } = readRecovery();
    const docs = record?.session?.documents ?? [];
    return {
      enabled: record ? record.enabled : !folder,
      available: !!record?.session && (docs.length > 0 || !!record.session.workspace || !!record.session.unsent),
      savedAt: Math.floor((record?.savedAt ?? 0) / 1000), count: docs.length, dirty: docs.filter((d) => d.text !== d.disk.text).length,
      byDefault: !record && !folder, unsent: record?.session?.unsent?.kind ?? null,
    };
  };

  // As updates.rs: the choice in its own file, and this running version's pre-release saying a nightly build.
  let updateChannel = cfg.update?.channel ?? "stable";
  const nightlyBuild = (() => {
    const version = cfg.update?.version ?? "0.0.0";
    const pre = version.slice(version.indexOf("-") + 1);
    return version.includes("-") && pre.startsWith("nightly");
  })();
  const channelChoice = (channel = updateChannel) => ({
    channel: cfg.update?.newer ? "stable" : channel,
    newer: cfg.update?.newer ?? null,
    nightly: nightlyBuild,
  });

  const reviews = new Map<string, { path: string; hash: string }>();
  const handlers: Record<string, (args: any) => unknown> = {
    command_line_status: () => commandLine,
    install_command_line: ({ replacing }: { replacing: string | null }) => {
      if (commandLine.refused) throw commandLine.refused;
      if (commandLine.state === "other" || (commandLine.state === "otherApp" && replacing !== commandLine.existing)) throw `${commandLine.link} is not a link to Sidelit, so it was kept. Move it aside yourself first.`;
      commandLine = { ...commandLine, state: "installed", existing: "/Applications/Sidelit.app/Contents/MacOS/sidelit" };
      return commandLine;
    },
    agent_setup_status: () => agentSetup(),
    install_agent_setup: ({ folder }: { folder: string }) => {
      if (folder !== agentFolder.path) throw "Pi's agent folder changed while the dialog was open. Look at it again.";
      const outcomes: Record<string, "installed" | "updated"> = {};
      for (const [id, state] of Object.entries(placeStates)) {
        if (state === "missing" || state === "older") { outcomes[id] = state === "older" ? "updated" : "installed"; placeStates[id] = "current"; }
      }
      // A hook the person turned on whose Sidelit is gone is pointed at this one; one that is off, or another copy's,
      // stays as it is.
      const updated = hook.state === "broken" && !hook.refused;
      if (updated) hook = { ...hook, state: "current" };
      // Requests are mended the same way, and never turned on here.
      const mended = claudeRequests.state === "broken" && !claudeRequests.refused;
      if (mended) claudeRequests = { ...claudeRequests, state: "current" };
      return agentSetup(outcomes, updated ? "updated" : null, mended ? "updated" : null);
    },
    set_claude_hook: ({ on }: { on: boolean }) => {
      if (on && hook.refused) throw hook.refused;
      const before = hook.state;
      if (on ? before !== "missing" && before !== "another" : before !== "current" && before !== "broken" && before !== "another") return agentSetup();
      hook = { ...hook, state: on ? "current" : "missing", reason: null };
      return agentSetup({}, on ? (before === "another" ? "updated" : "installed") : "removed");
    },
    set_claude_requests: ({ on }: { on: boolean }) => {
      if (on && claudeRequests.refused) throw claudeRequests.refused;
      const before = claudeRequests.state;
      // As hooks.rs: entries that run another copy of Sidelit that is there are that copy's. Turn Off here changes
      // nothing and says so, with that copy's path.
      if (!on && before === "another") {
        const said = agentSetup();
        return { ...said, requests: { ...said.requests, error: `The entries for Claude Code requests in ${claudeRequests.path} run another copy of Sidelit, ${claudeRequests.reason}, so they are that copy's and nothing was changed. Take them out with that copy's own setup` } };
      }
      if (on ? before !== "missing" && before !== "another" : before !== "current" && before !== "broken") return agentSetup();
      claudeRequests = { ...claudeRequests, state: on ? "current" : "missing", reason: null };
      return agentSetup({}, null, on ? (before === "another" ? "updated" : "installed") : "removed");
    },
    choose_agent_folder: () => {
      if (!setupCfg.chosen) return null;
      agentFolder = { path: setupCfg.chosen, from: "remembered", missing: null };
      placeStates.pi = "missing";
      return agentSetup();
    },
    use_default_agent_folder: () => { agentFolder = { path: "~/.pi/agent", from: "default", missing: null }; return agentSetup(); },
    mac_reader: () => 1,
    ready: () => { const out = pending; pending = []; return out; },
    // As updates.rs: the choice is Rust's own saved file (absent means Stable), a newer Sidelit's is left alone, and
    // the check takes the channel's word only, never a feed.
    get_update_channel: () => channelChoice(),
    set_update_channel: ({ channel }: { channel: string }) => {
      if (cfg.update?.newer) throw "The update channel was chosen by a newer Sidelit, so it was left alone.";
      if (channel !== "stable" && channel !== "nightly") throw "Choose Stable or Nightly updates.";
      updateChannel = channel;
      return channelChoice();
    },
    check_update: ({ channel }: { channel: string }) => {
      if (channel !== "stable" && channel !== "nightly") throw "Choose Stable or Nightly updates.";
      const version = channel === "nightly" && cfg.update?.nightlies?.shift();
      return version ? { version } : null;
    },
    recovery_status: () => recoveryStatus(),
    recovery_stored: () => !!readRecovery().record,
    // As recovery.rs: off deletes the file and keeps the folder, which says the person chose.
    set_recovery: ({ enabled }: { enabled: boolean }) => {
      const now = readRecovery();
      writeRecovery({ folder: true, record: enabled ? { enabled: true, savedAt: Date.now(), session: now.record?.session ?? null } : null });
      return { ...recoveryStatus(), byDefault: false };
    },
    save_session: ({ session }: { session: Session }) => {
      if (!recoveryStatus().enabled) throw "Recovery is turned off";
      writeRecovery({ folder: true, record: { enabled: true, savedAt: Date.now(), session } });
      return null;
    },
    restore_session: () => readRecovery().record?.session ?? null,
    set_menu_state: () => null,
    remember_frame: () => null,
    set_frame_color: () => null,
    system_fonts: () => cfg.fonts ?? { version: 1, families: ["Georgia", "Menlo", `Printer's "Serif"`], fixed: ["Menlo"] },
    set_notify: () => null,
    // As verdicts.rs: one verdict per review, refused when `verdictError` says so.
    verdict_send: ({ id, verdict, shownHash }: { id: string; verdict: string; shownHash?: string; notes: { quote: string; note: string }[] }) => {
      if (state.verdictError) throw state.verdictError;
      const review = reviews.get(id);
      if (verdict === "approved") {
        const text = review && (review.path.startsWith("remote://") ? remote.disk : disk)[review.path];
        if (!review || text === undefined || review.hash !== shownHash || hash(text) !== shownHash)
          throw "The document changed after it was handed over, so it cannot be approved. Send it back with notes, or ask the agent to hand it over again.";
      }
      reviews.delete(id);
      return { verdict };
    },
    verdict_dismiss: () => null,
    log_error: () => null,
    copy_text: () => null,
    read_clipboard: () => state.clipboard,
    diagnostics: () => ({ version: "0.0.0", buildId: "browser", desktopTest: false, os: "linux", osVersion: null, arch: "x86_64", pi: null, skill: null, rex: false }),
    set_workspace: () => null,
    open_pdf: ({ path }: { path: string }) => {
      if (!disk[path]?.startsWith("%PDF-")) throw new Error("Could not read this PDF.");
      return Uint8Array.from(disk[path], char => char.charCodeAt(0)).buffer;
    },
    open_document: ({ path }: { path: string }) => {
      localRoots.add(parent(path));
      return { path, parent: parent(path), snapshot: snapshot(path) };
    },
    read_document: ({ path }: { path: string }) => snapshot(path),
    // As files::save: refuse when disk differs from the expected baseline; skip the write when nothing changed.
    save_document: ({ path, expected, text }: { path: string; expected: string; text: string }): SaveResult => {
      if (!(path in disk)) return { kind: "conflict", snapshot: null, error: `No such file: ${path}` };
      const current = snapshot(path);
      if (current.hash !== expected) return { kind: "conflict", snapshot: current, error: null };
      if (current.text === text) return { kind: "saved", snapshot: current };
      disk[path] = text;
      state.writes.push({ path, text });
      return { kind: "saved", snapshot: snapshot(path) };
    },
    close_document: () => null,
    list_directory: ({ path }: { path: string }): Entry[] => {
      const seen = new Map<string, Entry>();
      for (const file of Object.keys(disk)) {
        if (!file.startsWith(path + "/")) continue;
        const rest = file.slice(path.length + 1);
        const name = rest.split("/")[0];
        seen.set(name, { path: `${path}/${name}`, name, directory: rest.includes("/") });
      }
      return [...seen.values()].sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    },
    collapse_directory: () => null,
    load_baseline: ({ path }: { path: string }): Snapshot | null =>
      cfg.baselines?.[path] === undefined ? null : { text: cfg.baselines[path], hash: hash(cfg.baselines[path]) },
    store_baseline: () => null,
    load_annotations: ({ path }: { path: string }) => {
      const id = annotationId(path);
      const data = annotations[path];
      if (data?.version > 2) return { id, token: null, data: null, newer: data.version };
      return { id, token: annotationToken(path), data: data ? structuredClone(data) : null };
    },
    store_annotations: ({ path, expected, data }: { path: string; expected: string | null; data: AnnotationData | null }) => {
      if (state.annotationWriteError) throw state.annotationWriteError;
      if (annotations[path]?.version > 2 || expected !== annotationToken(path)) throw "Annotations changed.";
      if (data === null) delete annotations[path];
      else annotations[path] = JSON.parse(JSON.stringify(data));
      return annotationToken(path);
    },
    request_changes: (): RequestReport => cfg.report ?? { files: [], incomplete: false },
    request_baseline: () => null,
    git_status: () => ({ files: cfg.git ?? [], incomplete: false }),
    git_committed: () => null,
    git_references: () => [],
    search_documents: ({ path, query }: { path: string; query: string }) => ({
      paths: Object.keys(disk).filter((file) => file.startsWith(path + "/") && file.toLowerCase().includes(query.toLowerCase())),
      incomplete: false,
    }),
    search_contents: ({ path, query }: { path: string; query: string }) => ({
      matches: Object.entries(disk).filter(([file]) => file.startsWith(path + "/")).flatMap(([file, text]) =>
        text.split("\n").flatMap((line, i) => line.toLowerCase().includes(query.toLowerCase()) ? [{ path: file, line: i + 1, snippet: line.trim(), text: line.slice(line.toLowerCase().indexOf(query.toLowerCase())).slice(0, query.length) }] : [])),
      incomplete: false,
    }),
    // A link resolves against the document's folder; it works when the fake disk has the file.
    link_targets: ({ document, references }: { document: string; references: string[] }): LinkTarget[] =>
      references.map((reference) => ({ reference, status: `${parent(document)}/${reference.replace(/^\.\//, "")}` in disk ? "document" : "missing" })),
    // As service.rs: an image resolves against the document's folder and must be on the fake disk; nothing is fetched.
    image_data: ({ document, reference }: { document: string; reference: string }) => {
      const path = `${parent(document)}/${reference.replace(/^\.\//, "")}`;
      if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(reference) || !(path in disk)) throw "Only local assets are allowed";
      const image = cfg.images?.[path] ?? "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
      return typeof image === "string" ? { url: image, size: null } : image;
    },
    // The system browser or a confirmation is outside the page; the call is recorded.
    open_link: ({ document, reference }: { document: string | null; reference: string }) => {
      if (document === null) {
        if (!/^(https?|mailto):/i.test(reference)) throw "This link scheme is not allowed";
        return null;
      }
      if (!cfg.confirmLinks || /^[a-z][a-z\d+.-]*:|^\/\//i.test(reference)) return null;
      const [file, anchor] = reference.split("#");
      const path = !file ? document : file.startsWith("/") ? file : `${parent(document)}/${file.replace(/^\.\//, "")}`;
      if (!(path in disk)) throw `No such file: ${path}`;
      state.queue([{ path, chosen: true, directory: false, source: false, stops: [], append: false, anchor: anchor ?? "" }]);
      return null;
    },
    agent_targets: () => rexActive ? cfg.targets ?? [] : (cfg.targets ?? []).filter(t => t.connected).map(t => ({ ...t, blockId: null })),
    send_feedback: ({ targetId, message }: { targetId: string; message: { id: string; intent?: string } }): DeliveryAck => {
      if (message.intent === "explain" || message.intent === "review") asked.add(targetId + "|" + message.id);
      return { id: message.id, status: "received", delivery: "submitted" };
    },
    // As agents.rs: only an Explain or Review sent from here to that session is asked about, and an extension that does
    // not say it gives answers is never asked.
    agent_answer: ({ targetId, id }: { targetId: string; id: string }): AgentAnswer => {
      const target = (cfg.targets ?? []).find((t) => t.id === targetId);
      if (!target) throw "That Pi session is no longer connected";
      if (!asked.has(targetId + "|" + id)) throw "No Explain or Review with that ID went to that Pi session from here.";
      if (!target.answers) return { state: "older" };
      return state.settled ? cfg.answer ?? { state: "none" } : { state: "waiting" };
    },
    feedback_status: ({ id }: { id: string }): DeliveryAck =>
      state.settled ? { id, status: "settled", delivery: "consumed" } : { id, status: "accepted", delivery: "consumed" },
    load_review: (): { record: ReviewRecord } => ({ record: cfg.review ?? { version: 1, notes: [] } }),
    store_review: () => null,
    quit: () => null,
    reading_questions: () => ({
      documents: (cfg.reading ?? []).filter(p => p.seen && !p.handed && p.path.startsWith("/") && /\.(md|markdown)$/i.test(p.path))
        .map(({ path }) => ({
          path, id: annotationId(path), token: annotationToken(path) ?? undefined,
          questions: annotations[path]?.version <= 2 ? (annotations[path] as unknown as AnnotationData).notes
            .filter(n => n.kind === "question").map(n => ({
              id: n.id, text: n.text, answered: !!(n.answer || n.linkedAnswer), linkedId: n.linkedAnswer?.id,
            })) : [],
        })),
      truncated: false,
    }),
    link_reading_answer: ({ id, token, noteId, evidence }: { id: string; token: string; noteId: string; evidence: import("@sidelit/scorro").ScorroAnchor | null }) => {
      const path = cfg.reading?.find(p => p.seen && !p.handed && annotationId(p.path) === id)?.path;
      if (!path || state.annotationWriteError || token !== annotationToken(path)) throw "Annotations changed.";
      const data = annotations[path] as unknown as AnnotationData;
      const q = data.notes.find(n => n.kind === "question" && n.id === noteId);
      if (!q || q.answer || (!!q.linkedAnswer === !!evidence)) throw "Annotations changed.";
      if (evidence) { data.version = 2; q.linkedAnswer = structuredClone(evidence); }
      else delete q.linkedAnswer;
      return annotationToken(path);
    },
    reading_changes: () => (cfg.reading ?? []).filter(p => p.seen && covered(p.path) && p.path in disk && hash(disk[p.path]) !== p.seen.hash).map(p => p.path),
    open_reading_pdf: ({ index }: { index: number }) => {
      const path = listedReading[index]?.path;
      if (!path || !cfg.approveReading) return new ArrayBuffer(0);
      if (!disk[path]?.startsWith("%PDF-")) throw new Error("Could not read this PDF.");
      return Uint8Array.from(disk[path], char => char.charCodeAt(0)).buffer;
    },
    open_reading: ({ index }: { index: number }) => {
      const path = listedReading[index]?.path;
      if (!path || (!covered(path) && !cfg.approveReading)) return null;
      localRoots.add(parent(path));
      return { path, parent: parent(path), snapshot: snapshot(path) };
    },
    load_reading: () => ({ entries: cfg.readingNewer ? [] : cfg.reading ?? [], newer: cfg.readingNewer }),
    store_reading: ({ entries }: { entries: Place[] }) => {
      cfg.reading = entries;
      if (cfg.persistReading) sessionStorage.setItem("mock-reading", JSON.stringify(entries));
      return null;
    },
    load_history: () => ({ entries: cfg.historyNewer ? [] : cfg.history ?? [], ...(cfg.historyNewer ? { newer: cfg.historyNewer } : {}) }),
    store_history: () => null,
    clear_history: () => null,
    send_review: ({ message }: { message: { id: string } }): DeliveryAck => ({ id: message.id, status: "received", delivery: "submitted" }),
    // The page is kept here for the fixture to serve. No fixture page loads assets of its own.
    publish_preview: ({ id, html }: { id: string; html: string }) => { state.previews[id] = html; return `http://preview.invalid/${id}`; },
    release_preview: ({ id }: { id: string }) => { delete state.previews[id]; return null; },
    preview_asset: ({ reference }: { reference: string }): PreviewAsset => { throw `The browser mock has no asset ${reference}.`; },
    rex_preference: ({ enabled }: { enabled: boolean | null }) => {
      if (enabled !== null) sessionStorage.setItem("mock-rex-enabled", String(enabled));
      return { active: rexActive, enabled: sessionStorage.getItem("mock-rex-enabled") !== "false" };
    },
    remote_machines: () => ({
      rex,
      machines: known().map(remoteStatus),
      ssh: viaSsh(),
      shadowed: ssh.filter((m) => !viaSsh().includes(m)),
    }),
    // As remote/mod.rs: Rust checks the destination and Rex's list, asks in a native dialog, and only a yes is remembered.
    remote_ssh_add: ({ destination }: { destination: string }) => {
      if (!destinationOk(destination)) throw "Give the machine as the name you give ssh, such as myserver or me@myserver: letters, digits, dots, dashes, and underscores, up to 64 characters. A port, a key file, or a jump host belongs in your ~/.ssh/config, under a name of your own.";
      if (machines.some((m) => m.toLowerCase() === destination.toLowerCase())) throw "Rex already reaches that machine.";
      if (ssh.some((m) => m.toLowerCase() === destination.toLowerCase())) throw "That machine is already added.";
      if (remoteCfg.decline) return null;
      ssh.push(destination);
      return destination;
    },
    remote_ssh_forget: ({ machine }: { machine: string }) => {
      const at = ssh.indexOf(machine);
      if (at < 0) throw "That machine was not added over SSH.";
      ssh.splice(at, 1);
      // A label Rex lists too is Rex's link, which stays.
      if (!machines.includes(machine)) delete remote.states[machine];
      return null;
    },
    remote_status: () => Object.values(remote.states),
    remote_connect: ({ machine }: { machine: string }) => {
      if (!known().includes(machine)) throw "Rex does not list that machine.";
      return setRemote(remote.outcome[machine] ?? { machine, state: "connected", version: "0.11.1" });
    },
    remote_disconnect: ({ machine }: { machine: string }) => { if (remote.states[machine]) setRemote({ machine, state: "notConnected", reason: "Disconnected." }); return null; },
    remote_root: ({ machine }: { machine: string }) => { machineOf(`remote://${machine}/`); return `remote://${machine}${remoteRoot}`; },
    remote_choose: ({ id, folder }: { id: string; folder: boolean }) => {
      machineOf(id);
      if (!folder && kindOf(id) !== "markdown") throw NOT_SUPPORTED;
      if (remoteCfg.decline) return null;
      remote.grants.push(id);
      return id;
    },
    remote_pdf_start: () => ++nextPdfTransfer,
    remote_pdf_cancel: ({ transfer }: { transfer: number }) => pdfTransfers.delete(transfer),
    remote_pdf: ({ id, transfer }: { id: string; transfer: number }) => {
      servedThere(id, machineOf(id));
      if (!remote.grants.includes(id) || !/\.pdf$/i.test(id) || !(id in remote.disk)) throw "PDF unavailable.";
      const file = remote.disk[id];
      if (file.length > pdfBlock) pdfTransfers.set(transfer, { id, file });
      const frame = new Uint8Array(69 + Math.min(file.length, pdfBlock));
      frame[0] = 1;
      new DataView(frame.buffer).setUint32(1, file.length, true);
      frame.fill(97, 5, 69);
      frame.set(Uint8Array.from(file.slice(0, pdfBlock), c => c.charCodeAt(0)), 69);
      return frame.buffer;
    },
    remote_pdf_chunk: ({ transfer, offset }: { transfer: number; offset: number }) => {
      const pdf = pdfTransfers.get(transfer);
      if (!pdf || remote.disk[pdf.id] !== pdf.file) throw "PDF changed.";
      return Uint8Array.from(pdf.file.slice(offset, offset + pdfBlock), c => c.charCodeAt(0)).buffer;
    },
    remote_open: ({ id }: { id: string }) => {
      machineOf(id);
      if (kindOf(id) === "page") throw NOT_SUPPORTED;
      if (!readable(id)) throw "Sidelit has not been allowed to read that on that machine.";
      servedThere(id, machineOf(id));
      if (!(id in remote.disk)) throw "That file or folder does not exist on that machine.";
      if (!remote.open.includes(id)) remote.open.push(id);
      return { path: id, parent: parent(id), snapshot: { text: remote.disk[id], hash: hash(remote.disk[id]) } };
    },
    remote_read: ({ id, ifHash }: { id: string; ifHash: string | null }): Snapshot | null => {
      const machine = machineOf(id);
      if (!remote.open.includes(id)) throw "That document is not open.";
      servedThere(id, machine);
      if (!(id in remote.disk)) throw "That file or folder does not exist on that machine.";
      const current = { text: remote.disk[id], hash: hash(remote.disk[id]) };
      return current.hash === ifHash ? null : current;
    },
    // As remote/mod.rs: the document must be open and Markdown; the reference resolves against it as a file URL; the
    // image must be in the document's folder or below it, or in a granted folder; and it must be on that machine's fake disk.
    remote_image: ({ document, reference }: { document: string; reference: string }) => {
      const machine = machineOf(document);
      if (!remote.open.includes(document)) throw "That document is not open.";
      if (kindOf(document) !== "markdown") throw "Only a Markdown document's images are read from that machine.";
      const target = new URL(reference, `file://${document.slice(`remote://${machine}`.length)}`);
      if (target.protocol !== "file:" || target.host) throw "Only images on that machine are allowed";
      const id = `remote://${machine}${decodeURIComponent(target.pathname)}`;
      if (!id.startsWith(parent(document) + "/") && !granted(id)) throw "That image is outside the folders Sidelit may read on that machine.";
      if ((remoteCfg.noImages ?? []).includes(machine)) throw "The Sidelit host could not do that.";
      const image = remoteCfg.images?.[id];
      if (image === undefined) throw "That file or folder does not exist on that machine.";
      return typeof image === "string" ? { url: image, size: null } : image;
    },
    // As remote/mod.rs's `linked`: the linking document is open and Markdown; the link resolves against it as a file
    // URL, without its line; only a code or other text file; in the document's folder or below it, or in a granted
    // folder, before the host is asked; only a host that serves such files; then it is granted by itself. A hidden
    // part below every folder that admits it (the document's, or a granted one) is the person's to allow first.
    remote_linked: ({ document, reference }: { document: string; reference: string }) => {
      const machine = machineOf(document);
      if (!remote.open.includes(document)) throw "That document is not open.";
      if (kindOf(document) !== "markdown") throw "Only a link in a Markdown document is followed.";
      const target = new URL(reference, `file://${document.slice(`remote://${machine}`.length)}`);
      if (target.protocol !== "file:" || target.host) throw "Only a link to a code or text file opens this way.";
      const id = `remote://${machine}${decodeURIComponent(target.pathname)}`;
      if (kindOf(id) !== "text") throw "Only a link to a code or text file opens this way.";
      if (!id.startsWith(parent(document) + "/") && !granted(id)) throw "That file is outside this document's folder and the folders Sidelit may read on that machine.";
      if (remote.noText.includes(machine)) throw TEXT_TOO_OLD;
      if (!(id in remote.disk)) throw "That file or folder does not exist on that machine.";
      const admits = [parent(document), ...remote.grants].filter((folder) => id.startsWith(folder + "/"));
      const hidden = admits.every((folder) => id.slice(folder.length + 1).split("/").some((part) => part.startsWith(".")));
      if (hidden && remoteCfg.decline) return null;
      if (!remote.grants.includes(id)) remote.grants.push(id);
      return id;
    },
    remote_list: ({ id }: { id: string }): RemoteListing => {
      machineOf(id);
      if (!granted(id)) throw "Sidelit has not been allowed to read that on that machine.";
      const seen = new Map<string, Entry>();
      for (const file of Object.keys(remote.disk)) {
        if (!file.startsWith(id + "/")) continue;
        const rest = file.slice(id.length + 1);
        const name = rest.split("/")[0];
        // A host lists folders and Markdown, never a code or other file.
        if (!rest.includes("/") && kindOf(file) !== "markdown") continue;
        seen.set(name, { path: `${id}/${name}`, name, directory: rest.includes("/") });
      }
      return { path: id, entries: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)), truncated: false };
    },
    remote_watch: ({ id, ifHash }: { id: string; ifHash: string | null }) => {
      const machine = machineOf(id);
      if (!remote.open.includes(id)) throw "That document is not open.";
      servedThere(id, machine);
      if (!remote.watched.includes(id)) remote.watched.push(id);
      // As the host does: a watch armed with a hash that is no longer the file's reports the change at once.
      if (ifHash && id in remote.disk && hash(remote.disk[id]) !== ifHash) setTimeout(() => state.emit("remote-changed", { id }), 0);
      return null;
    },
    remote_waiting: (): MachineWaiting[] => Object.keys(remote.waiting).map(listed).filter((list) => list.entries.length),
    // As remote/mod.rs: the host takes it off the list for every Mac, Rust grants it as an openRequest, and queues it with
    // its stops as a walkthrough of its own.
    remote_take: ({ machine, entry }: { machine: string; entry: string }) => {
      machineOf(`remote://${machine}/`);
      const found = (remote.waiting[machine] ?? []).find((e) => e.id === entry);
      if (!found) throw "That document is no longer waiting. It may have been opened or dismissed from another Mac.";
      remote.waiting[machine] = remote.waiting[machine].filter((e) => e !== found);
      state.emit("remote-waiting", listed(machine));
      remote.grants.push(found.path);
      state.queue([{ path: found.path, chosen: true, directory: false, source: false, stops: found.stops ?? [], append: false, machine }]);
      return found.path;
    },
    remote_dismiss: ({ machine, entries }: { machine: string; entries: string[] }) => {
      machineOf(`remote://${machine}/`);
      const before = remote.waiting[machine]?.length ?? 0;
      remote.waiting[machine] = (remote.waiting[machine] ?? []).filter((e) => !entries.includes(e.id));
      const gone = before - remote.waiting[machine].length;
      if (gone) state.emit("remote-waiting", listed(machine));
      return gone;
    },
    // As remote/pi.rs: the document must be open, and the host must pass requests on. A request names its document by
    // its remote identity and carries no project or unsaved changes.
    remote_agent_targets: ({ id }: { id: string }): AgentTarget[] => {
      const machine = machineOf(id);
      if (!remote.open.includes(id)) throw "That document is not open.";
      if (kindOf(id) !== "markdown") throw "Only Markdown on another machine can be sent to Pi there.";
      if ((remoteCfg.noPi ?? []).includes(machine)) throw `The Sidelit host on ${machine} is older than this needs. Run the install line there again, ${AFTER_INSTALL}`;
      return (remoteCfg.pi?.[machine] ?? []).filter((t) => id.startsWith(t.projectRoot + "/")).map((t) => ({ ...t, machine }));
    },
    remote_send: ({ machine, session, message }: { machine: string; session: string; message: { id: string; intent?: string; projectRoot?: string; document: { path?: string; unsavedChanges?: string } } }): DeliveryAck => {
      const path = message.document.path ?? "";
      if (machineOf(path) !== machine || !remote.open.includes(path)) throw "That request is about a document on another machine.";
      if (message.projectRoot || message.document.unsavedChanges !== undefined) throw "A request to Pi on another machine is one request about one document.";
      if ((remoteCfg.noPi ?? []).includes(machine)) throw `The Sidelit host on ${machine} is older than this needs. Run the install line there again, ${AFTER_INSTALL}`;
      if (!(remoteCfg.pi?.[machine] ?? []).some((t) => t.id === session && path.startsWith(t.projectRoot + "/"))) throw `That Pi session is no longer running on ${machine}, or its project no longer holds this document.`;
      if (message.intent === "explain" || message.intent === "review") asked.add(machine + "|" + session + "|" + message.id);
      return { id: message.id, status: "received", delivery: "submitted" };
    },
    remote_answer: ({ machine, session, id }: { machine: string; session: string; id: string }): AgentAnswer => {
      if (!asked.has(machine + "|" + session + "|" + id)) throw "No Explain or Review with that ID went to that Pi session from here.";
      if ((remoteCfg.noAnswers ?? []).includes(machine)) return { state: "hostOlder" };
      if (!(remoteCfg.pi?.[machine] ?? []).find((t) => t.id === session)?.answers) return { state: "older" };
      return state.settled ? cfg.answer ?? { state: "none" } : { state: "waiting" };
    },
    remote_feedback_status: ({ machine, id }: { machine: string; session: string; id: string }): DeliveryAck => {
      machineOf(`remote://${machine}/`);
      return state.settled ? { id, status: "settled", delivery: "consumed" } : { id, status: "accepted", delivery: "consumed" };
    },
    // As panes.rs: a document here lists this Mac's panes, one there that machine's, each where the pane's folder holds
    // it. A request is typed only into a pane of the last list for its own machine, and says nothing past what Rex
    // shows: typed, then a turn started, then a turn ended.
    pane_targets: ({ path, projectRoot }: { path: string | null; projectRoot: string | null }): AgentTarget[] => {
      if (!rex) return [];
      const holds = path ?? projectRoot ?? "";
      const there = holds.startsWith("remote://");
      if (there && !remote.open.includes(holds)) throw "That document is not open.";
      const machine = there ? machineOf(holds) : undefined;
      const here = machine ? holds.slice(`remote://${machine}`.length) : holds;
      const list = (machine ? remoteCfg.panes?.[machine] ?? [] : cfg.panes ?? [])
        .filter((t) => here.startsWith(t.projectRoot.replace(/\/$/, "") + "/") || here === t.projectRoot)
        // A pane there is named by its folder's remote identity, as panes.rs names it.
        .map((t) => ({ ...t, route: "pane" as const, ...(machine ? { machine, projectRoot: `remote://${machine}${t.projectRoot}` } : {}) }));
      paneLists[machine ?? ""] = list.map((t) => t.id);
      return list;
    },
    pane_send: ({ targetId, message, prompt }: { targetId: string; message: { id: string; document: { path?: string } }; prompt: string; again: boolean }): DeliveryAck => {
      const path = message.document.path ?? "";
      const machine = path.startsWith("remote://") ? machineOf(path) : "";
      if (!(paneLists[machine] ?? []).includes(targetId)) throw "That pane is not in Sidelit's last list for this document, so nothing was typed. Refresh the list and choose again.";
      if (!prompt.startsWith(`Sidelit feedback [${message.id}]\n`)) throw "The prompt does not match the request, so nothing was typed.";
      return { id: message.id, status: "typed", delivery: "pasted" };
    },
    pane_status: ({ id }: { targetId: string; id: string }): DeliveryAck =>
      state.settled ? { id, status: "settled", delivery: "pasted" } : { id, status: "started", delivery: "pasted" },
    pane_focus: () => null,
    // As claude.rs: only this Mac's sessions whose folder holds the document, sent to by an id of the last list, once
    // each. Receipts say only what the hooks showed: taken, a turn started, then the turn ended.
    claude_targets: ({ path, projectRoot }: { path: string | null; projectRoot: string | null }): AgentTarget[] => {
      const holds = path ?? projectRoot ?? "";
      if (holds.startsWith("remote://")) throw "A request about a document on another machine goes only to an agent on that machine, so nothing was sent.";
      if (cfg.claudeFolder) {
        claudeList = [];
        const why = cfg.claudeFolder === "missing" ? "Sidelit could not find a private temporary folder for Claude Code requests, so nothing was sent."
          : "Sidelit's folder for requests to Claude Code is not a private folder of yours, so nothing was sent: no Claude Code session can take a request until you remove it and start Claude Code again.";
        return claudeRequests.state !== "current" ? [] : [{ id: "claude-folder", label: "Claude Code requests", projectRoot: "", busy: false, connected: false, route: "claude", agent: "claude", answers: false, why }];
      }
      const list = state.claude
        .filter((t) => holds.startsWith(t.projectRoot.replace(/\/$/, "") + "/") || holds === t.projectRoot)
        .map((t) => ({ ...t, route: "claude" as const, agent: "claude" as const, answers: true }));
      claudeList = list.map((t) => t.id);
      return list;
    },
    claude_send: ({ targetId, message, prompt }: { targetId: string; message: { id: string; intent?: string; document: { path?: string } }; prompt: string }): DeliveryAck => {
      if ((message.document.path ?? "").startsWith("remote://")) throw "A request about a document on another machine goes only to an agent on that machine, so nothing was sent.";
      if (!claudeList.includes(targetId)) throw "That Claude Code session is not in Sidelit's last list for this document, so nothing was sent. Refresh the list and choose again.";
      if (claudeSent.has(targetId + "|" + message.id)) throw "This request already went to Claude Code, so it was not sent again.";
      const target = state.claude.find((t) => t.id === targetId);
      if (target?.why) throw target.why;
      if (!prompt.startsWith(`Sidelit feedback [${message.id}]\n`)) throw "The request is not one Sidelit can send, so nothing was sent.";
      claudeSent.set(targetId + "|" + message.id, message.intent ?? "edit");
      return { id: message.id, status: "taken", delivery: "hook" };
    },
    // As claude.rs for notes: a session whose folder holds any of the notes' documents, with why when it does not hold
    // every one; its own list, apart from the composer's; a batch sent once, as one request with the intent `batch`.
    claude_note_targets: ({ paths, projectRoot }: { paths: string[]; projectRoot: string | null }): AgentTarget[] => {
      const holds = [...paths, ...(projectRoot && !paths.length ? [projectRoot] : [])];
      if (holds.some((p) => p.startsWith("remote://"))) throw "A request about a document on another machine goes only to an agent on that machine, so nothing was sent.";
      if (cfg.claudeFolder) {
        claudeNoteList = [];
        return claudeRequests.state !== "current" ? [] : [{ id: "claude-folder", label: "Claude Code requests", projectRoot: "", busy: false, connected: false, route: "claude", agent: "claude", answers: false, why: "Sidelit's folder for requests to Claude Code is not a private folder of yours, so nothing was sent: no Claude Code session can take a request until you remove it and start Claude Code again." }];
      }
      const inside = (folder: string, path: string) => path === folder || path.startsWith(folder.replace(/\/$/, "") + "/");
      const list = state.claude
        .filter((t) => holds.some((path) => inside(t.projectRoot, path)))
        .map((t) => ({
          ...t, route: "claude" as const, agent: "claude" as const, answers: false,
          why: holds.every((path) => inside(t.projectRoot, path)) ? t.why : "Its folder does not hold every document these notes are about, so nothing was sent. Select notes about documents in that folder, or send them to Pi.",
        }));
      claudeNoteList = list.map((t) => t.id);
      return list;
    },
    claude_send_notes: ({ targetId, message, prompt }: { targetId: string; message: { id: string; notes: { document: { path?: string } }[] }; prompt: string }): DeliveryAck => {
      if (!claudeNoteList.includes(targetId)) throw unsent("That Claude Code session is not in Sidelit's last list for this document, so nothing was sent. Refresh the list and choose again.");
      if (claudeSent.has(targetId + "|" + message.id)) throw { why: "This request already went to Claude Code, so it was not sent again.", nothingSent: false };
      const target = state.claude.find((t) => t.id === targetId);
      if (target?.why) throw unsent(target.why);
      if (!message.notes.every((note) => (note.document.path ?? "").startsWith(target!.projectRoot.replace(/\/$/, "") + "/"))) throw unsent("Its folder does not hold every document these notes are about, so nothing was sent. Select notes about documents in that folder, or send them to Pi.");
      if (!prompt.startsWith(`Sidelit feedback [${message.id}]\nReview batch: ${message.notes.length} notes.`)) throw unsent("The prompt does not match the request, so nothing was sent.");
      claudeSent.set(targetId + "|" + message.id, "batch");
      return { id: message.id, status: "taken", delivery: "hook" };
    },
    claude_status: ({ targetId, id }: { targetId: string; id: string }): DeliveryAck => {
      if (!claudeSent.has(targetId + "|" + id)) throw "No request with that ID went to that Claude Code session from here.";
      return state.settled ? { id, status: "settled", delivery: "hook", revision: state.claudeTurn.revision, final: state.claudeTurn.final } : { id, status: "started", delivery: "hook", revision: "started.0", final: false };
    },
    // As claude.rs: a batch Rust keeps no record of (sent before the app last started) is refused as forgotten.
    claude_notes_status: ({ targetId, id }: { targetId: string; id: string }): DeliveryAck => {
      if (!claudeSent.has(targetId + "|" + id)) throw { why: "No request with that ID went to that Claude Code session from here.", nothingSent: false, forgotten: true };
      return state.settled ? { id, status: "settled", delivery: "hook", revision: state.claudeTurn.revision, final: state.claudeTurn.final } : { id, status: "started", delivery: "hook", revision: "started.0", final: false };
    },
    // Nothing here saves a delivery record, so there is none to take back.
    claude_notes_unsent: () => null,
    claude_answer: ({ targetId, id }: { targetId: string; id: string }): AgentAnswer => {
      const intent = claudeSent.get(targetId + "|" + id);
      if (intent !== "explain" && intent !== "review") throw "No Explain or Review with that ID went to that Claude Code session from here.";
      return state.settled ? state.claudeTurn.answer ?? cfg.claudeAnswer ?? { state: "none" } : { state: "waiting" };
    },
    // As remote/claude.rs: the host there lists only sessions whose folder holds the open document, and an older host or a
    // machine with requests off lists none, with no error. Sent to by an id of the last list, once each.
    remote_claude_targets: ({ id }: { id: string }): AgentTarget[] => {
      const machine = machineOf(id);
      if (!remote.open.includes(id)) throw "That document is not open.";
      remoteClaudeList = [];
      if (kindOf(id) !== "markdown" || (remoteCfg.noClaude ?? []).includes(machine)) return [];
      const list = (remoteCfg.claude?.[machine] ?? []).filter((t) => id.startsWith(t.projectRoot + "/")).map((t) => ({ ...t, machine, route: "claude" as const, agent: "claude" as const, answers: true }));
      remoteClaudeList = list.map((t) => machine + "|" + t.id);
      return list;
    },
    remote_claude_send: ({ machine, targetId, message, prompt }: { machine: string; targetId: string; message: { id: string; intent?: string; projectRoot?: string; document: { path?: string; unsavedChanges?: string } }; prompt: string }): DeliveryAck => {
      const path = message.document.path ?? "";
      if (machineOf(path) !== machine || !remote.open.includes(path)) throw "That request is about a document on another machine, so nothing was sent.";
      if (message.projectRoot || message.document.unsavedChanges !== undefined) throw "A request to Claude Code on another machine is one request about one document, so nothing was sent.";
      if (remoteCfg.claudeRefuse) throw remoteCfg.claudeRefuse;
      if (!remoteClaudeList.includes(machine + "|" + targetId)) throw "That Claude Code session is not in Sidelit's last list for this document, so nothing was sent. Refresh the list and choose again.";
      if (remoteClaudeSent.has(machine + "|" + targetId + "|" + message.id)) throw "This request already went to Claude Code, so it was not sent again.";
      const target = (remoteCfg.claude?.[machine] ?? []).find((t) => t.id === targetId);
      if (target?.why) throw target.why;
      // Named by its path there, as the prompt that is sent says it.
      if (!prompt.startsWith(`Sidelit feedback [${message.id}]\n`) || prompt.includes("remote://")) throw "The request is not one Sidelit can send, so nothing was sent.";
      remoteClaudeSent.set(machine + "|" + targetId + "|" + message.id, message.intent ?? "edit");
      return { id: message.id, status: "taken", delivery: "hook" };
    },
    remote_claude_status: ({ machine, targetId, id }: { machine: string; targetId: string; id: string }): DeliveryAck => {
      if (state.claudeAway) throw { why: `Rex does not list a machine named ${machine} now.`, later: true };
      if (!remoteClaudeSent.has(machine + "|" + targetId + "|" + id)) throw { why: "That Claude Code session no longer has a record of this request.", later: false };
      return state.settled ? { id, status: "settled", delivery: "hook", revision: state.claudeTurn.revision, final: state.claudeTurn.final } : { id, status: "started", delivery: "hook", revision: "started.0", final: false };
    },
    remote_claude_answer: ({ machine, targetId, id }: { machine: string; targetId: string; id: string }): AgentAnswer => {
      const intent = remoteClaudeSent.get(machine + "|" + targetId + "|" + id);
      if (intent !== "explain" && intent !== "review") throw "No Explain or Review with that ID went to that Claude Code session from here.";
      return state.settled ? state.claudeTurn.answer ?? cfg.claudeAnswer ?? { state: "none" } : { state: "waiting" };
    },
    remote_request_changes: (): RequestReport => cfg.report ?? { files: [], incomplete: false },
    remote_request_baseline: ({ path }: { id: string; path: string }) => { machineOf(path); return null; },
    remote_unwatch: ({ id }: { id: string }) => { remote.watched = remote.watched.filter((w) => w !== id); return null; },
    remote_close: ({ id }: { id: string }) => {
      remote.open = remote.open.filter((w) => w !== id);
      remote.watched = remote.watched.filter((w) => w !== id);
      return null;
    },
    // The Finder is outside the page; the call is recorded. As service.rs: only a file or folder on the fake disk.
    reveal_in_finder: ({ path }: { path: string }) => {
      if (path.startsWith("remote://")) throw "That file is on another machine, so the Finder cannot show it.";
      if (!Object.keys(disk).some((file) => file === path || file.startsWith(path + "/"))) throw "That file is no longer there.";
      if (cfg.revealError) throw cfg.revealError;
      return null;
    },
    open_web_link: ({ url }: { url: string }) => {
      if (!/^(https?|mailto):/.test(url)) throw "This link scheme is not allowed";
      return null;
    },
    save_copy: ({ text }: { path: string | null; text: string; name: string | null }) => {
      if (!cfg.copyTo) return null;
      disk[cfg.copyTo] = text;
      state.writes.push({ path: cfg.copyTo, text });
      return { path: cfg.copyTo, parent: parent(cfg.copyTo), snapshot: snapshot(cfg.copyTo) };
    },
    // As service.rs: the native Save dialog chooses the place; nothing is granted or opened.
    export_html: ({ html, name }: { html: string; name: string }) => {
      if (cfg.cancelExport) return false;
      state.exports.push({ name, html });
      return true;
    },
    // The system's print dialog is outside the page; the call is recorded.
    print_page: () => null,
    "plugin:event|listen": ({ event, handler }: { event: string; handler: number }) => { listeners.set(handler, event); return handler; },
    "plugin:event|unlisten": ({ eventId }: { eventId: number }) => { listeners.delete(eventId); return null; },
  };

  const state: MockState = {
    clipboard: cfg.clipboard ?? "",
    annotations, annotationWriteError: null,
    disk, calls: [], writes: [], unhandled: [], exports: [], settled: false, claude: cfg.claude ?? [], claudeTurn: { revision: "ended.1", final: true }, claudeAway: false, verdictError: null, previews: {}, handlers, hash, remote,
    changeRemote(id, text) {
      remote.disk[id] = text;
      // Only while connected: a change made while the link is down is reported when the watch is armed again.
      const machine = /^remote:\/\/([^/]+)/.exec(id)?.[1] ?? "";
      if (remote.watched.includes(id) && remote.states[machine]?.state === "connected") this.emit("remote-changed", { id });
    },
    setRemote(status) {
      const was = remote.states[status.machine]?.state;
      setRemote(status);
      // Coming back, link.rs arms every watch again with the hash last read; one that moved on is reported.
      if (status.state === "connected" && was !== "connected") {
        for (const id of remote.watched) if (id.startsWith(`remote://${status.machine}/`)) this.emit("remote-changed", { id });
      }
    },
    setWaiting(machine, entries) {
      remote.waiting[machine] = entries;
      if (remote.states[machine]?.state === "connected") this.emit("remote-waiting", listed(machine));
    },
    replaceRemote(machine) {
      const mine = (id: string) => id.startsWith(`remote://${machine}/`);
      remote.grants = remote.grants.filter((g) => !mine(g));
      remote.open = remote.open.filter((o) => !mine(o));
      remote.watched = remote.watched.filter((w) => !mine(w));
      setRemote({ machine, state: "connected", version: "0.11.1" });
    },
    emit(event, payload) {
      for (const [id, name] of listeners) if (name === event) callbacks.get(id)?.({ event, id, payload });
    },
    queue(requests) {
      for (const { path, review, machine } of requests) {
        const text = (machine ? remote.disk : disk)[path];
        if (review && text !== undefined) reviews.set(review.id, { path, hash: hash(text) });
      }
      pending.push(...requests);
      this.emit("open-requests");
    },
    hold(cmd) { if (!gates.has(cmd)) gates.set(cmd, []); },
    release(cmd) {
      const waiting = gates.get(cmd) ?? [];
      gates.delete(cmd);
      waiting.forEach((go) => go());
    },
  };
  window.__mock = state;
  window.__TAURI_INTERNALS__ = {
    transformCallback(callback: (event: unknown) => void) { const id = ++nextCallback; callbacks.set(id, callback); return id; },
    unregisterCallback(id: number) { callbacks.delete(id); },
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    async invoke(cmd: string, args: Record<string, unknown> = {}) {
      if (cmd === "mac_reader" && args instanceof Uint8Array) args = { payload: new TextDecoder().decode(args) };
      const call: Call = { cmd, args: JSON.parse(JSON.stringify(args)) };
      state.calls.push(call);
      const gate = gates.get(cmd) ?? (cmd === "remote_pdf_chunk" && gates.get(cmd + ":" + call.args.offset));
      if (gate) await new Promise<void>((go) => gate.push(go));
      const handler = handlers[cmd];
      if (!handler) {
        state.unhandled.push(cmd);
        call.error = "not mocked";
        throw `The browser mock has no handler for ${cmd}.`;
      }
      try {
        const result = await handler(args);
        // A worker can detach the PDF buffer before Playwright reads the log.
        call.result = result instanceof ArrayBuffer ? { byteLength: result.byteLength } : result;
        return result;
      } catch (error) {
        call.error = String(error);
        throw error;
      }
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(_event: string, id: number) { listeners.delete(id); } };
}
