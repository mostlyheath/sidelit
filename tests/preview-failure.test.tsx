// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Preview from '../src/Preview';
import { api } from '../src/api';

vi.mock('../src/api', () => ({ api: { publishPreview: vi.fn(), releasePreview: vi.fn().mockResolvedValue(undefined), previewAsset: vi.fn() } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const view = (source: string) => <Preview path="/p/a.mdx" source={source} format="mdx" inspect={false} onText={() => {}} onElement={() => {}} onError={() => {}} onDismiss={() => {}} onShortcut={() => {}} />;

describe('MDX preview notices', () => {
  it('blames the document for a compile error and Sidelit for a failed publication', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.mocked(api.publishPreview).mockResolvedValue('about:blank#x');
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(view('# Fine')));
    await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
    vi.mocked(api.publishPreview).mockRejectedValue(new Error('preview server stopped'));
    await act(async () => root!.render(view('# Still fine')));
    await vi.waitFor(() => expect(host.querySelector('.fidelity-note')?.textContent).toContain('could not show the new version'), { timeout: 3000 });
    expect(host.querySelector('.fidelity-note')!.textContent).not.toContain('The document has an error');
    expect(host.querySelector('.fidelity-note')!.textContent).toContain('preview server stopped');
    vi.mocked(api.publishPreview).mockResolvedValue('about:blank#y');
    await act(async () => root!.render(view('<Broken')));
    await vi.waitFor(() => expect(host.querySelector('.fidelity-note')?.textContent).toContain('The document has an error'), { timeout: 3000 });
  });
});
