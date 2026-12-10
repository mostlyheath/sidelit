// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Sidebar from '../src/Sidebar';
import Outline from '../src/Outline';
import { Requests } from '../src/requests';

vi.mock('../src/api', () => ({ api: { list: vi.fn(async () => []), collapse: vi.fn(), choose: vi.fn(async () => {}) } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function sidebar(extra: Partial<ComponentProps<typeof Sidebar>> = {}) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const props: ComponentProps<typeof Sidebar> = {
    asideRef: { current: null }, width: 260, setWidth: vi.fn(), workspace: '/repo', nothingOpen: false, view: 'files', setView: vi.fn(),
    gitFiles: [], requestCount: 0, requests: new Requests({ sendFeedback: vi.fn(), feedbackStatus: vi.fn(), requestChanges: vi.fn() } as any),
    docPath: undefined, hasDoc: false, serverUrl: '', outline: [], onPickHeading: vi.fn(), details: false, requestsNote: false, onRequestsNoted: vi.fn(),
    onInspect: vi.fn(), report: vi.fn(), onReveal: vi.fn() as any, onClearHistory: vi.fn(), onOpenChange: vi.fn(), onOpenChanged: vi.fn(async () => {}), active: '', refresh: 0,
    open: vi.fn(async () => {}), gitMarks: new Map(), documentMarks: new Map(), ...extra,
  };
  await act(async () => root!.render(<Sidebar {...props} />));
}
const buttons = (within = '.sidebar') => [...document.querySelectorAll(`${within} button`)].filter(b => !b.closest('.sidebar-views'));
describe('empty views', () => {
  it('Files with no folder says what belongs there and offers Open Folder… only', async () => {
    await sidebar({ workspace: '', hasDoc: true });
    expect(document.querySelector('.sidebar-empty p')!.textContent).toBe('Open a folder to see its documents.');
    expect(buttons('.sidebar-empty').map(b => b.textContent)).toEqual(['Open Folder…']);
  });
  it('Files with a folder holding nothing Sidelit can open is one sentence, no button', async () => {
    await sidebar();
    expect(document.querySelector('.tree-empty')!.textContent).toBe('No previewable documents in this folder.');
    expect(buttons()).toHaveLength(0);
  });
  it('Outline says what belongs there with no document', async () => {
    await sidebar({ view: 'outline' });
    expect(document.querySelector('.tree-empty')!.textContent).toBe('Open a document to see its headings.');
    expect(buttons()).toHaveLength(0);
  });
  it('Outline for a document with no headings is one sentence, no button', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<Outline items={[]} onPick={vi.fn()} />));
    expect(host.textContent).toBe('No headings in this document.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });
  it('Changed with nothing changed is one sentence, no button', async () => {
    await sidebar({ view: 'changed' });
    expect(document.querySelector('.tree-empty')!.textContent).toBe('No documents have changed since the last commit.');
    expect(buttons()).toHaveLength(0);
  });
  it('with nothing open the sidebar draws no empty views at all', async () => {
    await sidebar({ workspace: '', nothingOpen: true });
    expect(document.querySelector('.tree-empty, .sidebar-empty')).toBeNull();
    expect(buttons()).toHaveLength(0);
  });
});
