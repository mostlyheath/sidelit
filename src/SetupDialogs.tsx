// Sidelit → Install Command Line Tool… and Tools → Set Up Agents…. Each says what it will do and what is there now,
// then offers one button. Rust chooses every path and keeps whatever is the person's own; these only draw its answers.
import { useEffect, useRef, useState } from "react";
import { api, type AgentSetup, type ClaudeHook, type CommandLine, type HookState, type SetupPlace } from "./api";
import Dialog from "./Dialog";
import { Waiting } from "./marks";
import { ErrorText } from "./MessageView";
import { STATE_WORDS } from "./setup-notice";

export const PATH_LINE = 'export PATH="$HOME/.local/bin:$PATH"';

/** A line to copy, with Copy beside it and what happened when it was copied. */
function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  return <div className="setup-line">
    <code>{text}</code>
    <button className="standard" onClick={() => void api.copyText(text).then(() => setCopied("copied"), () => setCopied("failed"))}>Copy</button>
    {copied && <span className="setup-copied" role="status">{copied === "copied" ? "Copied." : "Sidelit could not copy it. Select the line and copy it."}</span>}
  </div>;
}

function commandLineWords(now: CommandLine): string {
  if (now.refused) return now.refused;
  switch (now.state) {
    case "missing": return `Nothing is at ${now.link} yet.`;
    case "installed": return `Installed. ${now.link} links to this Sidelit, so there is nothing to do.`;
    case "otherApp": return `${now.link} links to another Sidelit: ${now.existing}. Replace links it to this one.`;
    default: return `Something else is at ${now.link}${now.existing ? `, a link to ${now.existing}` : ""}. Sidelit keeps it. To use this Sidelit's command, move it aside yourself, then open this again.`;
  }
}

export function CommandLineDialog({ close }: { close: () => void }) {
  const [now, setNow] = useState<CommandLine>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>("");
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { api.commandLineStatus().then(setNow, setError); }, []);
  // Focus the one button once the state is known; mount-time autofocus runs while the app is inert.
  useEffect(() => { if (now) primary.current?.focus(); }, [now?.state]);
  const action = now && !now.refused ? (now.state === "missing" ? "Install" : now.state === "otherApp" ? "Replace" : undefined) : undefined;
  const install = async () => {
    if (!now || busy) return;
    setBusy(true); setError("");
    try { setNow(await api.installCommandLine(now.state === "otherApp" ? now.existing : null)); }
    catch (e) { setError(e); await api.commandLineStatus().then(setNow, () => {}); }
    finally { setBusy(false); }
  };
  return <Dialog title="Install Command Line Tool" onClose={() => { if (!busy) close(); }} className="tool-dialog setup-dialog">
    <p>Sidelit links <code>~/.local/bin/sidelit</code> to its own command, so you and your agents can open a document from a terminal with <code>sidelit FILE</code>. It never uses sudo or changes your shell profile.</p>
    <p role="status" className="setup-state-line">{now ? commandLineWords(now) : <Waiting word="Looking at ~/.local/bin/sidelit…" live={false} />}</p>
    {now?.state === "installed" && !now.refused && <p className="setup-quiet">Check in a new terminal: <code>sidelit --version</code></p>}
    <p className="setup-quiet">If a new terminal says <code>sidelit: command not found</code>, add this line to your shell profile:</p>
    <CopyLine text={PATH_LINE} />
    {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing="install the command" /></div>}
    <div className="dialog-actions">
      <button className={action ? undefined : "primary"} ref={action ? undefined : primary} disabled={busy} onClick={close}>Close</button>
      {action && <button className="primary" ref={primary} disabled={busy} title={busy ? "Wait for the link to be made" : undefined} onClick={() => void install()}>{action}</button>}
    </div>
  </Dialog>;
}

const PLACE_NAMES: Record<SetupPlace["id"], string> = {
  pi: "Pi extension",
  skill: "Skill for Codex and Pi",
  claude: "Skill for Claude Code",
};

const FOLDER_WORDS: Record<AgentSetup["folder"]["from"], string> = {
  default: "The default.",
  remembered: "Chosen here or with sidelit setup --agent-dir.",
  environment: "Set by PI_CODING_AGENT_DIR, which comes before a chosen folder.",
  given: "Named for this run.",
};

function placeWords(place: SetupPlace): string {
  if (place.error) return `Not changed: ${place.error}`;
  if (place.outcome === "installed") return "Installed.";
  if (place.outcome === "updated") return "Updated.";
  return STATE_WORDS[place.state];
}

const HOOK_WORDS: Record<HookState, string> = {
  missing: "Off.",
  current: "On.",
  broken: "On, but the copy of Sidelit it runs is gone. Update points it at this one.",
  another: "On, for another copy of Sidelit. Turn On points it at this one.",
  taken: "Another hook could answer Claude Code's plans, so Sidelit adds nothing.",
  unreadable: "Sidelit could not read this file, so it leaves it alone.",
  noClaude: "Claude Code is not set up on this Mac.",
};

