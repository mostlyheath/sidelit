// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import type { Node } from '@milkdown/kit/prose/model';
import { undoDepth } from '@milkdown/kit/prose/history';
import { replaceAll } from '@milkdown/kit/utils';
import { replaceText } from '../src/Rich';
import { sourceReason } from '../src/fidelity';
import { blocksFit, computeChanges } from '../src/changes';

// Whether documents may enter the rich editor rests on what Crepe writes back, so test the real editor.
async function roundTrip(markdown: string, edit = false) {
  const root = document.createElement('div'); document.body.append(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
  await crepe.create();
  try {
    return crepe.editor.action(ctx => {
      const view = ctx.get(editorViewCtx);
      if (edit) view.dispatch(view.state.tr.insertText('Edited ', 1));
      return ctx.get(serializerCtx)(view.state.doc);
    });
  } finally { await crepe.destroy(); root.remove(); }
}

describe('Crepe round trip', () => {
  // The change marks assume one rich editor block for each block computeChanges counts.
  it.each([
    ['ordinary', '# T\n\nText.\n\n- a\n- b\n\n> q\n\n```js\nx\n```\n\n---\n\n| a |\n| - |\n| b |\n'],
    ['raw HTML and comments', 'A\n\n<details>\n\nB\n\n</details>\n\n<!-- c -->\n\nD <!-- e --> f\n'],
    ['footnotes', 'Claim[^1]\n\n[^1]: Note\n\nAfter\n'],
    ['reference definitions', 'See [a][d].\n\n[d]: https://a.b\n\nAfter\n'],
    ['Mermaid and math', '```mermaid\ngraph LR\n```\n\n$$\nx\n$$\n\nEnd\n'],
    ['two lists', '- a\n\n* b\n'],
  ])('matches computed blocks to editor blocks: %s', async (_name, markdown) => {
    const root = document.createElement('div'); document.body.append(root);
    const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    await crepe.create();
    try {
      const fits = crepe.editor.action(ctx => blocksFit(computeChanges(markdown, markdown, 'markdown').richCount, ctx.get(editorViewCtx).state.doc));
      expect(fits).toBe(true);
    } finally { await crepe.destroy(); root.remove(); }
  });
  const opening = 'Opening paragraph.\n\n';
  it.each([
    ['dollars', 'Budget is $500 and $HOME, from $5 to $10.\n'],
    ['math', 'Energy $$E=mc^2$$ here.\n'],
    ['inline math', 'Energy $E=mc^2$ and $\\alpha$ here.\n'],
    ['display math', '$$\nE=mc^2\n$$\n'],
    ['lone dollar', 'Price $5 only.\n'],
    ['line break HTML', 'one<br>two\n'],
    ['block HTML', '<details><summary>More</summary>\n\nHidden **text**\n\n</details>\n'],
    ['HTML attributes', '<aside data-x="1">Raw</aside>\n'],
    ['comments', '# T\n\n<!-- keep me -->\n\nRead <!-- inline -->this.\n'],
    ['script text', '<script>inert()</script>\n'],
    ['footnotes', 'Claim[^1]\n\n[^1]: Source note\n'],
    ['extension blocks', ':::note\nHi\n:::\n'],
    ['Mermaid', '```mermaid\ngraph LR\n A --> B\n```\n'],
  ])('keeps %s exactly, including after a real edit elsewhere', async (_name, markdown) => {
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
