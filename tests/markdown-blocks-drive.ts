// Random real-editor transactions for tests/markdown-blocks*.test.ts. After each one, the Markdown written block by
// block must equal a full write, byte for byte.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { type Node, type NodeType } from '@milkdown/kit/prose/model';
import { TextSelection, type Command } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { joinBackward, joinForward, lift, setBlockType, splitBlock, toggleMark, wrapIn } from '@milkdown/kit/prose/commands';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from '@milkdown/kit/prose/schema-list';
import { redo, undo } from '@milkdown/kit/prose/history';
import { blockWriter } from '../src/markdown-blocks';
import { replaceText } from '../src/Rich';
import { keepGithubSyntax } from '../src/github-draw';
import { frontmatter, replaceBody } from '../src/fidelity';

export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const pick = <T,>(rng: Rng, items: readonly T[]) => items[Math.floor(rng() * items.length)];

// Blocks for generated documents, chosen to put the joins remark treats specially next to each other.
const PIECES: ((rng: Rng) => string)[] = [
  (rng) => `${pick(rng, ['-', '*', '+'])} one\n${pick(rng, ['-', '*', '+'])} two`,
  (rng) => `${pick(rng, ['-', '*', '+'])} one\n\n${pick(rng, ['-', '*', '+'])} spread`,
  (rng) => { const d = pick(rng, ['.', ')']); const n = pick(rng, [1, 3, 9]); return `${n}${d} first\n${n + 1}${d} second`; },
  () => '- [ ] open\n- [x] done',
  () => '- outer\n  - inner\n    - deepest\n- back',
  () => '1. outer\n   * inner\n   * more\n2. next',
  () => '- \n  - \n    - empty items',
  () => '- ---\n- after rule',
  () => '> quoted\n>\n> - list in quote\n> - more',
  () => '> - list first in quote',
  () => '| a | b |\n| - | :-: |\n| 1 | 2 |\n| x | y |',
  () => '<div>\nraw\n</div>',
  () => '<!-- comment -->',
  () => 'Claim[^n] here.',
  (rng) => `> [!${pick(rng, ['NOTE', 'tip', 'Warning'])}]${pick(rng, ['', '  '])}\n> An alert.`,
  () => '> [!CAUTION]\n>\n> - a list in an alert',
  () => 'A reference with no note[^gone], and !\\[^not] one.',
  () => '[^n]: The note,\n    on two lines.',
  () => '```js\nconst x = 1;\n```',
  () => '    indented code',
  () => '~~~\ntilde\n~~~',
  (rng) => `${'#'.repeat(1 + Math.floor(rng() * 6))} Heading`,
  () => 'Setext\n======',
  () => 'Second\n------',
  (rng) => pick(rng, ['---', '***', '___', '* * *']),
  () => 'Plain *emphasis*, __strong__, `code`, [link](https://a.b "t") and ![img](a.png).',
  () => 'Line with a hard break  \nand more.',
  () => 'See [ref][d].\n\n[d]: https://ref.example',
  () => '+ plus',
  () => '1) paren',
  () => '<br />',
  () => 'Text with \\* escapes, 1. and - and # inside.',
];

export function generate(rng: Rng) {
  const blocks = Array.from({ length: 8 + Math.floor(rng() * 14) }, () => pick(rng, PIECES)(rng));
  let text = blocks.join('\n\n') + '\n';
  if (rng() < 0.3) text = '---\ntitle: T\n---\n' + text;
  if (rng() < 0.3) text = text.replaceAll('\n', '\r\n');
  return text;
}

const TYPED = ['a', ' ', 'word ', '^', '[!NOTE]', '*', '_', '#', '# ', '-', '- ', '1. ', '1) ', '>', '`', '|', '[', ']', '\\', '<', '<div>', '---', '***', '+ ', '!', '~', '\t', '  '];
const PASTES = ['Pasted one.\n\nPasted two.\n', '- p\n- q\n', '1. p\n2. q\n', '| p |\n| - |\n| q |\n', '* r\n\n---\n\n* s\n', '```\nz\n```\n\n> w\n', '# H\n\n1) a\n'];

