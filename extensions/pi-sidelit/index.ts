import { createServer, type Socket } from 'node:net';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, lstat, mkdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { validFeedback, promptFor, type Feedback } from './protocol';

export type Receipt = { id: string; status: 'received' | 'accepted' | 'duplicate' | 'settled'; delivery: 'submitted' | 'queued' | 'consumed' };
type Record = { digest: string; receipt: Receipt; sentAt?: number };
export const registryDirectory = () => `/tmp/sidelit-pi-${process.getuid?.()}`;
// The link's protocol, newest and oldest this extension speaks. The registration names both. A message with no `v` is
// from a Sidelit that names no protocol (0.12), which speaks 1, and gets its answer without one, as 0.12 expects.
export const PROTOCOL = 1;
export const OLDEST_PROTOCOL = 1;
type Versioned = { v?: unknown };
// Which protocol a message is in, or why it cannot be read: Sidelit is too old or too new for this extension.
export function protocolOf(value: unknown): number | undefined {
  if (!value || typeof value !== 'object' || !('v' in value)) return undefined;
  const v = (value as Versioned).v;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error('Invalid protocol version');
  if (v > PROTOCOL) throw new Error(`Sidelit sent protocol ${v}, newer than this Pi extension speaks. Update the extension with Tools → Set Up Agents… in Sidelit (or sidelit setup), then run /reload in Pi.`);
  if (v < OLDEST_PROTOCOL) throw new Error(`Sidelit sent protocol ${v}, older than this Pi extension speaks. Update Sidelit.`);
  return v;
}
// Long enough for Pi's pre-run checks; a request cannot be called lost while they run.
export const NOT_STARTED_AFTER_MS = 10_000;
// Pi's answer to an Explain or Review: the text of the last assistant message of the run its request started, held in
// this extension's memory only (the text is in Pi's own session file already), for the newest answers, each bounded.
export const MAX_ANSWER_BYTES = 64 * 1024;
export const MAX_ANSWERS = 200;
type Held = { state: 'waiting' | 'running' | 'done'; text?: string; cut?: boolean; stopped?: boolean };
/** At most `MAX_ANSWER_BYTES` of UTF-8, cut at a character boundary. Lone surrogates come out as U+FFFD. */
export function bounded(text: string): { text: string; cut: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= MAX_ANSWER_BYTES) return { text: bytes.toString('utf8'), cut: false };
  let end = MAX_ANSWER_BYTES;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return { text: bytes.subarray(0, end).toString('utf8'), cut: true };
}
// Only a single Explain or Review has an answer to show: a Change's result is the files it changed, and a batch of notes
// is answered as one turn about many.
const asksForAnswer = (message: Feedback) => !('notes' in message) && (message.intent === 'explain' || message.intent === 'review');
type Content = string | ReadonlyArray<{ type: string; text?: string }>;
// The words of an assistant message: its text parts, not its thinking or tool calls.
const words = (content: Content) => typeof content === 'string' ? content
  : content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n\n');

// sidelit_review (SID-101): Pi hands a Markdown plan or report to the person in Sidelit and waits for their one verdict,
// through `sidelit review`, as any agent would. Nothing is typed into a terminal. No verdict is never approval.
export const NO_VERDICT_WORDS = 'There was no verdict, and no verdict is not approval; ask the person here. Do not go on as if it were approved, and do not run sidelit_review again on your own.';
const isExecutable = async (path: string) => { try { await access(path, constants.X_OK); return true; } catch { return false; } };
const realOrSelf = async (path: string) => { try { return await realpath(path); } catch { return path; } };
const within = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);
/** The `sidelit` command: the app in the two places it is installed, then `~/.local/bin/sidelit`, then PATH. Those
 * three are where Sidelit installs it and are never skipped, even when the project is the home folder or `/`. A PATH
 * entry that is relative or lies inside the session's project folder is skipped, and so is a command found through
 * PATH that leads into that folder, so a repository's own `bin/sidelit` cannot stand in for Sidelit and forge a
 * verdict. */
