import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { saveWhy, statusBar, toolbarItems, type StatusFacts, type ToolbarFacts } from '../src/frame';
import { allShown, type Shown } from '../src/shown';
import { NATIVE } from '../src/shortcuts';
import { surfaceBlocks, blockedReason } from '../src/availability';

const none = allShown(false);
const all = allShown(true);
const tb = (over: Partial<ToolbarFacts> = {}): ToolbarFacts => ({ doc: true, serverUrl: false, request: false, format: 'markdown', inspecting: false, notes: 0, notesError: false, notesOpen: false, saveLabel: 'Saved', ...over });
const st = (over: Partial<StatusFacts> = {}): StatusFacts => ({ doc: true, serverUrl: false, notice: '', update: false, notes: 0, crlf: false, ...over });
const on = (name: keyof Shown): Shown => ({ ...none, [name]: true });

describe('the toolbar shows a thing when its state exists', () => {
  it('shows only Request on a clean Markdown page with no notes', () => {
    expect(toolbarItems(tb(), none)).toEqual({ openFile: false, devServer: false, inspect: false, request: true, notes: false, save: false });
  });
  it('shows nothing but the frame when nothing is open', () => {
    expect(toolbarItems(tb({ doc: false, saveLabel: undefined }), none)).toEqual({ openFile: false, devServer: false, inspect: false, request: false, notes: false, save: false });
  });
  it('shows Inspect for HTML, MDX, and a server page, not for Markdown', () => {
    expect(toolbarItems(tb({ format: 'html' }), none).inspect).toBe(true);
    expect(toolbarItems(tb({ format: 'mdx' }), none).inspect).toBe(true);
    expect(toolbarItems(tb({ doc: false, serverUrl: true, format: undefined }), none).inspect).toBe(true);
    expect(toolbarItems(tb(), none).inspect).toBe(false);
  });
  it('keeps Inspect while inspecting, so it can be turned off, and the switch brings it to every page', () => {
    expect(toolbarItems(tb({ inspecting: true }), none).inspect).toBe(true);
    expect(toolbarItems(tb(), on('toolbar-inspect')).inspect).toBe(true);
    expect(toolbarItems(tb({ doc: false, saveLabel: undefined }), on('toolbar-inspect')).inspect).toBe(false);
  });
  it('shows Notes with saved notes, an error, or the panel open, and the switch with none', () => {
    expect(toolbarItems(tb({ notes: 2 }), none).notes).toBe(true);
    expect(toolbarItems(tb({ notesError: true }), none).notes).toBe(true);
    expect(toolbarItems(tb({ notesOpen: true }), none).notes).toBe(true);
    expect(toolbarItems(tb(), on('toolbar-notes')).notes).toBe(true);
  });
  it('shows Open File and Dev Server only with their switches', () => {
    expect(toolbarItems(tb(), on('toolbar-open-file'))).toMatchObject({ openFile: true, devServer: false });
    expect(toolbarItems(tb(), on('toolbar-dev-server'))).toMatchObject({ openFile: false, devServer: true });
    expect(toolbarItems(tb({ doc: false, saveLabel: undefined }), all)).toMatchObject({ openFile: true, devServer: true, notes: true });
  });
  it('shows Save for any label but Saved, and never behind a server page', () => {
    for (const saveLabel of ['Save', 'Saving…', 'Save Merged']) expect(toolbarItems(tb({ saveLabel }), none).save).toBe(true);
    expect(toolbarItems(tb({ saveLabel: 'Saved' }), all).save).toBe(false);
    expect(toolbarItems(tb({ serverUrl: true, saveLabel: 'Save' }), none).save).toBe(false);
  });
});