export interface Run { steps: number; cached: number; checked: number }

// Drives one editor through random real transactions, holding the block writer to a full write after each.
export function drive(ctx: Ctx, original: string, rng: Rng, steps: number, run: Run) {
  const view = ctx.get(editorViewCtx) as EditorView;
  const serialize = ctx.get(serializerCtx);
  const writer = blockWriter(() => serialize, (work) => work());
  const { schema } = view.state;
  const nodes = schema.nodes as Record<string, NodeType>;
  const compare = (what: string) => {
    const { doc } = view.state;
    const full = serialize(doc);
    const cached = writer.write(doc);
    run.checked++;
    if (!writer.full) run.cached++;
    // The draft is the body put back into the file's own frontmatter and line endings.
    if (cached !== full || replaceBody(original, cached) !== replaceBody(original, full))
      expect.fail(`After ${what}, block by block:\n${JSON.stringify(cached)}\nin full:\n${JSON.stringify(full)}`);
  };
  const at = () => {
    const { doc } = view.state;
    view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(Math.floor(rng() * (doc.content.size + 1))))));
  };
  const run1 = (command: Command) => command(view.state, view.dispatch, view);
  const topLevel = () => {
    const starts: [number, Node][] = [];
    view.state.doc.forEach((node, offset) => { starts.push([offset, node]); });
    return starts;
  };
  const typing = () => { at(); for (let i = 0, n = 1 + Math.floor(rng() * 4); i < n; i++) view.dispatch(view.state.tr.insertText(pick(rng, TYPED))); };
  const actions: [string, () => void][] = [
    // Typing is most of what happens; each replace from disk costs the test's worker memory (see `suite`).
    ['typing', typing], ['typing', typing], ['typing', typing],
    ['a deletion', () => {
      const size = view.state.doc.content.size; const from = Math.floor(rng() * size);
      const to = Math.min(size, from + 1 + Math.floor(rng() * 12));
      try { view.dispatch(view.state.tr.delete(from, to)); } catch { /* not a valid range here */ }
    }],
    ['a split', () => { at(); run1(splitListItem(nodes.list_item)) || run1(splitBlock); }],
    ['a join', () => { at(); const { $from } = view.state.selection; view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, rng() < 0.5 ? $from.start() : $from.end()))); run1(rng() < 0.5 ? joinBackward : joinForward); }],
    ['a list toggle', () => { at(); run1(wrapInList(rng() < 0.5 ? nodes.bullet_list : nodes.ordered_list)) || run1(liftListItem(nodes.list_item)) || run1(lift); }],
    ['a lift', () => { at(); run1(liftListItem(nodes.list_item)) || run1(lift); }],
    ['a sink', () => { at(); run1(sinkListItem(nodes.list_item)); }],
    ['a quote', () => { at(); run1(wrapIn(nodes.blockquote)); }],
    ['a block type', () => {
      at();
      const type = pick(rng, [['heading', { level: 1 + Math.floor(rng() * 6) }], ['paragraph', null], ['code_block', null]] as const);
      run1(setBlockType(nodes[type[0]], type[1] ?? undefined));
    }],
    ['a mark', () => {
      const size = view.state.doc.content.size; const from = Math.floor(rng() * size); const to = Math.min(size, from + Math.floor(rng() * 10));
      view.dispatch(view.state.tr.setSelection(TextSelection.between(view.state.doc.resolve(from), view.state.doc.resolve(to))));
      const mark = pick(rng, ['strong', 'emphasis', 'inlineCode', 'strike_through', 'link'] as const);
      if (schema.marks[mark]) run1(toggleMark(schema.marks[mark], mark === 'link' ? { href: 'https://x.y' } : undefined));
    }],
    ['a task toggle', () => {
      const items: number[] = [];
      view.state.doc.descendants((node, pos) => { if (node.type === nodes.list_item) items.push(pos); });
      if (!items.length) return;
      const pos = pick(rng, items); const item = view.state.doc.nodeAt(pos)!;
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...item.attrs, checked: item.attrs.checked == null ? false : item.attrs.checked ? null : true }));
    }],
    ['deleting a top-level block', () => {
      const blocks = topLevel(); if (blocks.length < 2) return;
      // Often the block between two others, as when a paragraph between two lists goes.
      const [offset, node] = pick(rng, blocks.slice(1, -1).length ? blocks.slice(1, -1) : blocks);
      view.dispatch(view.state.tr.delete(offset, offset + node.nodeSize));
    }],
    ['adding a trailing block', () => {
      const end = view.state.doc.content.size;
      const block = pick(rng, [
        () => nodes.paragraph.create(null, rng() < 0.5 ? schema.text('Last.') : null),
        () => nodes.code_block.create(null, schema.text('tail')),
        () => nodes.hr.create(),
        () => nodes.bullet_list.create(null, nodes.list_item.create(null, nodes.paragraph.create(null, schema.text('end')))),
      ])();
      view.dispatch(view.state.tr.insert(end, block));
    }],
    ['removing the last block', () => {
      const { doc } = view.state; if (doc.childCount < 2) return;
      view.dispatch(view.state.tr.delete(doc.content.size - doc.lastChild!.nodeSize, doc.content.size));
    }],
    ['undo', () => { run1(undo); }],
    ['redo', () => { run1(redo); }],
    // Through the editor's own paste handling, which reads the text as Markdown.
    ['a paste', () => { at(); view.pasteText(pick(rng, PASTES)); }],
    ['a replace from disk', () => {
      const full = serialize(view.state.doc);
      const lines = full.split('\n');
      const line = Math.floor(rng() * lines.length);
      lines.splice(line, 0, pick(rng, ['Changed on disk.', '', '- disk item', '1. disk', '---', '| d |\n| - |\n| e |']));
      replaceText(lines.join('\n'))(ctx);
    }],
  ];
  compare('loading');
  for (let step = 0; step < steps; step++) {
    // Pastes and redos can grow a document without bound; start again from the file, which keeps no nodes.
    if (view.state.doc.content.size > 6000) { replaceText(frontmatter(original).body.replaceAll('\r\n', '\n'))(ctx); compare('reloading'); }
    const [what, act] = pick(rng, actions);
    try { act(); } catch (e) {
      // A command that throws on a position it cannot handle has dispatched nothing.
      if (!(e instanceof RangeError)) throw e;
    }
    run.steps++;
    compare(what);
  }
}

