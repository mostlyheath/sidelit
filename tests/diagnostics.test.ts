import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/api', () => ({ api: { logError: vi.fn(async () => {}) } }));

import { api } from '../src/api';
import { diagnosticsText, appFacts } from '../src/diagnostics';
import { described, frames, logError, report, scrub, watchWindow } from '../src/error-log';
import type { Document } from '../src/documents';

const doc = (path: string, text: string, disk = text, format: Document['format'] = 'markdown'): Document =>
  ({ path, format, text, disk: { text: disk, hash: 'h' }, revision: 0, mode: 'rendered', saving: false, notice: '' });

describe('what an error entry keeps', () => {
  it('keeps the frames of a V8 or WebKit stack, and never the message lines', () => {
    const v8 = 'TypeError: bad Quokka\n  in two lines\n    at render (http://127.0.0.1:1420/src/App.tsx:12:3)\n    at Object.run (tauri://localhost/assets/index.js:1:20)';
    expect(frames(v8, 'TypeError', 'bad Quokka\n  in two lines')).toEqual(['at render (http://127.0.0.1:1420/src/App.tsx:12:3)', 'at Object.run (tauri://localhost/assets/index.js:1:20)']);
    const webkit = 'render@tauri://localhost/assets/index.js:12:3\n@tauri://localhost/assets/index.js:1:20\nQuokka draft text';
    expect(frames(webkit, 'Error', 'x')).toEqual(['render@tauri://localhost/assets/index.js:12:3', '@tauri://localhost/assets/index.js:1:20']);
    expect(frames(undefined, 'Error', 'x')).toEqual([]);
  });

  it('drops a word of the message that an open document, its draft, or its path holds', () => {
    const docs = [doc('/Users/someone/plans/Roadmap.md', '# Quokka plans\n', '# Old words\n')];
    expect(scrub('Cannot parse Quokka near Old words in Roadmap', ['# Quokka plans\n', '# Old words\n', '/Users/someone/plans/Roadmap.md'])).toBe('Cannot parse … near Old … in …');
    const entry = report(new SyntaxError('Unexpected Quokka at plans'), 'document view', docs);
    expect(entry).toMatchObject({ part: 'document view', name: 'SyntaxError', message: 'Unexpected … at …' });
    expect(entry.message.length).toBeLessThanOrEqual(300);
    expect(report(new Error('x'.repeat(5000)), 'app', []).message).toHaveLength(300);
  });

  it('drops a short file name whole, at any length, and leaves short words that are not one (SID-123)', () => {
    const sources = ['/Users/someone/tax.md', 'remote://arthur/home/x/q4.mdx', '/Users/someone/a.md.bak'];
    expect(scrub('failure tax.md', sources)).toBe('failure …');
    expect(scrub('cannot read q4.mdx, tax.md: or a.md.bak', sources)).toBe('cannot read …, …: or …');
    expect(scrub('tax and q4 stay as words; xtax.md and tax.mdx are other names', sources)).toBe('tax and q4 stay as words; xtax.md and tax.mdx are other names');
    expect(scrub('failed on .ab.md; then tax.md tax.md', ['/x/.ab.md', ...sources])).toBe('failed on …; then … …');
    // A name is learned from a path only, never from document text such as 3/4.5.
    expect(scrub('version 4.5 failed', ['3/4.5', 'see /docs/4.5 later'])).toBe('version 4.5 failed');
    expect(report(new Error('failure tax.md'), 'reading', [doc('/Users/someone/tax.md', 'hi\n')]).message).toBe('failure …');
  });

  it('names what was thrown when it is not an Error, and keeps no object contents', () => {
    expect(described('plain words')).toEqual({ name: 'string', message: 'plain words' });
    expect(described({ secret: 'Quokka' })).toEqual({ name: 'object', message: '' });
    expect(described(undefined)).toEqual({ name: 'Unknown', message: '' });
  });

  it('does not log the layout observer notice, which is not a failure', () => {
    const send = vi.mocked(api.logError);
    send.mockClear();
    // An old clock, so this entry does not count toward the next test's ten.
    vi.useFakeTimers({ now: 0 });
    const handlers: Record<string, (event: any) => void> = {};
    watchWindow({ addEventListener: (type: string, handler: any) => { handlers[type] = handler; }, removeEventListener: () => {} });
    handlers.error({ error: null, message: 'ResizeObserver loop completed with undelivered notifications.' });
    expect(send).not.toHaveBeenCalled();
    handlers.error({ error: new TypeError('broken'), message: 'broken' });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ part: 'window', name: 'TypeError' }));
    vi.useRealTimers();
  });

  it('sends at most ten entries in ten seconds, and the same entry once', () => {
    const send = vi.mocked(api.logError);
    send.mockClear();
    logError(new Error('same'), 'app');
    logError(new Error('same'), 'app');
    expect(send).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 50; i++) logError(new Error(`loop ${i}`), 'app');
    expect(send).toHaveBeenCalledTimes(10);
  });
});

