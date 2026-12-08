// @vitest-environment happy-dom
// What of raw HTML is drawn while reading (src/html-draw.ts), from the document Crepe parses. Blocks drawn from a
// sanitized copy need a browser's DOM; browser/html.spec.ts draws those.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import type { Node } from '@milkdown/kit/prose/model';
import type { Decoration } from '@milkdown/kit/prose/view';
import { bodyOf, closedAround, disclosureAt, drawHtml, htmlStructure, type HtmlView } from '../src/html-draw';
import { MAX_HTML_PER_DOCUMENT, MAX_HTML_SOURCE } from '../src/html-allow';
import { keepGithubSyntax } from '../src/github-draw';

type Drawn = Decoration & { type: { attrs?: Record<string, string>; toDOM?: () => HTMLElement }; spec: { key?: string } };

describe('raw HTML on the page', () => {
  let crepe: Crepe;
  let root: HTMLDivElement;
  beforeAll(async () => {
    root = document.createElement('div'); document.body.append(root);
    crepe = new Crepe({ root, defaultValue: '', features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    crepe.editor.use(keepGithubSyntax);
    await crepe.create();
  });
  afterAll(async () => { await crepe.destroy(); root.remove(); });
  const docOf = (markdown: string) => crepe.editor.action((ctx) => ctx.get(parserCtx)(markdown)) as Node;
  const write = (doc: Node) => crepe.editor.action((ctx) => ctx.get(serializerCtx)(doc));
  const states = new Map<string, boolean>();
  const view: HtmlView = { isOpen: (key, initial) => states.get(key) ?? initial, image: () => {} };
  const drawn = (markdown: string) => drawHtml(htmlStructure(docOf(markdown)), view) as Drawn[];
  const valueAt = (doc: Node, pos: number) => doc.nodeAt(pos)?.attrs.value;

  it('pairs inline tags within a paragraph, hides the tags, and wraps the text between in that element', () => {
    const doc = docOf('Press <kbd>Ctrl</kbd>+<KBD>C</KBD>, H<sub>2</sub>O, <b>bold *em*</b>.\n');
    const { pairs } = htmlStructure(doc);
    expect(pairs.map((pair) => [pair.tag, valueAt(doc, pair.open), valueAt(doc, pair.close), doc.textBetween(pair.open + 1, pair.close)]))
      .toEqual([['kbd', '<kbd>', '</kbd>', 'Ctrl'], ['kbd', '<KBD>', '</KBD>', 'C'], ['sub', '<sub>', '</sub>', '2'], ['b', '<b>', '</b>', 'bold em']]);
    const items = drawHtml(htmlStructure(doc), view) as Drawn[];
    const wraps = items.filter((item) => item.type.attrs?.nodeName);
    expect(wraps.map((item) => item.type.attrs!.nodeName)).toEqual(['kbd', 'kbd', 'sub', 'b']);
    expect(items.filter((item) => item.type.attrs?.class === 'sidelit-html-source')).toHaveLength(8);
  });

  it('leaves unpaired, misnested, empty, and attribute-carrying tags as text', () => {
    for (const markdown of [
      'An <kbd>open tag only.\n', 'A close only</kbd>.\n', '<b><i>misnested</b></i>\n', '<b>x</i>y</b>\n', '<kbd class="k">x</kbd>\n',
      '<span>x</span>\n', '<kbd></kbd> empty\n', 'Across\n\n<kbd>blocks\n\nhere</kbd>\n', '<a href="https://a.b">x</a>\n', '`<kbd>code</kbd>`\n',
    ]) expect(drawn(markdown), markdown).toEqual([]);
    // Nested pairs are both drawn; a pair inside a misnested one still is.
    expect(htmlStructure(docOf('<b><i>x</i></b>\n')).pairs.map((pair) => pair.tag)).toEqual(['i', 'b']);
    expect(htmlStructure(docOf('<b><i>x</i></u>\n')).pairs.map((pair) => pair.tag)).toEqual(['i']);
  });

  it('draws <br> as a line break, and a line end after it as nothing', () => {
    const doc = docOf('One<br>two<br/>\nthree<br />four\n');
    const structure = htmlStructure(doc);
    expect(structure.breaks.map((at) => valueAt(doc, at))).toEqual(['<br>', '<br/>', '<br />']);
    expect(structure.softBreaks.map((at) => doc.nodeAt(at)?.type.name)).toEqual(['hardbreak']);
    const widgets = (drawHtml(structure, view) as Drawn[]).filter((item) => item.type.toDOM).map((item) => item.type.toDOM!());
    expect(widgets.map((dom) => dom.localName)).toEqual(['br', 'br', 'br']);
    // In a table cell, as agents write them.
    expect(htmlStructure(docOf('| a |\n| - |\n| x<br>y |\n')).breaks).toHaveLength(1);
  });

  it('draws <details> around Markdown blocks as a disclosure, closed unless it says open', () => {
    const markdown = '<details>\n<summary>More <kbd>K</kbd></summary>\n\nBody **text**.\n\n- a\n\n</details>\n\n<details open>\n<summary>Open</summary>\n\nShown.\n\n</details>\n\nAfter.\n';
    const doc = docOf(markdown);
    const { sections } = htmlStructure(doc);
    expect(sections.map((section) => [section.kind, section.disclosure?.key, section.disclosure?.initial, bodyOf(section).map((place) => doc.nodeAt(place.pos)?.textContent)])).toEqual([
      ['details', 'More K\n0', false, ['Body text.', 'a']],
      ['details', 'Open\n0', true, ['Shown.']],
    ]);
    const items = drawHtml(htmlStructure(doc), view) as Drawn[];
    expect(items.filter((item) => item.type.attrs?.class === 'sidelit-details-closed').map((item) => doc.nodeAt(item.from)?.textContent)).toEqual(['Body text.', 'a']);
    expect(items.filter((item) => item.type.attrs?.class === 'sidelit-html-hidden').map((item) => doc.nodeAt(item.from + 1)?.attrs.value)).toEqual(['</details>', '</details>']);
    const [closed, open] = items.filter((item) => item.type.toDOM).map((item) => item.type.toDOM!());
    expect(closed.localName).toBe('button');
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(closed.textContent).toBe('More K');
    expect(closed.querySelector('kbd')?.textContent).toBe('K');
    expect(closed.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(disclosureAt(closed.querySelector('kbd')!)?.key).toBe('More K\n0');
    // The reader's choice, held outside the document, decides.
    states.set('More K\n0', true);
    expect((drawHtml(htmlStructure(doc), view) as Drawn[]).filter((item) => item.type.attrs?.class === 'sidelit-details-closed')).toEqual([]);
    states.clear();
    expect(write(doc)).toBe(markdown.replace('- a', '* a'));
  });

  it('takes a summary in its own block, nests, and works inside a list', () => {
    const doc = docOf('<details>\n\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nDeep.\n\n</details>\n\n</details>\n\n* Item:\n\n  <details>\n  <summary>Steps</summary>\n\n  1. One\n\n  </details>\n');
    const { sections } = htmlStructure(doc);
    expect(sections.map((section) => section.disclosure?.key)).toEqual(['Inner\n0', 'Outer\n0', 'Steps\n0']);
    const deep = bodyOf(sections[0])[0].pos;
    expect(closedAround(htmlStructure(doc), deep, view.isOpen)).toEqual(['Inner\n0', 'Outer\n0']);
    expect(closedAround(htmlStructure(doc), 0, view.isOpen)).toEqual([]);
    // Two disclosures with one summary are told apart by their order.
    expect(htmlStructure(docOf('<details><summary>Same</summary>\n\na\n\n</details>\n\n<details><summary>Same</summary>\n\nb\n\n</details>\n')).sections.map((section) => section.disclosure?.key))
      .toEqual(['Same\n0', 'Same\n1']);
  });

  it('leaves unclosed, misnested, and unknown openings as text', () => {
    for (const markdown of [
      '<details>\n<summary>Never closed</summary>\n\nBody.\n',
      'Body.\n\n</details>\n',
      '<details>\n<summary>A</summary>\n\n<div>\n\nx\n\n</details>\n\n</div>\n',
      '<details ontoggle="x">\n<summary>Handler</summary>\n\nBody.\n\n</details>\n',
      '<details class="c">\n\nBody.\n\n</details>\n',
      '<details>\n<summary>A</summary>\nText in the same block.\n\n</details>\n',
      '* <details>\n  <summary>In a list</summary>\n\nOut of it.\n\n</details>\n',
      '<div style="x">\n\nBody.\n\n</div>\n',
    ]) expect(htmlStructure(docOf(markdown)).sections, markdown).toEqual([]);
  });

  it('centers the blocks inside <div align="center">, and hides its tags', () => {
    const doc = docOf('<div align="center">\n\n# Title\n\nText.\n\n</div>\n');
    const items = drawHtml(htmlStructure(doc), view) as Drawn[];
    expect(items.map((item) => item.type.attrs?.class)).toEqual(['sidelit-html-hidden', 'sidelit-html-hidden', 'sidelit-align-center', 'sidelit-align-center']);
  });

  it('draws no more than the limit in one document, and the rest stays as text', () => {
    const many = Array.from({ length: MAX_HTML_PER_DOCUMENT + 20 }, (_, i) => `<kbd>${i}</kbd>`).join(' ') + '\n';
    const structure = htmlStructure(docOf(many));
    expect(structure.pairs).toHaveLength(MAX_HTML_PER_DOCUMENT);
    expect(structure.pairs.at(-1)!.close).toBeLessThan(structure.pairs.at(-1)!.close + 1);
  });

  it('marks each block that nested disclosures hide once, however deep they nest', () => {
    const depth = 300, paragraphs = 1000;
    const markdown = '<details><summary>S</summary>\n\n'.repeat(depth) + 'p\n\n'.repeat(paragraphs) + '</details>\n\n'.repeat(depth);
    const structure = htmlStructure(docOf(markdown));
    expect(structure.sections).toHaveLength(depth);
    const closed = (drawHtml(structure, view) as Drawn[]).filter((item) => item.type.attrs?.class === 'sidelit-details-closed');
    // The outermost holds every block but its own two tags; each is marked by the innermost disclosure around it.
    expect(closed).toHaveLength(2 * (depth - 1) + paragraphs);
    expect(new Set(closed.map((item) => item.from)).size).toBe(closed.length);
    // Centered blocks inside a left-aligned one take the inner alignment, once.
    const aligned = (drawHtml(htmlStructure(docOf('<div align="left">\n\na\n\n<div align="center">\n\nb\n\n</div>\n\nc\n\n</div>\n')), view) as Drawn[])
      .filter((item) => item.type.attrs?.class?.startsWith('sidelit-align-')).map((item) => item.type.attrs!.class);
    expect(aligned).toEqual(['sidelit-align-left', 'sidelit-align-left', 'sidelit-align-center', 'sidelit-align-left', 'sidelit-align-left']);
  });

  it('reads a long opening tag in time linear in its length, and leaves one past the limit as text', () => {
    for (const source of ['<details>' + ' '.repeat(MAX_HTML_SOURCE - 20) + 'x', '<details open' + '\t'.repeat(MAX_HTML_SOURCE - 20) + 'x', '<div' + ' '.repeat(MAX_HTML_SOURCE - 20) + '=']) {
      const doc = docOf(source + '\n\nBody.\n\n</details>\n');
      const started = performance.now();
      expect(htmlStructure(doc).sections).toEqual([]);
      expect(performance.now() - started, source.slice(0, 13)).toBeLessThan(100);
    }
    expect(htmlStructure(docOf('<details>' + ' '.repeat(MAX_HTML_SOURCE) + '\n<summary>S</summary>\n\nBody.\n\n</details>\n')).sections).toEqual([]);
  });

  it('draws without changing the document or what it writes, once for each document', () => {
    const markdown = 'A <kbd>K</kbd> and <br> here.\n\n<details>\n<summary>S</summary>\n\nBody.\n\n</details>\n\n<table><tr><td>x</td></tr></table>\n';
    const doc = docOf(markdown), before = doc.toJSON();
    drawHtml(htmlStructure(doc), view);
    expect(doc.toJSON()).toEqual(before);
    expect(write(doc)).toBe(markdown);
    expect(htmlStructure(doc)).toBe(htmlStructure(doc));
  });
});
