import { describe, expect, it } from 'vitest';
import { changesBar, plainLabel } from '../src/ChangesBar';

describe('the Changes label is text, not Markdown syntax', () => {
  it('drops list markers, heading marks, quote marks, and task boxes', () => {
    expect(plainLabel('- A bullet')).toBe('A bullet');
    expect(plainLabel('* Another')).toBe('Another');
    expect(plainLabel('12. A numbered item')).toBe('A numbered item');
    expect(plainLabel('- [ ] A task')).toBe('A task');
    expect(plainLabel('- [x] Done task')).toBe('Done task');
    expect(plainLabel('## A heading')).toBe('A heading');
    expect(plainLabel('> A quote')).toBe('A quote');
  });
  it('drops emphasis marks and keeps a link’s text', () => {
    expect(plainLabel('Some **bold** and *italic* and `code` text')).toBe('Some bold and italic and code text');
    expect(plainLabel('A ~~struck~~ __word__ and _this_')).toBe('A struck word and this');
    expect(plainLabel('See [the guide](docs/guide.md) now')).toBe('See the guide now');
  });
  it('leaves an underscore inside a word and an empty label alone', () => {
    expect(plainLabel('snake_case_name')).toBe('snake_case_name');
    expect(plainLabel('')).toBe('');
  });
});

describe('the changed-on-disk note rides in the Changes bar', () => {
  const props = { changes: [], index: 0, source: 'disk' as const, unmapped: false, canUndo: false, onGo() {}, onRevert() {}, onUndo() {}, onCompare() {}, onDone() {} };
  const text = (node: any): string => node == null || typeof node === 'boolean' ? '' : typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
  it('says it in the bar\'s own row when given, and not otherwise', () => {
    expect(text(changesBar({ ...props, notice: 'Updated from disk' }).body)).toContain('Updated from disk');
    expect(text(changesBar(props).body)).not.toContain('Updated from disk');
  });
});
