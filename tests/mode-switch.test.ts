import { describe, expect, it } from 'vitest';
import { Documents } from '../src/documents';
import { EditEntry, closesComparison, shownChoice } from '../src/mode-switch';

const snap = (text: string) => ({ text, hash: text } as any);
const fenced = '```js {meta}\nx\n```\n';

describe('starting rich editing', () => {
  it('does not carry a refused Edit into another tab', () => {
    const documents = new Documents({ read: async () => snap(''), save: async () => ({ kind: 'saved', snapshot: snap('') }) as any });
    documents.open({ path: '/a.md', parent: '/', snapshot: snap(fenced) } as any, 'source');
    documents.open({ path: '/b.md', parent: '/', snapshot: snap('plain\n') } as any, 'rendered');
    const entry = new EditEntry();
    // Click Edit on A: the app arms, asks for the rendered view, and the fidelity gate refuses.
    entry.arm('/a.md');
    documents.setMode('/a.md', 'rendered');
    expect(documents.get('/a.md')!.mode).toBe('source');
    if (documents.get('/a.md')!.mode !== 'rendered') entry.disarm();
    // Switching to B in Read must not start editing, with or without the disarm.
    expect(entry.consume('/b.md', documents.get('/b.md')!.mode)).toBe(false);
  });
  it('even when the refusal is not noticed, only the clicked document can start editing', () => {
    const entry = new EditEntry();
    entry.arm('/a.md');
    expect(entry.consume('/b.md', 'rendered')).toBe(false);
    entry.arm('/a.md');
    expect(entry.consume('/a.md', 'source')).toBe(false);
    entry.arm('/a.md');
    expect(entry.consume('/a.md', 'rendered')).toBe(true);
    expect(entry.consume('/a.md', 'rendered')).toBe(false);
  });
  it('leaves a disk-conflict comparison open when Edit is chosen, and closes it otherwise', () => {
    expect(closesComparison('edit', 'conflict')).toBe(false);
    expect(closesComparison('edit', 'review')).toBe(true);
    expect(closesComparison('read', 'conflict')).toBe(true);
    expect(closesComparison('source', 'conflict')).toBe(true);
  });
});

describe('what the switch shows as selected', () => {
  it('shows Source during a comparison, which is a diff of source text', () => {
    expect(shownChoice('rendered', false, 'review')).toBe('source');
    expect(shownChoice('rendered', false, 'conflict')).toBe('source');
    expect(shownChoice('source', false, 'review')).toBe('source');
  });
  it('keeps Edit selected while a conflict comparison is being edited, and follows the mode otherwise', () => {
    expect(shownChoice('rendered', true, 'conflict')).toBe('edit');
    expect(shownChoice('rendered', true, 'review')).toBe('source');
    expect(shownChoice('rendered', false)).toBe('read');
    expect(shownChoice('rendered', true)).toBe('edit');
    expect(shownChoice('source', false)).toBe('source');
  });
});
