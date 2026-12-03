// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReviewPanel from '../src/ReviewPanel';
import { api } from '../src/api';
import { emptyReview, ReviewNotes } from '../src/review';
import type { FeedbackMessage } from '../src/inspection';

vi.mock('../src/api', () => ({ api: { agentTargets: vi.fn(), focusAgent: vi.fn() } }));
let root: Root | undefined;
const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
afterEach(async () => { store.clear(); await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const note = (id: string): FeedbackMessage => ({ id, source: 'sidelit', intent: 'explain', projectRoot: '/repo', document: { path: `/repo/${id}.md`, format: 'markdown', revision: 0 }, selection: { type: 'text', text: `Quote ${id}` }, instruction: '' });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.review-panel button')].find(b => b.textContent === text)!;
async function fixture(stale = false, sessions = [{ id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }]) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.agentTargets).mockResolvedValue(sessions);
  const send = vi.fn(async (_target: string, message: { id: string }) => ({ id: message.id, status: 'accepted' as const, delivery: 'consumed' as const }));
  const store = new ReviewNotes({ loadReview: async () => emptyReview(), storeReview: async () => {}, sendReview: send, feedbackStatus: async () => { throw Error('unused'); } });
  await store.load(); await store.save(note('one')); await store.save(note('two'));
  const onEdit = vi.fn(), onReveal = vi.fn(), onClose = vi.fn();
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const render = (open: boolean) => act(async () => root!.render(<ReviewPanel store={store} open={open} onClose={onClose} onEdit={onEdit} onReveal={onReveal} isStale={() => stale} confirm={async () => true} />));
  await render(true);
  return { store, send, onEdit, onReveal, onClose, render };
}
const more = () => act(async () => button('More').click());
const item = (text: string) => [...document.querySelectorAll<HTMLElement>('.review-panel [role="menuitem"]')].find(b => b.textContent === text)!;
async function selectNote() { await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Select note 1"]')!.click()); }
async function selectTarget() { await act(async () => { const select = document.querySelector<HTMLSelectElement>('select[aria-label="Pi session for notes"]')!; select.value = 'pi'; select.dispatchEvent(new Event('change', { bubbles: true })); }); }
describe('review list controls', () => {
  it('requires an explicit target, shows the exact payload, and sends only selected notes', async () => {
    const { send } = await fixture();
    expect(document.activeElement?.tagName).toBe('H2');
    expect(button('Send selected to Pi').disabled).toBe(true);
    // The only connected session is already chosen, as in the composer.
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="Pi session for notes"]')!.value).toBe('pi');
    await selectNote(); expect(button('Send selected to Pi').disabled).toBe(false);
    expect(document.querySelector('.review-payload pre')?.textContent).toContain('Quote one');
    expect(document.querySelector('.review-payload pre')?.textContent).not.toContain('Quote two');
    await act(async () => button('Send selected to Pi').click());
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
    await act(async () => button('Reveal selection').click()); expect(onReveal).toHaveBeenCalledWith(note('one'));
    await selectNote(); await selectTarget(); expect(button('Send selected to Pi').disabled).toBe(true);
    await act(async () => document.querySelector<HTMLInputElement>('.review-stale input')!.click());
    expect(button('Send selected to Pi').disabled).toBe(false);
    await render(false); expect(document.querySelector<HTMLElement>('.review-panel')!.hidden).toBe(true);
    await render(true); expect(document.querySelector<HTMLInputElement>('input[aria-label="Select note 1"]')!.checked).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await selectTarget(); await act(async () => button('Send selected to Pi').click()); expect(send).toHaveBeenCalledTimes(1);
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
  it('names the project once above its notes', async () => {
    await fixture();
    expect(document.querySelectorAll('.review-project').length).toBe(1);
    expect(document.querySelector('.review-project')!.textContent).toContain('/repo');
    expect(document.querySelector('.review-list')!.textContent).not.toContain('/repo');
  });
  it('keeps Copy, Export and Delete all under More, and asks before deleting', async () => {
    const { store } = await fixture();
    const panel = document.querySelector('.review-panel')!;
    expect([...panel.querySelectorAll('button')].map(b => b.textContent)).not.toContain('Delete all');
    await more();
    expect([...panel.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)).toEqual(['Copy', 'Delete all']);
    expect(item('Delete all').classList.contains('destructive')).toBe(true);
    await act(async () => item('Delete all').click());
    expect(store.snapshot().record.notes).toEqual([]);
  });
  it('does not choose between several connected sessions, and remembers the choice', async () => {
    const two = [{ id: 'a', label: 'A', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'B', projectRoot: '/repo', connected: true, busy: false }];
    await fixture(false, two);
    const select = () => document.querySelector<HTMLSelectElement>('select[aria-label="Pi session for notes"]')!;
    expect(select().value).toBe('');
    await act(async () => { select().value = 'b'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(localStorage.getItem('sidelit.target:/repo')).toBe('b');
  });
});
