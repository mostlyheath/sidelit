// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { headingForAnchor, headings } from '../src/headings';
import { htmlDocument } from '../bench/document';

describe('headings', () => {
  it('lists Markdown headings with source lines past frontmatter', () => {
    const list = headings('---\na: 1\n---\n\n# Top\n\n> ## In a quote\n\n### `Code` & *more*\n', 'markdown');
    expect(list.map(h => [h.level, h.text, h.line, h.index])).toEqual([[1, 'Top', 5, 0], [2, 'In a quote', 7, 1], [3, 'Code & more', 9, 2]]);
  });
  it('ignores headings inside code fences', () => {
    expect(headings('```md\n# Not this\n```\n\n# This\n', 'markdown').map(h => h.text)).toEqual(['This']);
  });
  it('follows GitHub anchor rules, including repeats and non-Latin text', () => {
    const list = headings('# Getting Started!\n\n# Getting Started\n\n## 研究 notes\n\n## A & B\n', 'markdown');
    expect(list.map(h => h.slug)).toEqual(['getting-started', 'getting-started-1', '研究-notes', 'a--b']);
    expect(headingForAnchor(list, 'Getting-Started-1')?.index).toBe(1);
    expect(headingForAnchor(list, encodeURIComponent('研究-notes'))?.index).toBe(2);
    expect(headingForAnchor(list, 'missing')).toBeUndefined();
    expect(headingForAnchor(list, '%E0%A4%A')).toBeUndefined();
  });
  it('reads HTML headings without running the page', () => {
    const list = headings('<h1>One</h1>\n<p>x</p>\n<h3 onclick="bad()">Two</h3><script>document.title="ran"</script>', 'html');
    expect(list.map(h => [h.level, h.text, h.line])).toEqual([[1, 'One', 1], [3, 'Two', 3]]);
    expect(document.title).not.toBe('ran');
  });
  it('reads # headings line by line without a parse, past frontmatter and outside fences', async () => {
    const fidelity = await import('../src/fidelity');
    const parse = vi.spyOn(fidelity.parser, 'parse');
    const text = '---\na: 1\n---\n\n# Top #\n\n```md\n# Not this\n``\n## Still not\n```\n\n~~~\n# Nor this\n~~~\n\n  ### *Marked* text\n\n#NotAHeading\n\n#\n';
    expect(headings(text, 'lines').map(h => [h.level, h.text, h.line])).toEqual([[1, 'Top', 5], [3, '*Marked* text', 17], [1, '', 21]]);
    // The lines read match the parsed outline where both see the same headings.
    const plain = '# One\n\nText.\n\n## Two\n\n```\n# no\n```\n\n### Three\n';
    expect(headings(plain, 'lines').map(h => [h.level, h.text, h.line, h.slug])).toEqual(headings(plain, 'markdown').map(h => [h.level, h.text, h.line, h.slug]));
    parse.mockClear();
    headings(text, 'lines');
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });
  it('does not take a backtick line with a backtick in its info string for a fence', () => {
    const text = '```bad`info\n\n# Next heading\n';
    expect(headings(text, 'lines').map(h => h.text)).toEqual(headings(text, 'markdown').map(h => h.text));
    expect(headings(text, 'lines').map(h => h.text)).toEqual(['Next heading']);
  });
  it('reads MDX headings beside JSX', () => {
    expect(headings('export const a = 1\n\n# Title\n\n<Box />\n\n## Next\n', 'mdx').map(h => h.text)).toEqual(['Title', 'Next']);
  });
});

// An HTML page's outline as it was worked out before line counting was made linear: the reference its output must match.
function quadraticHtmlHeadings(text: string) {
  const found: { level: number; text: string; line: number }[] = [];
  const page = new DOMParser().parseFromString(text, 'text/html');
  let from = 0;
  for (const el of page.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const content = (el.textContent ?? '').trim();
    const at = content ? text.indexOf(content, from) : -1;
    if (at >= 0) from = at + content.length;
    found.push({ level: Number(el.tagName[1]), text: content, line: at < 0 ? 1 : text.slice(0, at).split('\n').length });
  }
  return found.slice(0, 500);
}
const shape = (list: { level: number; text: string; line: number }[]) => list.map(({ level, text, line }) => ({ level, text, line }));

describe('headings on generated documents', () => {
  const pieces = ['<h1>One</h1>', '<h2>One</h2>', '<h3>A &amp; B</h3>', '<p>One</p>', '\n', '\n\n', '<h4> </h4>', '<h5>Two <em>parts</em></h5>', '<h6>x</h6>',
    '<div><h2>Inside</h2></div>', 'One', '<!-- <h1>Hidden</h1> -->', '<script>x</script>', '<h1>One\nTwo</h1>', '\r\n'];
  it('match the reference on HTML pages, including repeats, entities, and text found before its heading', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 400; round++) {
      const page = Array.from({ length: Math.floor(next() * 40) }, () => pieces[Math.floor(next() * pieces.length)]).join('');
      const list = headings(page, 'html');
      expect(shape(list), page).toEqual(quadraticHtmlHeadings(page));
      expect(list.map(h => h.index)).toEqual(list.map((_, i) => i));
    }
  });
  it('match the reference past the 500-heading limit', () => {
    const page = htmlDocument(700);
    expect(shape(headings(page, 'html'))).toEqual(quadraticHtmlHeadings(page));
    expect(headings(page, 'html')).toHaveLength(500);
    const markdown = Array.from({ length: 700 }, (_, i) => `# H${i % 9}`).join('\n\n');
    const list = headings(markdown, 'markdown');
    expect(list).toHaveLength(500);
    expect(list.at(-1)).toEqual({ level: 1, text: 'H4', line: 999, index: 499, slug: 'h4-55' });
  });
});