const REQUEST_WORDS: Partial<Record<HookState, string>> = {
  broken: "On, but some of its entries are missing or run a copy of Sidelit that is gone. Update mends them.",
};

function hookWords(hook: ClaudeHook, requests = false): string {
  if (hook.error) return `Not changed: ${hook.error}.`;
  if (hook.outcome === "installed") return "On.";
  if (hook.outcome === "updated") return "Updated.";
  if (hook.outcome === "removed") return requests ? "Off. Sidelit took out its entries." : "Off. Sidelit took out its entry.";
  if (requests && REQUEST_WORDS[hook.state]) return REQUEST_WORDS[hook.state]!;
  // Another copy's path, named so the person can tell which copy has it.
  if (hook.state === "another" && hook.reason) return `On, for the copy of Sidelit at ${hook.reason}. Turn On points it at this one.`;
  return HOOK_WORDS[hook.state] + (hook.reason ? ` ${hook.reason}.` : "");
}

/** What the one button says: what it would do to the places that are missing or older, and a plan hook or requests
 * the person turned on whose Sidelit is gone. Another copy's is not this button's, and it never turns either on. */
function installLabel(places: SetupPlace[], hook: ClaudeHook, requests?: ClaudeHook): string | undefined {
  const missing = places.some((p) => p.state === "missing");
  const older = places.some((p) => p.state === "older") || (hook.state === "broken" && !hook.refused)
    || (requests?.state === "broken" && !requests.refused);
  return missing && older ? "Install and Update" : missing ? "Install" : older ? "Update" : undefined;
}

/** `onRead` hears each state the dialog reads, so the footer's notice follows what is installed. */
export function AgentSetupDialog({ close, onRead }: { close: () => void; onRead: (setup: AgentSetup) => void }) {
  const [setup, setSetup] = useState<AgentSetup>();
  useEffect(() => { if (setup) onRead(setup); }, [setup]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>("");
  const [ran, setRan] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { api.agentSetupStatus().then(setSetup, setError); }, []);
  const label = setup && installLabel(setup.places, setup.hook, setup.requests);
  useEffect(() => { if (setup) primary.current?.focus(); }, [!!setup, !!label]);
  const run = async (step: () => Promise<AgentSetup | null>, installing = false) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const next = await step();
      if (next) { setSetup(next); if (installing) setRan(true); }
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };
  const wait = busy ? "Wait for the current step to finish" : undefined;
  const folder = setup?.folder;
  const fromEnvironment = folder?.from === "environment";
  return <Dialog title="Set Up Agents" onClose={() => { if (!busy) close(); }} className="tool-dialog setup-dialog">
    <p>Sidelit installs its Pi extension and its agent skill from the app itself. Something of your own in any of these places is kept.</p>
    {!setup && !error && <p className="setup-state-line"><Waiting word="Looking at what is installed…" live={false} /></p>}
    {setup && folder && <>
      <section className="setup-folder" aria-label="Pi agent folder">
        <div className="setup-row">
          <span className="setup-name">Pi agent folder</span>
          <span className="setup-path" title={folder.path}>{folder.path}</span>
          <span className="setup-state">{FOLDER_WORDS[folder.from]}</span>
        </div>
        {folder.missing && <p className="setup-quiet" role="status">The folder Sidelit remembered, {folder.missing}, is gone, so setup uses the default.</p>}
        <div className="setup-folder-actions">
          <button className="standard" disabled={busy || fromEnvironment} title={fromEnvironment ? "PI_CODING_AGENT_DIR names the folder" : wait}
            onClick={() => void run(api.chooseAgentFolder)}>Choose Another Folder…</button>
          {(folder.from === "remembered" || !!folder.missing) && <button className="standard" disabled={busy} title={wait}
            onClick={() => void run(api.useDefaultAgentFolder)}>Use the Default</button>}
        </div>
        <p className="setup-quiet">A Pi that keeps its files somewhere else loads extensions only from its own agent folder. In the folder dialog, press Command-Shift-Period to show hidden folders such as <code>.pi</code>.</p>
      </section>
      <ul className="setup-places" aria-label="What setup installs">
        {setup.places.map((place) => <li key={place.id} className="setup-row">
          <span className="setup-name">{PLACE_NAMES[place.id]}</span>
          <span className="setup-path" title={place.path}>{place.path}</span>
          <span className={"setup-state" + (place.error ? " is-error" : "")}>{placeWords(place)}</span>
        </li>)}
      </ul>
      {!setup.claude && <p className="setup-quiet">Claude Code is not set up on this Mac, so it gets no skill.</p>}
      <HookSection hook={setup.hook} busy={busy} wait={wait} onSet={(on) => void run(() => api.setClaudeHook(on))} />
      {setup.requests && <RequestsSection hook={setup.requests} busy={busy} wait={wait} onSet={(on) => void run(() => api.setClaudeRequests(on))} />}
      {ran && (setup.places.some((p) => p.error) || !!setup.hook.error || !!setup.requests?.error) && <p className="setup-quiet" role="status">Setup did not change the places that say so above.</p>}
      {ran && setup.places.some((p) => p.outcome) && <p role="status">In your Pi session, run <code>/reload</code>, then <code>/sidelit-status</code>. Setup never types into a terminal.</p>}
      {!ran && !label && <p className="setup-quiet" role="status">Nothing to install. {setup.places.some((p) => p.state === "yours") ? "What is yours stays as it is." : "Everything is current."}</p>}
    </>}
    {!!error && <div className="dialog-error" role="alert"><ErrorText error={error} doing="set up agents" /></div>}
    <div className="dialog-actions">
      <button className={label ? undefined : "primary"} ref={label ? undefined : primary} disabled={busy} onClick={close}>Close</button>
      {label && <button className="primary" ref={primary} disabled={busy} title={wait} onClick={() => void run(() => api.installAgentSetup(setup!.folder.path), true)}>{label}</button>}
    </div>
  </Dialog>;
}

