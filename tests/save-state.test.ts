import { describe, expect, it } from 'vitest';
import type { Document } from '../src/documents';
import { saveState } from '../src/save-state';

const snap = (text: string) => ({ text, hash: text, modified: 0 } as any);
const doc = (over: Partial<Document> = {}): Document => ({ path: '/a.md', format: 'markdown', text: 'a', disk: snap('a'), revision: 0, mode: 'rendered', saving: false, notice: '', ...over });

describe('the Save button says only what Sidelit knows', () => {
  it('reads Saved only for a clean draft with nothing pending', () => {
    expect(saveState(doc(), false)).toMatchObject({ label: 'Saved', kind: 'plain' });
  });
  it('reads Save, primary, for an unsaved draft', () => {
    expect(saveState(doc({ text: 'b' }), false)).toMatchObject({ label: 'Save', kind: 'primary' });
  });
  it('does not read Saved when the file is unavailable, clean or not', () => {
    const pending = { snapshot: null, error: 'gone' };
    for (const text of ['a', 'b']) {
      const state = saveState(doc({ text, pending }), false);
      expect(state.label).toBe('Save');
      expect(state.kind).toBe('standard');
    }
    expect(saveState(doc({ pending }), false).title).toMatch(/cannot say it is saved/);
  });
  it('does not read Saved or lead with Save when the disk version changed', () => {
    expect(saveState(doc({ text: 'b', pending: { snapshot: snap('c'), error: null } }), false)).toMatchObject({ label: 'Save', kind: 'standard' });
  });
  it('describes what Save will do when the disk version differs, and not when it matches', () => {
    expect(saveState(doc({ text: 'b', pending: { snapshot: snap('c'), error: null } }), false).title).toMatch(/stops if it still differs/);
    expect(saveState(doc({ pending: { snapshot: snap('c'), error: null } }), false).title).toMatch(/nothing to save/);
    // A pending version that equals the baseline blocks nothing.
    expect(saveState(doc({ text: 'b', pending: { snapshot: snap('a'), error: null } }), false)).toMatchObject({ kind: 'primary', title: '⌘S' });
  });
  it('offers Save Merged as primary in a conflict comparison', () => {
    expect(saveState(doc({ text: 'b', pending: { snapshot: snap('c'), error: null } }), true)).toMatchObject({ label: 'Save Merged', kind: 'primary' });
  });
  it('says Saving while saving', () => {
    expect(saveState(doc({ saving: true }), false).label).toBe('Saving…');
  });
});
