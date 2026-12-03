// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { historyTarget, isEditableField, type HistoryFacts } from '../src/availability';

afterEach(() => document.body.replaceChildren());
const make = (html: string) => { const host = document.createElement('div'); host.innerHTML = html; document.body.append(host); return host.firstElementChild as HTMLElement; };
const facts = (more: Partial<HistoryFacts> = {}): HistoryFacts => ({ doc: true, serverUrl: false, format: 'markdown', mode: 'source', editing: false, notes: false, dialog: false, ...more });

describe('what Undo and Redo act on', () => {
  it('treats a writable text input, textarea, or plain contenteditable as a field', () => {
    for (const html of ['<input>', '<input type="search">', '<textarea></textarea>', '<div contenteditable="true"></div>', '<div contenteditable></div>']) {
      const el = make(html);
      expect(isEditableField(el), html).toBe(true);
      expect(historyTarget(el, facts({ doc: false })).kind, html).toBe('field');
    }
  });
  it('does not call a read only or disabled field, a checkbox, or a button editable', () => {
    for (const html of ['<input readonly>', '<textarea readonly></textarea>', '<input disabled>', '<textarea disabled></textarea>', '<input type="checkbox">', '<input type="radio">', '<button></button>', '<div contenteditable="false"></div>', '<div></div>']) {
      expect(isEditableField(make(html)), html).toBe(false);
    }
    expect(isEditableField(null)).toBe(false);
  });
  it('leaves Monaco and the rich editor to the document history', () => {
    const monaco = make('<div class="monaco-editor"><textarea class="inputarea"></textarea></div>').firstElementChild as HTMLElement;
    const rich = make('<div class="ProseMirror" contenteditable="true"><p>x</p></div>');
    expect(isEditableField(monaco)).toBe(false);
    expect(isEditableField(rich)).toBe(false);
    expect(isEditableField(rich.firstElementChild)).toBe(false);
    expect(historyTarget(rich, facts({ mode: 'rendered', editing: true })).kind).toBe('document');
  });
  it('keeps Undo in a read only or disabled field and never reaches the document, with one open in Source', () => {
    for (const html of ['<textarea readonly></textarea>', '<input readonly>', '<input disabled>', '<textarea disabled></textarea>', '<input type="checkbox">']) {
      const t = historyTarget(make(html), facts());
      expect(t.kind, html).toBe('none');
    }
    expect(historyTarget(make('<textarea readonly></textarea>'), facts())).toEqual({ kind: 'none', reason: 'This field is read only' });
    expect(historyTarget(make('<div contenteditable="false"></div>'), facts()).kind).toBe('document');
  });
  it('leaves the read only disk pane of a conflict comparison alone', () => {
    const pane = make('<div class="monaco-diff-editor"><div class="editor original"><div class="monaco-editor"><textarea class="inputarea"></textarea></div></div><div class="editor modified"><div class="monaco-editor"><textarea class="inputarea"></textarea></div></div></div>');
    const [original, modified] = [...pane.querySelectorAll('textarea')];
    expect(historyTarget(original, facts({ comparison: 'conflict' })).kind).toBe('none');
    expect(historyTarget(modified, facts({ comparison: 'conflict' })).kind).toBe('document');
  });
  it('says nothing is open when there is no document and no field', () => {
    expect(historyTarget(null, facts({ doc: false }))).toEqual({ kind: 'none', reason: 'Open a document first' });
    expect(historyTarget(make('<input type="checkbox">'), facts({ doc: false })).kind).toBe('none');
  });
  it('picks the document as the target in Source, in Edit, in the MDX split, and in a conflict comparison', () => {
    expect(historyTarget(null, facts()).kind).toBe('document');
    expect(historyTarget(null, facts({ mode: 'rendered', editing: true })).kind).toBe('document');
    expect(historyTarget(null, facts({ mode: 'rendered', format: 'mdx' })).kind).toBe('document');
    expect(historyTarget(null, facts({ mode: 'rendered', comparison: 'conflict' })).kind).toBe('document');
  });
  it('acts on nothing in Read mode, in a read only comparison, on an HTML page, or on a server page', () => {
    expect(historyTarget(null, facts({ mode: 'rendered', editing: false })).kind).toBe('none');
    expect(historyTarget(null, facts({ comparison: 'review' })).kind).toBe('none');
    expect(historyTarget(null, facts({ mode: 'rendered', format: 'html' })).kind).toBe('none');
    expect(historyTarget(null, facts({ serverUrl: true, mode: 'rendered' })).kind).toBe('none');
  });
  it('holds the document behind Notes or a dialog, but not a field', () => {
    expect(historyTarget(null, facts({ notes: true }))).toEqual({ kind: 'none', reason: 'Close Notes first' });
    expect(historyTarget(null, facts({ dialog: true })).kind).toBe('none');
    expect(historyTarget(make('<textarea></textarea>'), facts({ notes: true })).kind).toBe('field');
    expect(historyTarget(make('<input type="checkbox">'), facts({ notes: true })).kind).toBe('none');
  });
});
