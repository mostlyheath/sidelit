// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SessionDialog from '../src/SessionDialog';
import type { RecoveryStatus } from '../src/api';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function mount(status: Partial<RecoveryStatus>, startup = false, stored = false) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ||= function () { this.setAttribute('open', ''); };
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const full: RecoveryStatus = { enabled: false, available: false, savedAt: 1, count: 0, dirty: 0, ...status };
  await act(async () => root!.render(<SessionDialog status={full} stored={stored} startup={startup} restore={vi.fn()} change={vi.fn()} close={vi.fn()} quit={vi.fn()} />));
  return host;
}
const labels = (host: ParentNode) => [...host.querySelectorAll('button')].map(b => b.textContent);
const primaries = (host: ParentNode) => [...host.querySelectorAll('button.primary')].map(b => b.textContent);

describe('Session & Recovery', () => {
  it('says what recovery does in one sentence and keeps the limits under Details', async () => {
    const host = await mount({});
    const details = host.querySelector('details')!;
    expect(details.querySelector('summary')!.textContent).toBe('Details');
    expect(details.textContent).toContain('100 tabs');
    expect(details.textContent).toContain('not encrypted');
    const outside = [...host.querySelectorAll('p')].filter(p => !details.contains(p)).map(p => p.textContent).join(' ');
    expect(outside).not.toContain('100 tabs');
    expect(outside.match(/\./g)!.length).toBe(2);
  });
  it('says at startup that an unsent request or note edit comes back too', async () => {
    expect((await mount({ enabled: true, available: true, count: 1, dirty: 1, unsent: 'request' }, true)).textContent).toContain('1 open tab, including 1 unsaved draft, and a request you had not sent.');
    await act(async () => root!.unmount());
    expect((await mount({ enabled: true, available: true, count: 1, dirty: 0, unsent: 'note' }, true)).textContent).toContain('and an edit to a saved note you had not saved.');
    await act(async () => root!.unmount());
    expect((await mount({ enabled: true, available: true, count: 2, dirty: 1 }, true)).textContent).toContain('2 open tabs, including 1 unsaved draft. Saved');
  });
  it('offers Delete saved recovery data only when there is some', async () => {
    expect(labels(await mount({ enabled: false, available: false }))).not.toContain('Delete saved recovery data');
    await act(async () => root!.unmount());
    expect(labels(await mount({ enabled: false, available: true }))).toContain('Delete saved recovery data');
  });
  it('offers the delete for a file on disk that cannot be read, where no session is available', async () => {
    expect(labels(await mount({ enabled: false, available: false }, false, true))).toContain('Delete saved recovery data');
  });
  it('has one primary button: Turn on when off, Close when on, Restore at startup', async () => {
    expect(primaries(await mount({ enabled: false }))).toEqual(['Turn on recovery']);
    await act(async () => root!.unmount());
    expect(primaries(await mount({ enabled: true }))).toEqual(['Close']);
    await act(async () => root!.unmount());
    expect(primaries(await mount({ enabled: true, available: true, count: 2, dirty: 1 }, true))).toEqual(['Restore session']);
  });
});