describe('Copy Diagnostics', () => {
  it('reads counts and settings, not names or text', () => {
    const store = new Map([['themePreference', 'system'], ['fontSize', '18'], ['shown', '{"status-bar":true}']]);
    const root = { dataset: { theme: 'stillwater-deep' } } as unknown as HTMLElement;
    const facts = appFacts([doc('/a/one.md', 'draft', 'disk'), doc('/a/two.html', 'same', 'same', 'html'), doc('/a/three.md', 'x')],
      { getItem: (k) => store.get(k) ?? null }, root);
    expect(facts).toMatchObject({ theme: 'system', resolved: 'stillwater-deep', size: 18, open: 3, unsaved: 1, formats: { markdown: 2, html: 1 } });
    expect(facts.shown['status-bar']).toBe(true);
    expect(JSON.stringify(facts)).not.toMatch(/one|two|three|draft|disk/);
  });

  it('explains why appearance changes are temporary without copying unknown values', () => {
    const facts = appFacts([], { getItem: key => key === 'appearance' ? '{"v":3,"dark":"private"}' : null }, { dataset: {} } as HTMLElement);
    const text = diagnosticsText(null, facts);
    expect(text).toContain('appearance (format 3, changes last until you quit)');
    expect(text).not.toContain('private');
  });

  it('reports a custom font and a newer choice without copying any family names', () => {
    const saved = new Map([['uiFont', '{"v":1,"choice":{"family":"Private Name"}}'], ['codeFont', '{"v":2}']]);
    const facts = appFacts([], { getItem: key => saved.get(key) ?? null }, { dataset: {} } as HTMLElement);
    const text = diagnosticsText(null, facts);
    expect(text).toContain('interface font: custom');
    expect(text).toContain('codeFont (format 2)');
    expect(text).not.toContain('Private Name');
  });

  it('writes this text for a sample session', () => {
    const text = diagnosticsText({
      version: '0.10.3', buildId: 'b7874f8', desktopTest: false, os: 'macos', osVersion: '15.1', arch: 'aarch64',
      pi: { installed: true, current: false }, skill: { installed: false, current: false }, rex: true,
      log: {
        path: '~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log',
        entries: ['2026-12-07T10:30:00Z frontend (the document view) TypeError: Cannot read properties of undefined (reading \'…\')\n    at render (tauri://localhost/assets/index.js:12:3)'],
      },
    }, {
      theme: 'system', resolved: 'stillwater-deep', font: 'plex', size: 16, fullWidth: false,
      shown: { 'status-bar': true, 'request-details': false, 'toolbar-open-file': false, 'toolbar-dev-server': false, 'toolbar-inspect': false, 'toolbar-notes': false },
      open: 3, unsaved: 1, formats: { markdown: 2, html: 1 }, recovery: false,
    });
    expect(text).toBe(`Sidelit diagnostics
Version: 0.10.3 (build b7874f8)
System: macos 15.1, aarch64
Theme: system (showing stillwater-deep); interface font: plex; text size: 16px; full width: off
Show: status-bar on, request-details off, toolbar-open-file off, toolbar-dev-server off, toolbar-inspect off, toolbar-notes off
Documents: 3 open, 1 unsaved (html 1, markdown 2)
Recovery: off
Pi extension: installed, not current; agent skill: not installed; Rex: found
Log: ~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log
Last log entries:
  2026-12-07T10:30:00Z frontend (the document view) TypeError: Cannot read properties of undefined (reading '…')
      at render (tauri://localhost/assets/index.js:12:3)
`);
  });

  it('still says what it knows when Rust cannot answer', () => {
    const text = diagnosticsText(null, { theme: 'dark', resolved: '', font: 'system', size: 14, fullWidth: true,
      shown: { 'status-bar': false, 'request-details': false, 'toolbar-open-file': false, 'toolbar-dev-server': false, 'toolbar-inspect': false, 'toolbar-notes': false },
      open: 0, unsaved: 0, formats: {} }, 'Sidelit could not read its build and log');
    expect(text).toContain('Version: unknown (Sidelit could not read its build and log)');
    expect(text).toContain('Documents: 0 open, 0 unsaved\n');
  });
});