// Each test drives one editor. Replacing an editor's state recreates Crepe's plugin views, and under happy-dom each
// time keeps about 5 MB that is never freed, so the seeds are split between two files, each with its own worker.
export function suite(title: string, corpus: [string, string][], seeds: number[]) {
  describe(title, () => {
    let crepe: Crepe;
    let root: HTMLDivElement;
    beforeAll(async () => {
      root = document.createElement('div'); document.body.append(root);
      crepe = new Crepe({ root, defaultValue: '', features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
      crepe.editor.use(keepGithubSyntax);
      await crepe.create();
    });
    afterAll(async () => { await crepe.destroy(); root.remove(); });
    const load = (text: string) => crepe.editor.action(replaceText(frontmatter(text).body.replaceAll('\r\n', '\n')));
    const total: Run = { steps: 0, cached: 0, checked: 0 };
    if (corpus.length) it.each(corpus)('matches a full write through random edits of the corpus: %s', (_name, markdown) => {
      load(markdown);
      crepe.editor.action((ctx) => drive(ctx, markdown, random(markdown.length), 60, total));
    });
    it.each(seeds)('matches a full write through random edits of generated documents: seed %i', (seed) => {
      const rng = random(seed * 7919);
      for (let doc = 0; doc < 3; doc++) {
        const markdown = generate(rng);
        load(markdown);
        crepe.editor.action((ctx) => drive(ctx, markdown, rng, 80, total));
      }
    }, 30_000);
    it('wrote most of those block by block, so the test means something', () => {
      expect(total.steps).toBe(corpus.length * 60 + seeds.length * 240);
      expect(total.cached / total.checked).toBeGreaterThan(0.9);
    });
  });
}
