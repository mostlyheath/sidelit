// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReviewPanel from '../src/ReviewPanel';
import { api } from '../src/api';
import { emptyReview, ReviewNotes } from '../src/review';
import type { FeedbackMessage } from '../src/inspection';

vi.mock('../src/api', () => ({ api: { agentTargets: vi.fn(), focusAgent: vi.fn(), claudeNoteTargets: vi.fn(async () => []) } }));
let root: Root | undefined;
const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
afterEach(async () => { store.clear(); await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const note = (id: string): FeedbackMessage => ({ id, source: 'sidelit', intent: 'explain', projectRoot: '/repo', document: { path: `/repo/${id}.md`, format: 'markdown', revision: 0 }, selection: { type: 'text', text: `Quote ${id}` }, instruction: '' });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.review-panel button')].find(b => b.textContent === text)!;
async function fixture(stale = false, sessions = [{ id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }], failSend = false, saved = true, onSetUpAgents?: () => void) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.agentTargets).mockResolvedValue(sessions);
  const send = vi.fn(async (_target: string, message: { id: string }) => ({ id: message.id, status: 'accepted' as const, delivery: 'consumed' as const }));
  const store = new ReviewNotes({ loadReview: async () => emptyReview(), storeReview: async () => {}, sendReview: failSend ? async () => { throw Error('Receipt lost'); } : send, feedbackStatus: async () => { throw Error('unused'); } });
  await store.load(); if (saved) { await store.save(note('one')); await store.save(note('two')); }
  const onEdit = vi.fn(), onReveal = vi.fn(), onClose = vi.fn(), confirm = vi.fn(async (_title: string, _detail: string) => true), onExport = vi.fn();
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const render = (open: boolean) => act(async () => root!.render(<ReviewPanel store={store} open={open} onClose={onClose} onEdit={onEdit} onReveal={onReveal} isStale={() => stale} confirm={confirm} onExport={onExport} onSetUpAgents={onSetUpAgents} />));
  await render(true);
  return { store, send, onEdit, onReveal, onClose, render, confirm, onExport };
}
const sendButton = () => [...document.querySelectorAll<HTMLButtonElement>('.review-panel button')].find(b => /^(Send( \d+)?( to Pi)?|Working…|Sent|Retry batch)$/.test(b.textContent!))!;
const more = () => act(async () => button('More').click());
const item = (text: string) => [...document.querySelectorAll<HTMLElement>('.review-panel [role="menuitem"]')].find(b => b.textContent === text)!;
async function selectNote() { await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Select note 1"]')!.click()); }
async function selectTarget() { await act(async () => { const line = document.querySelector<HTMLElement>('.feedback-session-line'); if (line) line.click(); }); await act(async () => { const select = document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!; select.value = 'pi'; select.dispatchEvent(new Event('change', { bubbles: true })); }); }
describe('review list controls', () => {
  it('requires an explicit target, shows the exact payload, and sends only selected notes', async () => {
    const { send } = await fixture();
    expect(document.activeElement?.tagName).toBe('H2');
    expect(sendButton().disabled).toBe(true);
    // The only connected session is already chosen, as in the composer, and is one line, not a picker.
    expect(document.querySelector('select[aria-label="Session for notes"]')).toBeNull();
    expect(document.querySelector('.feedback-session-line')!.textContent).toBe('to Pi · repo');
    expect(sendButton().textContent).toBe('Send to Pi');
    await selectNote(); expect(sendButton().textContent).toBe('Send 1 to Pi'); expect(sendButton().disabled).toBe(false);
    expect(document.querySelector('.review-payload pre')?.textContent).toContain('Quote one');
    expect(document.querySelector('.review-payload pre')?.textContent).not.toContain('Quote two');
    await act(async () => sendButton().click());
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('pi');
    expect((send.mock.calls[0][1] as any).notes.map((n: FeedbackMessage) => n.id)).toEqual(['one']);
    expect(document.body.textContent).toContain('Acceptance does not mean the work is finished');
    expect(button('Edit note').disabled).toBe(true);
    const rows = document.querySelectorAll('.review-list li');
    expect(rows[0].textContent).toContain('Accepted');
    expect(rows[1].textContent).toContain('Unsent');
  });
  it('retains the list on Hide, reveals captures, and requires stale-context consent', async () => {
    const { send, onReveal, render } = await fixture(true);
    await act(async () => button('Reveal').click()); expect(onReveal).toHaveBeenCalledWith(note('one'));
    await selectNote(); await selectTarget(); expect(sendButton().disabled).toBe(true);
    await act(async () => document.querySelector<HTMLInputElement>('.review-stale input')!.click());
    expect(sendButton().disabled).toBe(false);
    await render(false); expect(document.querySelector<HTMLElement>('.review-panel')!.hidden).toBe(true);
    await render(true); expect(document.querySelector<HTMLInputElement>('input[aria-label="Select note 1"]')!.checked).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await selectTarget(); await act(async () => sendButton().click()); expect(send).toHaveBeenCalledTimes(1);
  });
  it('supports edit and removal without changing document content', async () => {
    const { store, onEdit } = await fixture();
    await act(async () => button('Edit note').click()); expect(onEdit).toHaveBeenCalledWith(note('one'));
    await act(async () => button('Remove').click());
    expect(store.snapshot().record.notes.map(n => n.id)).toEqual(['two']);
    await more(); await act(async () => item('Delete all').click()); expect(store.snapshot().record.notes).toEqual([]);
    expect(document.body.textContent).toContain('Save as note');
  });
});

describe('review list without Pi', () => {
  it('copies the selected notes as the same prompt Pi would get, without sending', async () => {
    const { send } = await fixture();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await more(); expect(item('Copy').getAttribute('aria-disabled')).toBe('true');
    expect(item('Copy').title).toBe('Select at least one note first');
    await act(async () => item('Copy').click()); expect(writeText).not.toHaveBeenCalled();
    await act(async () => item('Copy').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await selectNote(); await more();
    await act(async () => item('Copy').click());
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = (writeText.mock.calls[0] as unknown as string[])[0];
    expect(copied).toContain('Review batch: 1 notes');
    expect(copied).toContain('Quote one');
    expect(copied).not.toContain('Quote two');
    expect(send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('cannot see whether it was sent');
    expect(document.querySelectorAll('.review-list li')[0].textContent).toContain('Unsent');
  });
});

describe('Notes layout and sessions', () => {
  it('shows no project heading while every note is from one project, and names each project once when there are two', async () => {
    const { store } = await fixture();
    expect(document.querySelectorAll('.review-project').length).toBe(0);
    await act(async () => { await store.save({ ...note('three'), projectRoot: '/other' }); });
    expect(document.querySelectorAll('.review-project').length).toBe(2);
    expect([...document.querySelectorAll('.review-project')].map(p => p.textContent)).toEqual(['repo/repo', 'other/other']);
    expect(document.querySelector('.review-list')!.textContent).not.toContain('/repo');
  });
  it('keeps each note\'s buttons in its row, in the Tab order, in a column of their own that CSS shows on hover and focus', async () => {
    await fixture();
    const row = document.querySelector('.review-list li')!;
    const buttons = [...row.querySelectorAll<HTMLButtonElement>('.review-note-actions button')];
    expect(buttons.map(b => b.textContent)).toEqual(['Edit note', 'Reveal', 'Remove']);
    expect(buttons.every(b => b.tabIndex >= 0 && !b.hidden)).toBe(true);
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.review-note-actions \{[^}]*grid-column: 2[^}]*opacity: 0/);
    expect(css).not.toMatch(/\.review-note-actions \{[^}]*position: absolute/);
    expect(css).toMatch(/\.review-list li:hover \.review-note-actions,\s*\.review-list li:focus-within \.review-note-actions \{[^}]*opacity: 1/);
    expect(css).not.toMatch(/\.review-note-actions \{[^}]*display: none/);
  });
  it('keeps Copy, Export and Delete all under More, exports, and asks before deleting', async () => {
    const { store, confirm, onExport } = await fixture();
    const panel = document.querySelector('.review-panel')!;
    expect([...panel.querySelectorAll('button')].map(b => b.textContent)).not.toContain('Delete all');
    await more();
    expect([...panel.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)).toEqual(['Copy', 'Export', 'Delete all']);
    expect(item('Delete all').classList.contains('destructive')).toBe(true);
    // With nothing ticked, Export takes every note.
    await act(async () => item('Export').click());
    expect(onExport).toHaveBeenCalledTimes(1);
    expect((onExport.mock.calls[0][0] as FeedbackMessage[]).map(n => n.id)).toEqual(['one', 'two']);
    await more();
    // A refusal deletes nothing; consent deletes.
    confirm.mockResolvedValueOnce(false);
    await act(async () => item('Delete all').click());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/Delete all saved review notes/);
    expect(store.snapshot().record.notes.length).toBe(2);
    await more();
    await act(async () => item('Delete all').click());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(store.snapshot().record.notes).toEqual([]);
  });
  it('gives the More trigger the footer control height', () => {
    expect(readFileSync('src/style.css', 'utf8')).toMatch(/\.review-panel \.feedback-footer \.menu-trigger\s*\{[^}]*min-height: var\(--control-height\)/);
  });
  it('keeps the session the person chose when it disconnects, and does not move to another', async () => {
    const both = [{ id: 'a', label: 'A', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'B', projectRoot: '/repo', connected: true, busy: false }];
    const { send } = await fixture(false, both);
    const select = () => document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!;
    await act(async () => { select().value = 'a'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    await selectNote();
    expect(sendButton().disabled).toBe(false);
    // A goes away; B is the only one left. Refresh must not pick it.
    vi.mocked(api.agentTargets).mockResolvedValue([both[1]]);
    await act(async () => button('Refresh').click());
    expect(select().value).toBe('a');
    expect(select().textContent).toContain('no longer connected');
    expect(sendButton().disabled).toBe(true);
    expect(sendButton().title).toMatch(/no longer connected/);
    expect(send).not.toHaveBeenCalled();
    await act(async () => { select().value = 'b'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(sendButton().disabled).toBe(false);
  });
  it('keeps the chosen session across closing and reopening Notes, even when another is the only one connected', async () => {
    const both = [{ id: 'a', label: 'A', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'B', projectRoot: '/repo', connected: true, busy: false }];
    const { send, render } = await fixture(false, both);
    const select = () => document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!;
    await act(async () => { select().value = 'a'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    await selectNote();
    await render(false);
    vi.mocked(api.agentTargets).mockResolvedValue([both[1]]);
    await render(true);
    expect(select().value).toBe('a');
    expect(sendButton().disabled).toBe(true);
    await act(async () => document.querySelector('.review-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    expect(send).not.toHaveBeenCalled();
  });
  it('turns Send and Ctrl+Enter off while the session list is being refreshed', async () => {
    const one = { id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false };
    const { send } = await fixture(false, [one]);
    await selectNote();
    expect(sendButton().disabled).toBe(false);
    let finish!: (list: typeof one[]) => void;
    vi.mocked(api.agentTargets).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await act(async () => document.querySelector<HTMLElement>('.feedback-session-line')!.click());
    await act(async () => button('Refresh').click());
    expect(sendButton().disabled).toBe(true);
    expect(sendButton().title).toMatch(/Looking for sessions/);
    await act(async () => document.querySelector('.review-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    expect(send).not.toHaveBeenCalled();
    await act(async () => finish([{ ...one, connected: false }]));
    expect(sendButton().disabled).toBe(true);
  });
  it('does not choose between several connected sessions, and remembers the choice', async () => {
    const two = [{ id: 'a', label: 'A', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'B', projectRoot: '/repo', connected: true, busy: false }];
    await fixture(false, two);
    const select = () => document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!;
    expect(select().value).toBe('');
    await act(async () => { select().value = 'b'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(localStorage.getItem('sidelit.target:/repo')).toBe('b');
  });
  // SID-42: the picker and Send name an agent only once one is chosen, whatever is listed.
  it('labels the picker To with only Pi sessions listed, and reads Send until one is chosen', async () => {
    const two = [{ id: 'a', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'Pi', projectRoot: '/repo/site', connected: true, busy: false }];
    await fixture(false, two);
    const select = () => document.querySelector<HTMLSelectElement>('.review-panel .feedback-target select')!;
    expect(document.querySelector('.review-panel .feedback-target span')!.textContent).toBe('To');
    expect(select().getAttribute('aria-label')).toBe('Session for notes');
    expect(button('Refresh').getAttribute('aria-label')).toBe('Refresh sessions for notes');
    const help = () => document.querySelector('.review-help')!.textContent;
    expect(sendButton().textContent).toBe('Send');
    expect(help()).toContain('Nothing sends automatically; Send sends only the notes you tick.');
    await selectNote();
    expect(sendButton().textContent).toBe('Send 1');
    expect(sendButton().title).toBe('Choose a connected session first');
    await act(async () => { select().value = 'b'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(sendButton().textContent).toBe('Send 1 to Pi');
    expect(help()).toContain('Send to Pi sends only the notes you tick.');
  });
  it('offers Set Up Agents beside the setup sentence, and Delete all names no agent', async () => {
    const setUp = vi.fn();
    const { confirm } = await fixture(false, [], false, true, setUp);
    const status = document.querySelector('.review-panel p.feedback-status')!;
    expect(status.textContent).toBe('No agent session running in a folder that holds every note’s document can take them. Tools → Set Up Agents… shows what can be connected. Set Up Agents…');
    await act(async () => status.querySelector('button')!.click());
    expect(setUp).toHaveBeenCalledOnce();
    await more();
    await act(async () => item('Delete all').click());
    expect(confirm.mock.calls[0][1]).toBe('This deletes the local notes and delivery record. It does not change documents or cancel work an agent already received.');
  });
  it('says what belongs in empty Notes in one sentence, and draws no empty groups', async () => {
    await fixture(false, [{ id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }], false, false);
    const empty = [...document.querySelectorAll('.review-panel p')].map(p => p.textContent);
    expect(empty).toContain('Select text, then choose Save as note in the request to keep it here.');
    expect(document.querySelectorAll('.review-panel .review-project, .review-panel .review-list li')).toHaveLength(0);
  });
  it('offers Refresh, and the setup sentence, when no session is connected, and Refresh looks again', async () => {
    const { send } = await fixture(false, []);
    expect([...document.querySelectorAll('.review-panel p.feedback-status')].map(p => p.textContent)).toEqual(['No agent session running in a folder that holds every note’s document can take them. Tools → Set Up Agents… shows what can be connected.']);
    // No agent is named where none is chosen, and no route: someone who uses only Claude Code is not sent to Pi's setup.
    expect(document.querySelector('.review-panel .feedback-delivery')!.textContent).not.toMatch(/\bPi\b|Claude Code|Codex|hook|doctor/);
    expect(sendButton().textContent).toBe('Send');
    const before = vi.mocked(api.agentTargets).mock.calls.length;
    await act(async () => document.querySelector<HTMLButtonElement>('.review-panel [aria-label="Refresh sessions for notes"]')!.click());
    expect(vi.mocked(api.agentTargets).mock.calls.length).toBe(before + 1);
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps Refresh for a frozen batch whose delivery is unconfirmed, and keeps it addressed to its own session when the list changes', async () => {
    await fixture(false, undefined, true);
    await selectNote();
    await act(async () => sendButton().click());
    expect(document.querySelector('.review-panel .feedback-session')!.textContent).toBe('to Pi · repo');
    expect(document.body.textContent).toContain('Delivery unconfirmed');
    const reload = document.querySelector<HTMLButtonElement>('.review-panel [aria-label="Refresh sessions for notes"]')!;
    expect(reload.disabled).toBe(false);
    const lookups = vi.mocked(api.agentTargets).mock.calls.length;
    vi.mocked(api.agentTargets).mockResolvedValue([{ id: 'other', label: 'Other', projectRoot: '/repo', connected: true, busy: false }]);
    await act(async () => reload.click());
    expect(vi.mocked(api.agentTargets).mock.calls.length).toBe(lookups + 1);
    // The batch stays addressed to its own session, shown as gone; the other session is not substituted.
    expect(document.querySelector('.review-panel .feedback-session')!.textContent).toBe('pi · disconnected');
  });
  it('shows a gone session on one truncated line with its full text in the title', async () => {
    await fixture(false, undefined, true);
    await selectNote();
    await act(async () => sendButton().click());
    vi.mocked(api.agentTargets).mockResolvedValue([]);
    await act(async () => document.querySelector<HTMLButtonElement>('.review-panel [aria-label="Refresh sessions for notes"]')!.click());
    const line = document.querySelector<HTMLElement>('.review-panel .feedback-session')!;
    expect(line.textContent).toBe('pi · disconnected'); expect(line.title).toBe('pi · disconnected');
    expect(readFileSync('src/style.css', 'utf8')).toMatch(/\.feedback-session \{[^}]*text-overflow: ellipsis[^}]*white-space: nowrap/);
  });
  it('shows the limit of notes only when the list is within five of it', async () => {
    const { store } = await fixture();
    expect(document.querySelector('.review-panel h2')!.textContent).toBe('Notes 2');
    for (let i = 3; i <= 15; i++) await act(async () => { await store.save(note('n' + i)); });
    expect(document.querySelector('.review-panel h2')!.textContent).toBe('Notes 15/20');
  });
  it('does not say where answers appear while a batch is unconfirmed', async () => {
    await fixture(false, undefined, true);
    await selectNote();
    await act(async () => sendButton().click());
    expect(document.body.textContent).toContain('Delivery unconfirmed');
    expect(document.body.textContent).not.toContain('Answers appear in Pi');
  });
  it('draws a note\'s review notice as a quiet line, and its buttons as plain muted text, with none red', async () => {
    await fixture(true);
    const notice = document.querySelector('.review-note-notice')!;
    expect(notice.textContent).toBe('Captured version needs review. ');
    expect(document.querySelector('.review-list .feedback-notice')).toBeNull();
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.review-note-notice \{[^}]*color: var\(--muted\)/);
    expect(css).not.toMatch(/\.review-note-notice \{[^}]*background/);
    const buttons = [...document.querySelectorAll('.review-note-actions button')];
    expect(buttons.every(b => b.classList.contains('quiet') && !b.classList.contains('destructive'))).toBe(true);
    expect(css).toMatch(/\.review-note-actions button \{[^}]*color: var\(--muted\)/);
  });
});

describe('Claude Code in the Notes picker', () => {
  const CLAUDE = { id: 'claude-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude' as const, agent: 'claude' as const, answers: false };
  const options = () => [...document.querySelectorAll<HTMLOptionElement>('.review-panel select option')].map(o => o.textContent);
  const status = () => [...document.querySelectorAll('.review-panel .feedback-status')].map(s => s.textContent).join('\n');
  it('lists a session Rust lists beside Pi, chooses neither, and asks Rust about the notes ticked', async () => {
    vi.mocked(api.claudeNoteTargets).mockResolvedValue([CLAUDE]);
    await fixture();
    expect(options()).toEqual(['Choose a session…', 'Pi · /repo', 'Claude Code hook · ready']);
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!.value).toBe('');
    // Before any is ticked, the project's notes; then only the ticked ones.
    expect(vi.mocked(api.claudeNoteTargets).mock.calls[0]).toEqual([['/repo/one.md', '/repo/two.md'], undefined]);
    await selectNote();
    expect(vi.mocked(api.claudeNoteTargets).mock.calls.at(-1)).toEqual([['/repo/one.md'], undefined]);
    await act(async () => { const select = document.querySelector<HTMLSelectElement>('select[aria-label="Session for notes"]')!; select.value = 'claude-1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect([...document.querySelectorAll('.review-panel button')].some(b => b.textContent === 'Send 1 to Claude Code')).toBe(true);
    expect(status()).toContain('Nothing is typed.');
  });
  it('says why a session takes nothing, and offers no notice as a destination', async () => {
    const why = 'Its folder does not hold every document these notes are about, so nothing was sent. Select notes about documents in that folder, or send them to Pi.';
    vi.mocked(api.claudeNoteTargets).mockResolvedValue([{ ...CLAUDE, why }, { id: 'claude-folder', label: 'Claude Code requests', projectRoot: '', connected: false, busy: false, route: 'claude', agent: 'claude', answers: false, why: 'Open the documents these notes are about, or their folder, to send them to Claude Code, so nothing was sent.' }]);
    await fixture(false, []);
    await selectNote();
    // Only a destination is an option; the lone one is chosen, and says why it takes nothing.
    expect(document.querySelector('.feedback-session-line')!.textContent).toBe('to Claude Code hook · not ready');
    expect(status()).toContain('Claude Code: Its folder does not hold every document these notes are about. Select notes');
    const send = [...document.querySelectorAll<HTMLButtonElement>('.review-panel button')].find(b => b.textContent === 'Send 1 to Claude Code')!;
    expect(send.disabled).toBe(true);
    expect(send.title).toContain('does not hold every document');
  });
  it('shows nothing of Claude Code when Rust lists none, as for someone who never turned requests on', async () => {
    vi.mocked(api.claudeNoteTargets).mockResolvedValue([]);
    await fixture();
    await selectNote();
    expect(document.querySelector('.review-panel')!.textContent).not.toContain('Claude Code');
    expect(sendButton().textContent).toBe('Send 1 to Pi');
  });
});