/** Requests from Sidelit to Claude Code sessions on this Mac: off until the person turns them on here or with
 * `sidelit setup --claude-requests`. A choice of its own, beside the plan hook. */
function RequestsSection({ hook, busy, wait, onSet }: { hook: ClaudeHook; busy: boolean; wait?: string; onSet: (on: boolean) => void }) {
  const on = hook.state === "current" || hook.state === "broken" || hook.state === "another";
  return <section className="setup-folder" aria-label="Claude Code requests">
    <div className="setup-row">
      <span className="setup-name">Claude Code requests</span>
      <span className="setup-path" title={hook.path}>{hook.path}</span>
      <span className={"setup-state" + (hook.error ? " is-error" : "")} role="status">{hookWords(hook, true)}</span>
    </div>
    {hook.note && <p className="setup-quiet" role="note">{hook.note}.</p>}
    <p className="setup-quiet">When this is on, an Explain, Review, or Change you send from Sidelit can go to a Claude Code session already running on this Mac, in any terminal, whose folder holds the document. Nothing is typed: Sidelit&rsquo;s hook hands the request to the session when a turn there has ended, and an Explain&rsquo;s or Review&rsquo;s answer shows here. Sidelit adds its own entries under five of Claude Code&rsquo;s hook events and keeps everything else in this file, other hooks included. Claude Code reads it in sessions it starts from then on. If you start Claude Code with <code>CLAUDE_CONFIG_DIR</code> set, run <code>sidelit setup --claude-requests</code> in that shell instead.</p>
    <div className="setup-folder-actions">
      {on && <button className="standard" disabled={busy} title={wait} onClick={() => onSet(false)}>Turn Off</button>}
      {(hook.state === "missing" || hook.state === "another") && <button className="standard" disabled={busy || !!hook.refused} title={hook.refused ?? wait} onClick={() => onSet(true)}>Turn On</button>}
    </div>
  </section>;
}

/** Claude Code's plan hook: off until the person turns it on here or with `sidelit setup --claude-hook`. */
function HookSection({ hook, busy, wait, onSet }: { hook: ClaudeHook; busy: boolean; wait?: string; onSet: (on: boolean) => void }) {
  const on = hook.state === "current" || hook.state === "broken" || hook.state === "another";
  return <section className="setup-folder" aria-label="Claude Code plans">
    <div className="setup-row">
      <span className="setup-name">Claude Code plans</span>
      <span className="setup-path" title={hook.path}>{hook.path}</span>
      <span className={"setup-state" + (hook.error ? " is-error" : "")} role="status">{hookWords(hook)}</span>
    </div>
    {hook.note && <p className="setup-quiet" role="note">{hook.note}.</p>}
    <p className="setup-quiet">When this is on, a plan Claude Code asks you to approve opens here for your verdict. Approve lets Claude Code go ahead; Send back with notes gives it your notes to revise the plan. Anything else, such as Dismiss, leaves the choice to Claude Code&rsquo;s own question in its terminal. Sidelit adds one entry to this file and keeps everything else in it. Claude Code reads it in sessions it starts from then on. If you start Claude Code with <code>CLAUDE_CONFIG_DIR</code> set, its settings are elsewhere: run <code>sidelit setup --claude-hook</code> in that shell instead.</p>
    <div className="setup-folder-actions">
      {on && <button className="standard" disabled={busy} title={wait} onClick={() => onSet(false)}>Turn Off</button>}
      {(hook.state === "missing" || hook.state === "another") && <button className="standard" disabled={busy || !!hook.refused} title={hook.refused ?? wait} onClick={() => onSet(true)}>Turn On</button>}
    </div>
  </section>;
}
