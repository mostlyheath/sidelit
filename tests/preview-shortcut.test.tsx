// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Preview from '../src/Preview';
import { FRAME_KEYS } from '../src/shortcuts';

vi.mock('../src/api', () => ({ api: { publishPreview: vi.fn().mockResolvedValue('about:blank#x'), releasePreview: vi.fn().mockResolvedValue(undefined), previewAsset: vi.fn() } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; vi.restoreAllMocks(); });

describe('shortcuts passed up from a preview frame', () => {
  it('opens the palette from K and ignores a letter outside the list', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    expect(FRAME_KEYS.k).toBe('palette');
    const token = '00000000-0000-4000-8000-000000000000';
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(token);
    const keys: string[] = [];
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(
      <Preview path="/p/a.mdx" source="# Fine" format="mdx" inspect={false} onText={() => {}} onElement={() => {}} onError={() => {}} onDismiss={() => {}} onShortcut={(key: string) => keys.push(key)} />));
    await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
    const source = host.querySelector('iframe')!.contentWindow;
    const send = (context: unknown) => act(async () => {
      window.dispatchEvent(new MessageEvent('message', { source, origin: 'null', data: { source: 'sidelit-preview', token, type: 'shortcut', context } }));
    });
    await send('z'); await send('palette'); await send('toString'); await send('k');
    expect(keys).toEqual(['k']);
  });
});