export async function findSidelit(env: NodeJS.ProcessEnv = process.env, executable = isExecutable, project?: string, real = realOrSelf): Promise<string | undefined> {
  const home = env.HOME && isAbsolute(env.HOME) ? env.HOME : undefined;
  const fixed = ['/Applications/Sidelit.app/Contents/MacOS/sidelit'];
  if (home) fixed.push(join(home, 'Applications/Sidelit.app/Contents/MacOS/sidelit'), join(home, '.local/bin/sidelit'));
  const onPath = (env.PATH ?? '').split(delimiter).filter(dir => isAbsolute(dir)).map(dir => join(dir, 'sidelit'));
  const inside = project && isAbsolute(project) ? [project, await real(project)] : [];
  const inProject = async (candidate: string) => {
    if (!inside.length) return false;
    if (inside.some(folder => within(candidate, folder))) return true;
    const resolved = await real(candidate);
    return inside.some(folder => within(resolved, folder));
  };
  for (const candidate of fixed) if (await executable(candidate)) return candidate;
  for (const candidate of onPath) {
    if (await inProject(candidate)) continue;
    if (await executable(candidate)) return candidate;
  }
  return undefined;
}
/** Who waits, as the window names it: Pi, and the label the model gave, within the command's 40 characters. */
export function reviewFrom(label: unknown): string {
  const words = typeof label === 'string' ? label.replace(/[\p{Cc}‎‏؜‪-‮⁦-⁩]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  return Array.from(words ? `Pi: ${words}` : 'Pi').slice(0, 40).join('').trim();
}
type ExecResult = { stdout: string; stderr: string; code: number; killed?: boolean };
type ToolResult = { content: { type: 'text'; text: string }[]; details: { verdict: 'approved' | 'changes' | null }; isError?: boolean };
const toolResult = (text: string, verdict: 'approved' | 'changes' | null, isError = false): ToolResult =>
  ({ content: [{ type: 'text', text }], details: { verdict }, ...(isError ? { isError } : {}) });
// The verdict line holds at most 64 KiB of review text; anything much longer is not the documented line.
export const MAX_REVIEW_OUTPUT = 256 * 1024;
/** What the tool tells the model for how `sidelit review` ended. Only exit 0 with a verdict line is a verdict, and
 * output over `MAX_REVIEW_OUTPUT` bytes is none, whatever bound Pi's exec keeps. */
export function reviewResult(run: ExecResult, aborted = false): ToolResult {
  const said = run.stderr.split('\n').map(line => line.trim()).find(line => line.startsWith('sidelit:'))?.slice(0, 300);
  if (run.code === 0 && !aborted) {
    if (Buffer.byteLength(run.stdout ?? '', 'utf8') > MAX_REVIEW_OUTPUT) return toolResult(`The person's verdict could not be read. ${NO_VERDICT_WORDS}`, null);
    try {
      const line = JSON.parse(run.stdout.trim());
      if (line?.schemaVersion === 1 && (line.verdict === 'approved' || line.verdict === 'changes') && typeof line.text === 'string') {
        const first = line.verdict === 'approved' ? '# Review: approved\n' : '# Review: changes requested\n';
        if (line.text.startsWith(first)) return toolResult(line.text, line.verdict);
      }
    } catch { /* Not the documented line: no verdict. */ }
    return toolResult(`The person's verdict could not be read. ${NO_VERDICT_WORDS}`, null);
  }
  if (aborted || run.killed) return toolResult(`The review was stopped before the person gave a verdict, and Sidelit withdrew it. ${NO_VERDICT_WORDS}`, null);
  if (run.code === 1) return toolResult(`${said ?? 'sidelit: no verdict'}. ${NO_VERDICT_WORDS}`, null);
  return toolResult(`Sidelit could not take the review: ${said ?? `sidelit review exited with ${run.code}`}. Only a .md or .markdown file that exists can be reviewed.`, null, true);
}
type Exec = (command: string, args: string[], options: { signal?: AbortSignal; cwd?: string; maxBuffer?: number }) => Promise<ExecResult>;
export function reviewTool(pi: { exec: Exec }, find: (project: string) => Promise<string | undefined> = project => findSidelit(process.env, isExecutable, project)) {
  return {
    name: 'sidelit_review',
    label: 'Sidelit review',
    description: 'Hand a Markdown plan or report to the person in Sidelit and wait for their one verdict on it: approved, or changes requested with their notes on passages. Blocks until they answer, for up to an hour. Returns the review as Markdown whose first line is "# Review: approved" or "# Review: changes requested". Anything else is no verdict, which is never approval.',
    promptSnippet: 'Ask the person for their verdict on a Markdown plan or report in Sidelit, and wait for it',
    promptGuidelines: [
      'Use sidelit_review when the person should approve a Markdown plan or report before you act on it. Call it once per document and wait for the result.',
      'When sidelit_review returns no verdict, do not go on as if approved; ask the person in the conversation instead.',
    ],
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The Markdown file (.md or .markdown) to review, relative to the working directory or absolute.' },
        label: { type: 'string', description: 'Optional: a few words that say what is waiting, shown to the person after "Pi:".' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(_toolCallId: string, params: { path?: unknown; label?: unknown }, signal?: AbortSignal, _onUpdate?: unknown, ctx?: { cwd?: string }): Promise<ToolResult> {
      const path = typeof params?.path === 'string' ? params.path.replace(/^@/, '') : '';
      if (!path.trim()) return toolResult('Give the Markdown file to review as path.', null, true);
      const cwd = ctx?.cwd ?? process.cwd();
      const command = await find(cwd);
      if (!command) return toolResult(`The sidelit command was not found in Applications, in ~/.local/bin, or on PATH outside this project, so nothing was opened. ${NO_VERDICT_WORDS}`, null);
      const run = await pi.exec(command, ['review', '--from', reviewFrom(params?.label), '--json', '--', isAbsolute(path) ? path : join(cwd, path)], { signal, cwd, maxBuffer: 1024 * 1024 });
      return reviewResult(run, !!signal?.aborted);
    },
  };
}

export default function sidelit(pi: ExtensionAPI) {
  let server: ReturnType<typeof createServer> | undefined;
  let registration: { id: string; socketPath: string; projectRoot: string; sessionId?: string; blockId?: string; label: string; process: string; busy: boolean; pid: number; piSessionId: string; protocol: number; oldestProtocol: number; answers: true } | undefined;
  let context: ExtensionContext;
  let seen = new Map<string, Record>();
  const answers = new Map<string, Held>();
  // The requests whose run is going on now (more than one only when Pi took queued requests together), the words of the
  // latest assistant message that had any, and how the latest assistant message ended.
  let running: string[] = [], latest: string | undefined, ended: string | undefined;
  // The run ends at Pi settling or at the next turn's first message, whichever comes first; the last words it said are
  // the answer. A run that was stopped or failed says so, since those words may be half a sentence or only a preamble.
  const finish = (aborted = false) => {
    const text = latest?.trim(), stopped = aborted || ended === 'aborted' || ended === 'error';
    for (const id of running) if (answers.get(id)?.state === 'running')
      answers.set(id, text ? { state: 'done', ...bounded(text), ...(stopped ? { stopped } : {}) } : { state: 'done' });
    running = []; latest = undefined; ended = undefined;
  };
  const sockets = new Set<Socket>();
  let writes = Promise.resolve();
  const publish = (busy: boolean) => {
    if (!registration) return writes;
    registration.busy = busy;
    const file = registration.socketPath + '.json', json = JSON.stringify(registration);
    writes = writes.then(async () => {
      await writeFile(file + '.tmp', json, { mode: 0o600 });
      await rename(file + '.tmp', file);
    });
    return writes;
  };
  const stop = async () => {
    const current = registration; registration = undefined;
    for (const socket of sockets) socket.destroy();
    if (server) { const closing = server; server = undefined; await new Promise<void>(resolve => closing.close(() => resolve())); }
    await writes.catch(() => {}); writes = Promise.resolve();
    if (current) await Promise.all([current.socketPath, current.socketPath + '.json', current.socketPath + '.json.tmp'].map(p => unlink(p).catch(() => {})));
    seen.clear(); answers.clear(); running = []; latest = undefined; ended = undefined;
  };
  const saveRecord = (id: string, record: Record) => {
    seen.set(id, record);
    pi.appendEntry('sidelit_feedback_receipt', { id, ...record });
  };
  // sendUserMessage returns nothing and Pi swallows rejections such as missing auth.
  // Unconsumed, with Pi idle and nothing queued, means the request will never run.
  const notStarted = (record: Record) => record.receipt.status === 'received' && context.isIdle() && !context.hasPendingMessages()
    && Date.now() - (record.sentAt ?? 0) >= NOT_STARTED_AFTER_MS;
  const deliver = (message: Feedback, digest: string) => {
    const receipt: Receipt = { id: message.id, status: 'received', delivery: context.isIdle() ? 'submitted' : 'queued' };
    // Record only after sending, so a synchronous failure leaves the ID free to retry.
    // The API is void: only message_start below proves Pi consumed the instruction.
    pi.sendUserMessage(promptFor(message), { deliverAs: 'followUp' });
    saveRecord(message.id, { digest, receipt, sentAt: Date.now() });
    if (asksForAnswer(message) && !answers.has(message.id)) {
      answers.set(message.id, { state: 'waiting' });
      for (const id of answers.keys()) { if (answers.size <= MAX_ANSWERS) break; if (!running.includes(id)) answers.delete(id); }
    }
    return receipt;
  };
  const accept = (received: unknown) => {
    if (!context || !registration) throw new Error('Pi session is closing');
    // `v` names the protocol and is not part of the request: a resent request is known by the rest.
    let value = received;
    if (protocolOf(received) !== undefined) { const { v: _v, ...rest } = received as Versioned; value = rest; }
    if (value && typeof value === 'object' && 'op' in value && value.op === 'ping') return { id: (value as { id?: string }).id, status: 'ready', protocol: PROTOCOL, oldestProtocol: OLDEST_PROTOCOL, busy: !context.isIdle(), pid: process.pid };
    if (value && typeof value === 'object' && 'op' in value && value.op === 'status') {
      const record = seen.get(String((value as { id?: string }).id));
      if (!record) throw new Error('No receipt for that message in this Pi session');
      return notStarted(record) ? { id: record.receipt.id, status: 'failed', delivery: 'none' } : record.receipt;
    }
    if (value && typeof value === 'object' && 'op' in value && value.op === 'answer') {
      const id = String((value as { id?: string }).id);
      if (!seen.has(id)) throw new Error('No receipt for that message in this Pi session');
      const held = answers.get(id);
      if (held && held.state !== 'done') return { id, status: 'waiting' };
      // A Change, a batch, a run that ended with no words, or one this extension no longer holds since a reload.
      return held?.text === undefined ? { id, status: 'none' } : { id, status: 'answered', text: held.text, cut: !!held.cut, ...(held.stopped ? { stopped: true } : {}) };
    }
    if (!validFeedback(value, registration.projectRoot)) throw new Error('Invalid feedback or different project');
    const message: Feedback = value;
    const digest = createHash('sha256').update(JSON.stringify(message)).digest('hex');
    const previous = seen.get(message.id);
    if (previous) {
      if (previous.digest !== digest) throw new Error('Message ID was already used with different content');
      if (notStarted(previous)) return deliver(message, digest);
      return { ...previous.receipt, status: previous.receipt.status === 'received' ? 'received' : 'duplicate' };
    }
    if (seen.size >= 2000) throw new Error('Session feedback limit reached; start a new Pi session');
    return deliver(message, digest);
  };
  const start = async (ctx: ExtensionContext) => {
    await stop(); context = ctx;
    if (!process.getuid) throw new Error('Sidelit currently requires macOS or Linux');
    const directory = registryDirectory();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || metadata.uid !== process.getuid() || (metadata.mode & 0o077)) throw new Error('Unsafe Sidelit registry directory');
    const session = ctx.sessionManager.getSessionId();
    const id = createHash('sha256').update(`${process.pid}:${session}`).digest('hex').slice(0, 32);
    registration = { id, socketPath: join(directory, id + '.sock'), projectRoot: await realpath(ctx.cwd), sessionId: process.env.REX_SESSION, blockId: process.env.REX_BLOCK, label: `Pi · ${basename(ctx.cwd)} · ${session.slice(0, 8)}`, process: 'pi', pid: process.pid, piSessionId: session, busy: !ctx.isIdle(), protocol: PROTOCOL, oldestProtocol: OLDEST_PROTOCOL, answers: true };
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type === 'custom' && entry.customType === 'sidelit_feedback_receipt') {
        const data = entry.data as { id?: string; digest?: string; receipt?: Receipt; sentAt?: number };
        if (data?.id && data.digest && data.receipt) seen.set(data.id, { digest: data.digest, receipt: data.receipt, sentAt: data.sentAt });
      }
    }
    server = createServer(socket => {
      sockets.add(socket); socket.setTimeout(3000, () => socket.destroy());
      let bytes = 0, buffer = '', handled = false; const decoder = new StringDecoder('utf8');
      socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
      socket.on('data', chunk => {
        if (handled) return;
        bytes += chunk.length; if (bytes > 64 * 1024) { socket.destroy(); return; }
        buffer += decoder.write(chunk);
        const newline = buffer.indexOf('\n'); if (newline < 0) return;
        handled = true;
        let id = '', versioned = false;
        // An answer names its protocol only to a Sidelit that named one.
        const answer = (reply: object) => socket.end(JSON.stringify(versioned ? { v: PROTOCOL, ...reply } : reply) + '\n');
        try {
          const value = JSON.parse(buffer.slice(0, newline)); id = typeof value.id === 'string' ? value.id.slice(0, 128) : '';
          versioned = !!value && typeof value === 'object' && 'v' in value;
          answer(accept(value));
        } catch (error) { answer({ id, status: 'error', error: String(error) }); }
      });
    });
    await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(registration!.socketPath, resolve); });
    await chmod(registration.socketPath, 0o600); await publish(!ctx.isIdle());
  };
  pi.on('session_start', async (_event, ctx) => { try { await start(ctx); } catch (error) { await stop(); ctx.ui.notify(`Sidelit bridge: ${String(error)}`, 'error'); } });
  pi.on('session_shutdown', stop);
  pi.on('agent_start', () => publish(true));
  pi.on('agent_settled', event => {
    // Pi stopped working, which is not the same as the request succeeding. Its answer is fixed first, so an app that
    // sees `settled` finds it.
    finish(event?.aborted === true);
    for (const [id, record] of seen) if (record.receipt.status === 'accepted') saveRecord(id, { ...record, receipt: { id, status: 'settled', delivery: 'consumed' } });
    return publish(false);
  });
  pi.on('message_start', event => {
    const role: string = event.message.role;
    if (role !== 'user') {
      // Anything but Pi's own message or a tool's result (another extension's message, say) that comes after Pi had
      // finished speaking starts a turn that is not this request's. One that comes while Pi is still at work does not.
      if (role !== 'assistant' && role !== 'toolResult' && ended !== undefined && ended !== 'toolUse') finish();
      return;
    }
    const content = event.message.content;
    const text = typeof content === 'string' ? content : content.filter(c => c.type === 'text').map(c => c.text).join('\n');
    const id = /^Sidelit feedback \[([a-zA-Z0-9_.:-]+)\]/.exec(text)?.[1];
    const record = id && seen.get(id);
    // Any user message ends the run before it, so a later turn never replaces an answer. The one exception: requests
    // Pi takes together, with nothing said between them, are answered by one reply, which then shows under each.
    const together = !!id && running.length > 0 && ended === undefined && answers.get(id)?.state === 'waiting';
    if (!together) finish();
    if (id && record) saveRecord(id, { ...record, receipt: { id, status: 'accepted', delivery: 'consumed' } });
    if (id && answers.get(id)?.state === 'waiting') { answers.set(id, { state: 'running' }); running.push(id); }
  });
  pi.on('message_end', event => {
    if (!running.length || event.message.role !== 'assistant') return;
    // A last message with no words (a tool call, or one that failed before it said anything) does not erase the answer.
    const text = words(event.message.content as Content);
    if (text.trim()) latest = text;
    ended = String((event.message as { stopReason?: unknown }).stopReason ?? 'stop');
  });
  // A Pi from before tools is still a Sidelit link; it only has no sidelit_review.
  pi.registerTool?.(reviewTool(pi));
  pi.registerCommand('sidelit-status',{ description: 'Show the Sidelit feedback bridge status', handler: async (_args, ctx) => { ctx.ui.notify(registration ? `Sidelit connected for ${registration.projectRoot}` : 'Sidelit bridge is not running', 'info'); } });
}
