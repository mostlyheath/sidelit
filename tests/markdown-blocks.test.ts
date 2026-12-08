// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import type { Node } from '@milkdown/kit/prose/model';
import { blockWriter, checkBeforeWrite, checkDraft } from '../src/markdown-blocks';
import { BLOCK_CASES, EXACT_CASES } from './crepe-corpus';
import { suite } from './markdown-blocks-drive';

suite('Markdown written block by block', [...BLOCK_CASES, ...EXACT_CASES], [1, 2, 3, 4]);

describe('falling back and checking', () => {
  let crepe: Crepe;
  let root: HTMLDivElement;
  beforeAll(async () => {
    root = document.createElement('div'); document.body.append(root);
    crepe = new Crepe({ root, defaultValue: '', features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    await crepe.create();
  });
  afterAll(async () => { await crepe.destroy(); root.remove(); });
  const docOf = (markdown: string) => crepe.editor.action((ctx) => ctx.get(parserCtx)(markdown));
  const serialize = (doc: Node) => crepe.editor.action((ctx) => ctx.get(serializerCtx)(doc));

  it('writes two lists in a row, or a list in a quote or a note after a list, together', () => {
    const writer = blockWriter(serialize, (work) => work());
    for (const markdown of ['- a\n\n* b\n', '1. a\n\n1) b\n', 'T\n\n- a\n\n* b\n\n- c\n\nT\n', '- a\n\n> - b\n', 'x[^1]\n\n- a\n\n[^1]: - b\n']) {
      const doc = docOf(markdown);
      expect(writer.write(doc)).toBe(serialize(doc));
      expect(writer.full).toBe(false);
      // The second list alone would take the first bullet or delimiter.
      const second = doc.copy(doc.content.cut(doc.child(0).nodeSize));
      expect(writer.write(second)).toBe(serialize(second));
    }
    const lists = docOf('- a\n\n* b\n');
    expect(writer.write(lists)).toBe('* a\n\n- b\n');
  });

  it('leaves out an empty paragraph at the end, as a full write does, and writes one elsewhere', () => {
    const writer = blockWriter(serialize, (work) => work());
    for (const doc of [docOf('| a |\n| - |\n| b |\n'), docOf('A\n\n<br />\n\nB\n')]) {
      const ended = doc.copy(doc.content.addToEnd(doc.type.schema.nodes.paragraph.create()));
      expect(writer.write(ended)).toBe(serialize(ended));
      expect(writer.full).toBe(false);
    }
  });

  it('writes a large document in full until its blocks are written while idle', () => {
    const waiting: (() => void)[] = [];
    const writer = blockWriter(serialize, (work) => waiting.push(work));
    const doc = docOf(Array.from({ length: 40 }, (_, i) => `Paragraph ${i}.`).join('\n\n') + '\n');
    expect(writer.write(doc)).toBe(serialize(doc));
    expect(writer.full).toBe(true);
    expect(waiting.length).toBe(1);
    while (waiting.length) waiting.shift()!();
    expect(writer.write(doc)).toBe(serialize(doc));
    expect(writer.full).toBe(false);
  });

  it('finds a difference once, then writes in full and keeps nothing', () => {
    let wrong = false;
    // A serializer that writes documents of several blocks differently stands for a join this module does not know.
    const writer = blockWriter((doc) => serialize(doc) + (wrong && doc.childCount > 2 ? 'x' : ''), (work) => work());
    const doc = docOf('A\n\nB\n\nC\n');
    writer.write(doc);
    expect(writer.full).toBe(false);
    expect(writer.verify()).toBeUndefined();
    writer.write(doc);
    wrong = true;
    expect(writer.verify()).toBe('A\n\nB\n\nC\nx');
    expect(writer.verify()).toBeUndefined();
    expect(writer.write(doc)).toBe('A\n\nB\n\nC\nx');
    expect(writer.full).toBe(true);
  });

  it('runs the check registered for a path, and only while it is registered', () => {
    let runs = 0;
    const stop = checkBeforeWrite('/a.md', () => runs++);
    checkDraft('/a.md'); checkDraft('/b.md');
    const other = checkBeforeWrite('/a.md', () => runs += 10);
    stop();
    checkDraft('/a.md');
    other();
    checkDraft('/a.md');
    expect(runs).toBe(11);
  });
});
