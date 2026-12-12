import type { AgentTarget } from './api';
import { windowStore } from './storage';
import { rawText } from './messages';
import { HOST_TOO_OLD, THEN_STOP, hostTooOld, noPiOn } from './remote-id';

const segments = (path: string) => path.split('/').filter(Boolean);
/** The same project, as the Rust side decides it: equal, or one inside the other. */
export function sameProject(a: string, b: string) {
  const [x, y] = [segments(a), segments(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((part, index) => part === long[index]);
}

/**
 * What to preselect. A session the person used before for this project or page, if it is connected;
 * otherwise the single connected session for the same project. A note or request with no project root
 * gets no preselection, because a session from another project is not a guess to make for the person.
 */
export function chooseTarget(targets: AgentTarget[], remembered: string, projectRoot?: string): string {
  const connected = targets.filter(target => target.connected);
  if (connected.some(target => target.id === remembered)) return remembered;
  if (!projectRoot) return '';
  const same = connected.filter(target => sameProject(projectRoot, target.projectRoot));
  return same.length === 1 ? same[0].id : '';
}

/**
 * The destination after the list of sessions was read again. A choice the person made is never replaced by
 * another session: if theirs is gone it stays, shown as unavailable, and sending stays off until they choose.
 */
export function nextTarget(current: string, chosenByPerson: boolean, targets: AgentTarget[], remembered: string, projectRoot?: string): string {
  return chosenByPerson ? current : chooseTarget(targets, remembered, projectRoot);
}

type Listed = PromiseSettledResult<AgentTarget[]>;
const found = (listed: Listed) => listed.status === 'fulfilled' ? listed.value : [];

/**
 * A Rex pane is left out only when a hook row stands for the same Claude Code and can take the request now: one local
 * hook and one local Claude Code pane with the same process id and the same folder, the hook ready (no reason, not
 * busy, no protocol problem). A pane the person chose or remembered is never left out, so no choice changes route.
 */
function preferHooks(hooks: AgentTarget[], panes: AgentTarget[], keep: readonly string[]): AgentTarget[] {
  const localPid = (t: AgentTarget) => !t.machine && t.connected && t.agent === 'claude' ? t.localPid : undefined;
  const hidden = new Set<AgentTarget>();
  for (const hook of hooks) {
    const pid = localPid(hook);
    if (hook.route !== 'claude' || !pid || pid <= 1 || !Number.isInteger(pid)) continue;
    if (hook.why || hook.busy || hook.protocolProblem) continue;
    if (hooks.filter(other => localPid(other) === pid).length !== 1) continue;
    const matches = panes.filter(pane => pane.route === 'pane' && localPid(pane) === pid);
    if (matches.length !== 1 || matches[0].projectRoot !== hook.projectRoot || keep.includes(matches[0].id)) continue;
    hidden.add(matches[0]);
  }
  return [...hooks, ...panes.filter(pane => !hidden.has(pane))];
}

/** The composer's list from its three lookups. Why Pi could not be asked is the `error` only when nothing listed can
 * take the request: a session or pane that can is never hidden behind it, and a notice that is no destination never
 * hides it. */
export function listedTargets(pi: Listed, panes: Listed, claude: Listed, keep: readonly string[] = []): { targets: AgentTarget[]; error?: unknown } {
  const others = preferHooks(found(claude), found(panes), keep);
  if (pi.status === 'rejected' && !others.some(target => target.connected)) return { targets: others, error: pi.reason };
  return { targets: [...found(pi), ...others] };
}

/** Whether a request about a document on another machine can go to a session its host listed for it, Pi or Claude
 * Code, and why Pi there could not be asked or nothing there can take one. A session that can take it is `ready`
 * whatever Pi's lookup said: the reason stands beside it (the footer says a host is too old for Pi), never in its
 * place. Claude Code's lookup failing alone is an empty list. */
export function sessionsThere(machine: string, pi: Listed, claude: Listed): { ready: boolean; why?: string; install?: boolean } {
  const ready = [...found(pi), ...found(claude)].some(target => target.connected);
  if (pi.status === 'fulfilled') return { ready, why: ready ? undefined : noPiOn(machine) };
  const tooOld = HOST_TOO_OLD.test(rawText(pi.reason));
  return { ready, why: tooOld ? hostTooOld(machine) : `Sidelit could not ask ${machine} for its Pi sessions.`, install: tooOld };
}

// One place for how a session is remembered and preselected, shared by the composer and Notes.
export const targetKey = (projectRoot?: string, url?: string) => 'sidelit.target:' + (projectRoot || url || 'default');
/** Where the session chosen for a request is remembered: by its project or page, or, on another machine, by the
 * document's folder there, so a session on this Mac is never remembered for it, nor one there for this Mac. */
export const requestTargetKey = (message: { projectRoot?: string; document: { path?: string; url?: string } }) =>
  message.document.path?.startsWith('remote://') ? targetKey(message.document.path.slice(0, message.document.path.lastIndexOf('/'))) : targetKey(message.projectRoot, message.document.url);
export const rememberedTarget = (key: string) => { try { return windowStore.getItem(key) ?? ''; } catch { return ''; } };
export const rememberTarget = (key: string, id: string) => { try { windowStore.setItem(key, id); } catch { /* the choice just is not kept */ } };

/** A pane's reason, as the list says it: Rust's words without the ending its refusal at sending carries. */
export const paneWhy = (why: string) => why.replace(/,? so nothing was (typed|sent)\.?/, '.').replace(/\.\./g, '.');

/** Why sending is off for the destination, or nothing when it can go. */
/** Claude Code wraps hook feedback in these and reads them as its own, so a request holding one, in any case, could pass
 * document text off as Claude Code's words. Refused on the hook route, never cut or rewritten; Rust refuses it too
 * (`claude_link.rs`, `MARKERS`). */
export const CLAUDE_MARKERS = ['<system-reminder', '</system-reminder', '<task-notification', '</task-notification'];
// A Rex pane is no way round: it types the same text into the same Claude Code.
export const CLAUDE_MARKERS_WHY = 'The request holds text Claude Code reads as its own markers, so it is not sent to Claude Code. Select another passage, untick Include my unsaved changes if they are in the draft, or send it to Pi';
export const CLAUDE_MARKERS_IN_CHANGES = 'Your unsaved changes hold text Claude Code reads as its own markers, so the request is not sent to Claude Code with them. Untick Include my unsaved changes, or send it to Pi';
// Control characters as Rust's `clean` removes them, and white space as Rust's `char::is_whitespace` (U+0085 is a
// control character, so removed first).
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const SPACE = /[\t\n\u000b\u000c\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const WIDE: Record<string, string> = { '\uff1c': '<', '\uff1e': '>', '\uff0f': '/', _: '-' };
/** Read as Rust reads them (`claude_link.rs`, `has_markers`), so the window and the hook refuse the same requests:
 * ASCII letters in any case, `_` for `-`, full-width `＜` `＞` `／` for their ASCII forms, white space after `<` or
 * `</`, and control characters left out. */
export const hasClaudeMarkers = (prompt: string) => {
  let form = '';
  let afterOpen = false;
  for (const ch of prompt) {
    if (CONTROL.test(ch)) continue;
    const c = WIDE[ch] ?? (ch >= 'A' && ch <= 'Z' ? ch.toLowerCase() : ch);
    if (afterOpen && SPACE.test(c)) continue;
    afterOpen = c === '<' || (c === '/' && form.endsWith('<'));
    form += c;
  }
  return CLAUDE_MARKERS.some(marker => form.includes(marker));
};

export function targetBlocked(id: string, target: AgentTarget | undefined): string | undefined {
  if ((target?.route === 'pane' || target?.route === 'claude') && target.why) return paneWhy(target.why);
  if (target?.connected && target.protocolProblem) return protocolWords(target.protocolProblem, target.machine).text;
  if (target?.connected) return undefined;
  if (target) return 'This session needs setup. Run sidelit doctor';
  return id ? 'The session you chose is no longer connected. Choose a session again' : 'Choose a connected session first';
}

/** Rust's refusal when the session's extension, as it is at the moment of sending, speaks no protocol this app can
 * use. Nothing was written to the session, so the request never became a delivery attempt. */
export const refusedForProtocol = (error: unknown) => /than (this Sidelit|the Sidelit host on \S+) can use, so nothing was sent/.test(rawText(error));

/** What to say when a session's extension speaks no protocol this app can use, and what to do: the extension is updated
 * by Set Up Agents, and Sidelit by Check for Updates. The words are Rust's, which refuses the same send. */
export function protocolWords(problem: 'older' | 'newer', machine?: string) {
  // On another machine, setup is that machine's own command; Set Up Agents here would change this Mac.
  if (problem === 'older' && machine) return { text: 'The Pi extension in this session is older than this Sidelit can use, so nothing was sent', next: `Update it with sidelit-host setup on ${machine}, then run /reload in Pi.`, setUp: false };
  // A newer extension there is one the host on that machine cannot speak to: the host is what needs updating.
  if (problem === 'newer' && machine) return { text: `The Pi extension in this session is newer than the Sidelit host on ${machine} can use, so nothing was sent`, next: `Run the install line on ${machine} again, ${THEN_STOP}`, setUp: false };
  return problem === 'older'
    ? { text: 'The Pi extension in this session is older than this Sidelit can use, so nothing was sent', next: 'Update it with Tools → Set Up Agents… (or sidelit setup), then run /reload in Pi.', setUp: true }
    : { text: 'The Pi extension in this session is newer than this Sidelit can use, so nothing was sent', next: 'Update Sidelit with Sidelit → Check for Updates….', setUp: false };
}
