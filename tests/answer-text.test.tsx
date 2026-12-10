// @vitest-environment happy-dom
// An agent's answer drawn from its Markdown (src/AnswerText.tsx): what is drawn, and that nothing of the answer's
// own becomes an element, an attribute, a link, or an image.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AnswerText, { ANSWER_DEPTH, ANSWER_ELEMENTS, drawAnswer } from '../src/AnswerText';

function drawn(text: string) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<AnswerText text={text} />);
  return host.firstElementChild as HTMLElement;
}
const names = (el: Element) => [...el.querySelectorAll('*')].map((node) => node.tagName.toLowerCase());
const attributes = (el: Element) => [...el.querySelectorAll('*')].flatMap((node) => [...node.attributes].map((attr) => `${node.tagName.toLowerCase()} ${attr.name}`));

describe('an answer drawn from its Markdown', () => {
  it('draws paragraphs, emphasis, code, lists, a quote, a rule, and a table', () => {
    const el = drawn([
      '## What happened', '', 'The **tax lookup** moved *inside* the loop, in `priceCart`, ~~once~~ per line.', '',
      '- one call per line', '- awaited in turn', '', '3. third', '4. fourth', '',
      '```ts', 'for (const line of cart.lines) {', '  await tax.lookup(line);', '}', '```', '',
      '> a quote', '', '---', '', '| Step | Time |', '| --- | --- |', '| Tax | 214 ms |',
    ].join('\n'));
    expect(el.querySelector('h4')?.textContent).toBe('What happened');
    expect(el.querySelector('strong')?.textContent).toBe('tax lookup');
    expect(el.querySelector('em')?.textContent).toBe('inside');
    expect(el.querySelector('del')?.textContent).toBe('once');
    expect(el.querySelector('p code')?.textContent).toBe('priceCart');
    expect([...el.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual(['one call per line', 'awaited in turn']);
    expect(el.querySelector('ol')?.getAttribute('start')).toBe('3');
    // A code block keeps its text exactly, indentation and all.
    expect(el.querySelector('pre code')?.textContent).toBe('for (const line of cart.lines) {\n  await tax.lookup(line);\n}');
    expect(el.querySelector('blockquote')?.textContent).toBe('a quote');
    expect(el.querySelectorAll('hr')).toHaveLength(1);
    expect([...el.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Step', 'Time']);
    expect([...el.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Tax', '214 ms']);
  });

  it('keeps a paragraph’s own line breaks, and a task item’s box as written', () => {
    const el = drawn('Files:\nsrc/a.rs\nsrc/b.rs\n\n- [x] done\n- [ ] not yet');
    expect(el.querySelector('p')?.textContent).toBe('Files:\nsrc/a.rs\nsrc/b.rs');
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['[x] done', '[ ] not yet']);
  });

  it('draws a link as its words and where it points, never as a link', () => {
    const el = drawn('See [the guide](https://example.com/guide), [this](javascript:alert(1)), https://example.com/plain and <me@example.com>.');
    expect(el.querySelectorAll('a')).toHaveLength(0);
    expect(el.textContent).toContain('the guide (https://example.com/guide)');
    expect(el.textContent).toContain('this (javascript:alert(1))');
    // A bare address is shown once.
    expect(el.textContent).toContain('https://example.com/plain and me@example.com.');
    expect(el.textContent).not.toContain('(https://example.com/plain)');
    expect(attributes(el).filter((name) => /href|src|on/.test(name.split(' ')[1]))).toEqual([]);
  });

  it('leaves raw HTML, images, and what it does not name as their own source text', () => {
    const hostile = [
      'An <img src=x onerror="window.__pwned=1"> image and <b>bold</b> <script>window.__pwned=1</script>.', '',
      '<div onclick="window.__pwned=1">', 'a block', '</div>', '',
      '<iframe src="https://example.com"></iframe>', '',
      '![a picture](https://example.com/p.png)', '', 'A note[^1] and a [reference][ref].', '',
      '[^1]: The footnote.', '', '[ref]: https://example.com/ref', '',
      '<style>p { background: url(https://example.com/x) }</style>',
    ].join('\n');
    const el = drawn(hostile);
    for (const name of names(el)) expect(ANSWER_ELEMENTS as readonly string[]).toContain(name);
    expect(el.querySelectorAll('img, script, iframe, style, a, b, svg, object, embed, form, input, link, meta')).toHaveLength(0);
    // No attribute inside it at all, and only the container's own two on it.
    expect(attributes(el)).toEqual([]);
    expect([...el.attributes].map((attr) => attr.name).sort()).toEqual(['class', 'tabindex']);
    for (const words of ['<img src=x onerror="window.__pwned=1">', '<b>', '<script>', '<div onclick="window.__pwned=1">', '<iframe src="https://example.com"></iframe>', '![a picture](https://example.com/p.png)', '[^1]', '[reference][ref]', '<style>']) expect(el.textContent).toContain(words);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('draws only the listed elements, whatever the answer holds', () => {
    const samples = [
      '# h\n\n###### h6\n\nSetext\n===\n', '* a\n  * b\n    * c\n\n1) x\n2) y', '    indented code\n\n~~~\nfenced\n~~~',
      '| a | b |\n|:-:|--:|\n| `c` | **d** |\n| e |', 'Hard  \nbreak\\\nagain', '<details><summary>s</summary>\n\nbody\n\n</details>',
      '***both*** _one_ __two__ `` a`b ``', '> - quoted list\n> > deeper\n\n- > quote in list', '&lt;p&gt; &amp; &#x3C;script&#x3E;', '<!-- a comment -->\n\ntext',
      '[](<javascript:alert(1)>) [x](data:text/html,<script>1</script>) <javascript:alert(1)>', '\u0000‮ odd 😀 text', '',
    ];
    for (const sample of samples) {
      const el = drawn(sample);
      for (const name of names(el)) expect(ANSWER_ELEMENTS as readonly string[], sample).toContain(name);
      for (const attr of attributes(el)) expect(['span class', 'div class', 'ol start'], sample).toContain(attr);
    }
  });

  it('draws lists and quotes nested past the limit as their source', () => {
    const deep = Array.from({ length: ANSWER_DEPTH + 4 }, (_, level) => `${'  '.repeat(level)}- level ${level}`).join('\n');
    const el = drawn(deep);
    let depth = 0;
    for (let list = el.querySelector('ul'); list; list = list.querySelector('ul')) depth += 1;
    expect(depth).toBeLessThanOrEqual(ANSWER_DEPTH);
    expect(el.textContent).toContain(`level ${ANSWER_DEPTH + 3}`);
    const quotes = `${'> '.repeat(ANSWER_DEPTH + 4)}deep`;
    expect(drawn(quotes).querySelectorAll('blockquote').length).toBeLessThanOrEqual(ANSWER_DEPTH);
    expect(drawn(quotes).textContent).toContain('deep');
  });

  it('loses no word of a plain answer, and reads the largest answer in good time', () => {
    const text = 'The split is by person, not by task.\n\nThat means each owner\n  - writes one part\n  - reviews another\n\n**Bold** is drawn bold.';
    const el = drawn(text);
    for (const word of text.replace(/[*-]/g, ' ').split(/\s+/).filter(Boolean)) expect(el.textContent).toContain(word);
    const large = `${'A line with `code`, **bold**, and a [link](https://example.com).\n\n- item\n\n'.repeat(900)}`.slice(0, 64 * 1024);
    const started = performance.now();
    expect(drawAnswer(large)?.length).toBeGreaterThan(100);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
