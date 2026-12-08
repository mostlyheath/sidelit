// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import type { Node } from '@milkdown/kit/prose/model';
import { undoDepth } from '@milkdown/kit/prose/history';
import { replaceAll } from '@milkdown/kit/utils';
import { replaceText } from '../src/Rich';
import { keepGithubSyntax } from '../src/github-draw';
import { parseMarkdown, sourceReason } from '../src/fidelity';
import { escapedSyntax } from '../src/github-syntax';
import { blocksFit, computeChanges } from '../src/changes';
import { BLOCK_CASES, EXACT_CASES, HTML_CASES } from './crepe-corpus';

// Whether documents may enter the rich editor rests on what Crepe writes back, so test the real editor.
// `edit` types `Edited ` at the start, or `typed` straight after the first text `after` in the page.
async function roundTrip(markdown: string, edit: boolean | { after: string; typed: string } = false) {
  const root = document.createElement('div'); document.body.append(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
  crepe.editor.use(keepGithubSyntax);
  await crepe.create();
  try {
    return crepe.editor.action(ctx => {
      const view = ctx.get(editorViewCtx);
      if (edit === true) view.dispatch(view.state.tr.insertText('Edited ', 1));
      else if (edit) {
        let at = -1;
        view.state.doc.descendants((node, pos) => {
          const found = node.isText ? node.text!.indexOf(edit.after) : -1;
          if (at < 0 && found >= 0) at = pos + found + edit.after.length;
        });
        expect(at).toBeGreaterThan(0);
        view.dispatch(view.state.tr.insertText(edit.typed, at));
      }
      return ctx.get(serializerCtx)(view.state.doc);
    });
  } finally { await crepe.destroy(); root.remove(); }
}

describe('Crepe round trip', () => {
  // The change marks assume one rich editor block for each block computeChanges counts.
  it.each(BLOCK_CASES)('matches computed blocks to editor blocks: %s', async (_name, markdown) => {
    const root = document.createElement('div'); document.body.append(root);
    const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    await crepe.create();
    try {
      const fits = crepe.editor.action(ctx => blocksFit(computeChanges(markdown, markdown, 'markdown').richCount, ctx.get(editorViewCtx).state.doc));
      expect(fits).toBe(true);
    } finally { await crepe.destroy(); root.remove(); }
  });
  const opening = 'Opening paragraph.\n\n';
  it.each(EXACT_CASES)('keeps %s exactly, including after a real edit elsewhere', async (_name, markdown) => {
    expect(sourceReason(markdown)).toBeUndefined();
    expect(await roundTrip(markdown)).toBe(markdown);
    expect(await roundTrip(opening + markdown, true)).toBe('Edited ' + opening + markdown);
  });
  it('marks only the edited passage after a rich edit rewrites the rest', async () => {
    const before = 'Opening.\n\n* star\n* bullets\n\nSome _word_ and __bold__.\n\nTitle\n=====\n\n***\n\n~~~js\ncode\n~~~\n\n|a|b|\n|-|-|\n|1|2|\n\nSee [x][d].\n\n[d]: https://a.b\n';
    const after = await roundTrip(before, true);
    expect(after).not.toBe('Edited ' + before);
    const { changes } = computeChanges(before, after, 'markdown');
    expect(changes.map(change => [change.kind, change.newText])).toEqual([['changed', 'Edited Opening.']]);
  });
  // GitHub draws an alert only from a bare `[!NOTE]` alone on the quote's first line, and Crepe's writer escapes every
  // `[` in text. src/github-syntax.ts writes the marker and an unmatched `[^x]` bare; the corpus cases above, samples/Notes.md among them, hold that.
  describe('GitHub alerts and footnotes', () => {
    const doc = '# T\n\n> [!NOTE]  \n> Inside the alert.\n\nText[^a] and[^b].\n\n[^a]: Inside the note.\n\n[^b]: Second,\n    on two lines.\n\n    And more.\n';
    it('keeps the marker, its hard break, the labels, and the indentation through an edit inside each', async () => {
      for (const [after, typed] of [['Inside the alert', ', edited'], ['Inside the note', ', edited'], ['on two lines', ', edited'], ['And more', ', edited'], ['Text', ' typed']]) {
        const expected = doc.replace(after, after + typed);
        expect(await roundTrip(doc, { after, typed })).toBe(expected);
      }
    });
    it('changes the kind when the marker is edited, and stops being an alert when the marker is broken', async () => {
      const alert = '> [!NOTE]\n> Body.\n';
      expect(await roundTrip(alert, { after: '[!NOTE', typed: 'S' })).toBe('> [!NOTES]\n> Body.\n');
      expect(await roundTrip('> [!NOT]\n> Body.\n', { after: '[!NOT', typed: 'E' })).toBe(alert);
      expect(await roundTrip(alert, { after: '[!NOTE]', typed: ' and' })).toBe('> [!NOTE] and\n> Body.\n');
      expect(await roundTrip(alert, { after: '[', typed: ' ' })).toBe('> \\[ !NOTE]\n> Body.\n');
    });
    it('keeps a quote that only looks like an alert as written, and escapes brackets remark could read otherwise', async () => {
      for (const markdown of ['> [!NOTE] on the same line\n', '> Text first\n> [!NOTE]\n', '> [!UNKNOWN]\n> Not a kind.\n', 'A [!word] in a paragraph.\n']) {
        expect(sourceReason(markdown)).toBeUndefined();
        expect(await roundTrip(markdown)).toBe(markdown);
      }
      for (const [before, after] of [
        ['- [!NOTE]\n', '* [!NOTE]\n'],
        ['Bang![^x] and [^a_b] and [!a](b) and [!b]: c.\n', 'Bang!\\[^x] and \\[^a_b] and [!a](b) and \\[!b]: c.\n'],
        ['> \\[!NOTE] same line\n', '> [!NOTE] same line\n'],
      ]) {
        expect(sourceReason(before)).toBeUndefined();
        expect(await roundTrip(before)).toBe(after);
        expect(computeChanges(before, after, 'markdown').changes).toEqual([]);
      }
    });
    it('rewrites a note\'s indentation, a list after the marker, and a note that starts on the next line, all reading the same', async () => {
      for (const [before, after] of [
        ['A[^1].\n\n[^1]: Two spaces\n  continue it.\n', 'A[^1].\n\n[^1]: Two spaces\n    continue it.\n'],
        ['A[^1].\n\n[^1]:\n    On the next line.\n', 'A[^1].\n\n[^1]: On the next line.\n'],
        ['> [!CAUTION]\n> * a list\n', '> [!CAUTION]\n>\n> * a list\n'],
        ['> [!NOTE]\\\n> Backslash break.\n', '> [!NOTE]  \n> Backslash break.\n'],
      ]) {
        expect(sourceReason(before)).toBeUndefined();
        expect(await roundTrip(before)).toBe(after);
        expect(computeChanges(before, after, 'markdown').changes).toEqual([]);
      }
    });
    it('holds back a source that escaped a marker or a reference to a note, since writing it bare would change it', async () => {
      for (const markdown of ['> \\[!NOTE]\n> Escaped.\n', '> &#91;!NOTE]\n> Entity.\n', '> &#91;!NOTE&#93;\n> Entities only.\n'])
        expect(sourceReason(markdown)).toBe('An escaped alert marker is preserved in Source mode.');
      expect(sourceReason('A[^1] and \\[^1].\n\n[^1]: Note\n')).toBe('An escaped footnote reference is preserved in Source mode.');
      expect(sourceReason('A[^1] and [\\^1].\n\n[^1]: Note\n')).toBe('An escaped footnote reference is preserved in Source mode.');
      // Labels match as GFM matches them, and a source with many escapes is read once.
      expect(sourceReason('A \\[^ς].\n\n[^σ]: Note\n')).toBe('An escaped footnote reference is preserved in Source mode.');
      expect(sourceReason('A[^1] and [^1].\n\n[^1]: Note\n')).toBeUndefined();
      const many = 'A[^n] ' + '\\[^n] '.repeat(3000) + '\n\n[^n]: N\n';
      const tree = parseMarkdown(many), started = performance.now();
      expect(escapedSyntax(tree as Parameters<typeof escapedSyntax>[0], many)).toBe('An escaped footnote reference is preserved in Source mode.');
      expect(performance.now() - started).toBeLessThan(200);
      // With no note of that label it is text either way, so it is written bare, as a reference with no note is.
      expect(sourceReason('A \\[^x] only.\n')).toBeUndefined();
      expect(await roundTrip('A \\[^x] only.\n')).toBe('A [^x] only.\n');
      // Inline code and link text are not text the writer changes.
      expect(sourceReason('`\\[^1]` and [x \\[^1\\] y](https://a.b)[^1]\n\n[^1]: Note\n')).toBeUndefined();
      // Parsing the 3,000 escapes takes about a second here and several on a busy CI machine; only the read after it is timed.
    }, 30_000);
  });
  // Raw HTML drawn while reading (src/html-draw.ts) is each tag's own node; an edit between the tags or in the blocks a
  // `<details>` holds keeps every tag as written. The corpus above holds an edit elsewhere for each form; a form whose
  // text is all inside one HTML block has no text the rich editor can edit.
  it('keeps every tag through text typed inside each form of raw HTML that is drawn', async () => {
    const typedIn: Record<string, [string, string]> = {
      'inline HTML tags': ['Ctrl', '+Shift'],
      'inline HTML around Markdown': ['bold ', 'very '],
      'line breaks in HTML': ['three', ' and'],
      // A wider cell pads its column again, as any table edit does.
      'line break in a table cell': ['<kbd>K', ''],
      'details around Markdown': ['Body', ' and'],
      'details open, with its summary in a block of its own': ['Shown', ' here'],
      'nested details': ['Deep', 'er'],
      'details in a list': ['One', ' more'],
      'centered Markdown': ['Title', ' here'],
    };
    for (const [name, markdown] of HTML_CASES) {
      const edit = typedIn[name];
      if (!edit) continue;
      const [after, typed] = edit;
      if (!typed) continue;
      expect(await roundTrip(markdown, { after, typed }), name).toBe(markdown.replace(after, after + typed));
    }
    expect(await roundTrip(HTML_CASES.find(([name]) => name === 'line break in a table cell')![1], { after: 'y', typed: 'z' }))
      .toBe('| a       | b            |\n| ------- | ------------ |\n| x<br>yz | <kbd>K</kbd> |\n');
    expect(Object.keys(typedIn).every((name) => HTML_CASES.some(([known]) => known === name))).toBe(true);
  });
  it('keeps link targets when it inlines reference links', async () => {
    expect(await roundTrip('See [docs][d].\n\n[d]: https://a.b\n')).toBe('See [docs](https://a.b).\n');
  });
  it('still drops fence metadata, which is why the gate holds those documents in Source', async () => {
    const markdown = '```js title="a"\nx\n```\n';
    expect(await roundTrip(markdown)).not.toContain('title');
    expect(sourceReason(markdown)).toContain('metadata');
  });
});

// Rich.tsx replaces the document with text from disk without milkdown's replaceAll; the result must be the same.
describe('replacing the text from disk', () => {
  const before = '# Title\n\nFirst paragraph.\n\n* one\n* two\n\nSecond paragraph.\n\n```js\nx\n```\n\nSecond paragraph.\n';
  const after = 'Inserted paragraph.\n\n# Title\n\nFirst paragraph, changed.\n\n* one\n* two\n\nSecond paragraph.\n\n```js\nx\n```\n\nSecond paragraph.\n\nAdded.\n';
  async function editor(replace: (markdown: string) => (ctx: Ctx) => void) {
    const root = document.createElement('div'); document.body.append(root);
    const crepe = new Crepe({ root, defaultValue: before, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    await crepe.create();
    try {
      return crepe.editor.action(ctx => {
        const view = ctx.get(editorViewCtx);
        // An edit Undo could reach, in the paragraph the disk changes.
        view.dispatch(view.state.tr.insertText('Typed ', view.state.doc.child(0).nodeSize + 1));
        expect(undoDepth(view.state)).toBe(1);
        const old = view.state.doc;
        replace(after)(ctx);
        const { doc } = view.state;
        return { doc, old, markdown: ctx.get(serializerCtx)(doc), undo: undoDepth(view.state), drawn: view.dom.textContent };
      });
    } finally { await crepe.destroy(); root.remove(); }
  }
  it('gives the document, text, and empty history milkdown does, keeping the nodes of unchanged blocks', async () => {
    const ours = await editor(replaceText), milkdown = await editor((markdown) => replaceAll(markdown, true));
    // Each editor has its own schema, so the documents compare as JSON.
    expect(ours.doc.toJSON()).toEqual(milkdown.doc.toJSON());
    expect(ours.markdown).toBe(milkdown.markdown);
    expect(ours.markdown).toBe(after);
    expect(ours.drawn).toBe(milkdown.drawn);
    expect(ours.undo).toBe(0);
    expect(milkdown.undo).toBe(0);
    const old: Node[] = [], kept: boolean[] = [];
    ours.old.forEach((node) => { old.push(node); });
    ours.doc.forEach((node) => { kept.push(old.includes(node)); });
    // Inserted, heading, changed paragraph, list, paragraph, code, the same paragraph again, added. The heading's id is
    // set by Crepe after parsing, so a parsed heading never equals the one in the editor.
    expect(kept).toEqual([false, false, false, true, true, true, true, false]);
  });

  async function reload(from: string, to: string) {
    const root = document.createElement('div'); document.body.append(root);
    const crepe = new Crepe({ root, defaultValue: from, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    await crepe.create();
    try {
      return crepe.editor.action(ctx => {
        const view = ctx.get(editorViewCtx);
        const old: Node[] = [];
        view.state.doc.forEach((node) => { old.push(node); });
        const proto = Object.getPrototypeOf(view.state.doc) as { eq: (other: Node) => boolean };
        const eq = proto.eq;
        let compared = 0;
        proto.eq = function (this: Node, other: Node) { compared++; return eq.call(this, other); };
        try { replaceText(to)(ctx); } finally { proto.eq = eq; }
        const blocks: Node[] = [];
        view.state.doc.forEach((node) => { blocks.push(node); });
        return { old, blocks, compared, markdown: ctx.get(serializerCtx)(view.state.doc) };
      });
    } finally { await crepe.destroy(); root.remove(); }
  }

  it('gives each kept node one place, so two equal blocks stay two nodes', async () => {
    const table = '| a | b |\n| - | - |\n| 1 | 2 |';
    const { old, blocks, markdown } = await reload(`Intro.\n\n${table}\n\n${table}\n`, `Intro, changed.\n\n${table}\n\n${table}\n`);
    expect(markdown).toBe(`Intro, changed.\n\n${table}\n\n${table}\n`);
    expect(blocks[1]).toBe(old[1]);
    expect(blocks[2]).toBe(old[2]);
    expect(blocks[1]).not.toBe(blocks[2]);
  });

  it('compares each new block with at most one old one, however many look alike', async () => {
    const links = Array.from({ length: 300 }, (_, i) => `[Open](/item/${i})`).join('\n\n');
    const { old, blocks, compared } = await reload(`Intro.\n\n${links}\n`, `Intro, changed.\n\n${links}\n`);
    expect(blocks.slice(1).every((node, i) => node === old[i + 1])).toBe(true);
    // One comparison per block at the top level; each one compares its own content below that.
    expect(compared).toBeLessThan(blocks.length * 4);
  });
});