describe('the status bar is absent on a normal day', () => {
  it('is hidden for a clean LF page and for a server page', () => {
    expect(statusBar(st(), none).visible).toBe(false);
    expect(statusBar(st({ doc: false }), none).visible).toBe(false);
    expect(statusBar(st({ serverUrl: true }), none).visible).toBe(false);
  });
  it('is not brought by unsaved, changed on disk, or a conflict alone, which the Save button, the tab, and the bar already say', () => {
    for (const kind of ['unsaved', 'disk', 'conflict', 'review'] as const) expect(statusBar(st({ kind }), none), kind).toEqual({ visible: false, path: false, state: 'none', encoding: false });
  });
  it('appears for an unavailable file, an update, a note, and the "Updated from disk" notice', () => {
    expect(statusBar(st({ kind: 'unavailable' }), none)).toMatchObject({ visible: true, state: 'mark', path: false });
    expect(statusBar(st({ update: true }), none).visible).toBe(true);
    expect(statusBar(st({ notes: 1 }), none).visible).toBe(true);
    expect(statusBar(st({ notice: 'Updated from disk' }), none)).toMatchObject({ visible: true, state: 'notice' });
    expect(statusBar(st({ doc: false, update: true }), none)).toMatchObject({ visible: true, state: 'none' });
  });
  it('appears for documents waiting on another machine, with or without a document open', () => {
    expect(statusBar(st({ waiting: true }), none).visible).toBe(true);
    expect(statusBar(st({ doc: false, waiting: true }), none)).toEqual({ visible: true, path: false, state: 'none', encoding: false });
    expect(statusBar(st({ doc: false, waiting: false }), none).visible).toBe(false);
  });
  it('shows a CRLF file with its line endings and no path', () => {
    expect(statusBar(st({ crlf: true }), none)).toEqual({ visible: true, path: false, state: 'none', encoding: true });
  });
  it('shows nothing on the welcome page even with its switch on, unless an update waits', () => {
    expect(statusBar(st({ doc: false }), on('status-bar')).visible).toBe(false);
    expect(statusBar(st({ doc: false, update: true }), on('status-bar')).visible).toBe(true);
  });
  it('treats a finished save as no notice', () => {
    expect(statusBar(st({ notice: 'Saved' }), none).visible).toBe(false);
  });
  it('shows the server address with its switch even with no document open', () => {
    expect(statusBar(st({ doc: false, serverUrl: true }), on('status-bar'))).toEqual({ visible: true, path: true, state: 'server', encoding: false });
    expect(statusBar(st({ doc: false, serverUrl: true }), none).visible).toBe(false);
  });
  it('does not repeat the changes bar for a page changed since review', () => {
    expect(statusBar(st({ kind: 'review' }), none).visible).toBe(false);
  });
  it('brings back path, save state, and line endings with its switch', () => {
    expect(statusBar(st(), on('status-bar'))).toEqual({ visible: true, path: true, state: 'saved', encoding: true });
    for (const kind of ['unsaved', 'disk', 'conflict'] as const) expect(statusBar(st({ kind }), on('status-bar'))).toMatchObject({ visible: true, state: 'mark' });
    expect(statusBar(st({ serverUrl: true }), on('status-bar'))).toEqual({ visible: true, path: true, state: 'server', encoding: false });
  });
  it('is not turned on by the other switches', () => {
    expect(statusBar(st(), { ...all, 'status-bar': false }).visible).toBe(false);
  });
});

describe('what left the toolbar is still reachable', () => {
  it('keeps an entry in the action table for every control the toolbar dropped (tests/menu-table.test.ts holds the table to the native menu)', () => {
    const ids = new Set(NATIVE.map((command) => command.id));
    for (const id of ['open', 'server', 'inspect', 'notes', 'search', 'compare', 'links', 'save', 'request', 'quick', 'folder']) expect(ids.has(id), id).toBe(true);
  });
  it('holds the Save button behind a request or Notes with the key\'s reason, and shows a save under way', () => {
    const behind = { dialog: false, panel: true, busy: false };
    expect(surfaceBlocks('save', behind)).toBe(true);
    expect(saveWhy(false, 'x', behind)).toBe('Close the request or Notes first');
    expect(saveWhy(false, 'x', { ...behind, panel: false })).toBeUndefined();
    expect(saveWhy(true, 'Saving. Wait for it to finish.', behind)).toBe('Saving. Wait for it to finish.');
  });
});

describe('layout rules in the source (the measured movement is in VERIFICATION.md)', () => {
  const app = readFileSync('src/Toolbar.tsx', 'utf8');
  const css = readFileSync('src/style.css', 'utf8');
  const at = (needle: string) => { const i = app.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i; };
  it('orders the toolbar JSX with steady items before the ones that come and go, and the right group after its spacer', () => {
    const request = at('{bar.request &&'), inspect = at('{bar.inspect &&'), notes = at('{bar.notes &&'), space = at('className="toolbar-space"');
    const save = at('{bar.save &&'), palette = at('className="palette-field"'), mode = at('className="mode-switch"');
    expect(request).toBeLessThan(notes);
    expect(notes).toBeLessThan(inspect);
    expect(inspect).toBeLessThan(space);
    expect(space).toBeLessThan(save);
    expect(save).toBeLessThan(palette);
    expect(palette).toBeLessThan(mode);
    expect(at('className={\'icon-button sidebar-toggle')).toBeLessThan(request);
  });
  it('has no absolute positioning rule on the footer in the stylesheet', () => {
    expect(css).not.toMatch(/\.statusbar \{[^}]*position: absolute/);
  });
  it('declares the Request mark slot margins and button padding that cancel its width', () => {
    expect(css).toMatch(/\.mark-slot \{[^}]*margin: 0 -11px 0 -4px;/);
    expect(css).toMatch(/\.feedback-button \{ padding-right: 12px; \}/);
  });
  it('sets the sidebar tabs to their own width in the stylesheet, and only the late one to shrink (widths are not measured here)', () => {
    expect(css).toMatch(/\.sidebar-views \{ display: flex; flex-wrap: nowrap;/);
    expect(css).toMatch(/\.sidebar-views button \{\s*flex: 0 0 auto;/);
    expect(css).toMatch(/\.sidebar-views \.views-late \{ flex-shrink: 1;/);
  });
});
