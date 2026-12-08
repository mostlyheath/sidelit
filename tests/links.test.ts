// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Schema, type Node as PMNode } from '@milkdown/kit/prose/model';
import { Transform } from '@milkdown/kit/prose/transform';
import { addsUnsafeLink, documentLinks, editAddsUnsafeLink, linkProblems, localLink } from '../src/links';

type Mark = { type: { name: string }; attrs: Record<string, unknown> };
const tree = (...hrefs: string[]) => ({
  descendants(visit: (node: { marks: Mark[] }) => void) {
    visit({ marks: [] });
    for (const href of hrefs) visit({ marks: [{ type: { name: 'link' }, attrs: { href } }, { type: { name: 'strong' }, attrs: {} }] });
  },
});

describe('unsafe links in the rich editor', () => {
  it('still allows edits to a document that already holds one', () => {
    const existing = tree('javascript:alert(1)', 'https://example.com');
    expect(addsUnsafeLink(existing, tree('javascript:alert(1)', 'https://example.com', 'javascript:alert(1)'))).toBe(false);
    expect(addsUnsafeLink(existing, tree('https://example.com'))).toBe(false);
  });
  it('refuses an edit that adds a new unsafe destination', () => {
    expect(addsUnsafeLink(tree('https://example.com'), tree(' JavaScript:void(0)'))).toBe(true);
    expect(addsUnsafeLink(tree('javascript:a'), tree('javascript:a', 'data:text/html,x'))).toBe(true);
    expect(addsUnsafeLink(tree(), tree('vbscript:x'))).toBe(true);
  });

  // The editor's filter looks only at the part an edit changed; it must answer as the whole-document check does.
  it('answers for an edit as the check over the whole document does', () => {
    const schema = new Schema({
      nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*' }, quote: { group: 'block', content: 'block+' }, text: { group: 'inline' }, image: { group: 'inline', inline: true } },
      marks: { link: { attrs: { href: {} } }, strong: {} },
    });
    const HREFS = ['https://example.com', 'javascript:a', 'javascript:b', ' JavaScript:a', 'data:text/html,x', '#top'];
    let seed = 7;
    const random = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const marks = () => [
      ...(random(3) === 0 ? [schema.marks.link.create({ href: HREFS[random(HREFS.length)] })] : []),
      ...(random(4) === 0 ? [schema.marks.strong.create()] : []),
    ];
    const inline = () => random(8) === 0 ? schema.nodes.image.create(null, null, marks()) : schema.text('ab'.repeat(1 + random(3)), marks());
    const paragraph = () => schema.nodes.paragraph.create(null, Array.from({ length: random(4) }, inline));
    const block = (): PMNode => random(5) === 0 ? schema.nodes.quote.create(null, [paragraph(), paragraph()]) : paragraph();
    let checked = 0, refused = 0;
    for (let run = 0; run < 400; run++) {
      const before = schema.nodes.doc.create(null, Array.from({ length: 1 + random(5) }, block));
      const tr = new Transform(before);
      for (let step = 1 + random(3); step > 0; step--) {
        const size = tr.doc.content.size, from = random(size + 1), to = Math.min(size, from + random(6));
        try {
          if (random(2)) tr.replaceWith(from, to, inline());
          else if (random(2)) tr.delete(from, to);
          else if (random(2)) tr.addMark(from, to, schema.marks.link.create({ href: HREFS[random(HREFS.length)] }));
          else tr.insert(from, block());
        } catch { /* a step that does not fit the document */ }
      }
      expect(editAddsUnsafeLink(before, tr.doc), `run ${run}`).toBe(addsUnsafeLink(before, tr.doc));
      checked++;
      if (addsUnsafeLink(before, tr.doc)) refused++;
    }
    expect(checked).toBe(400);
    // Both answers came up often enough to mean something.
    expect(refused).toBeGreaterThan(40);
    expect(refused).toBeLessThan(360);
    expect(editAddsUnsafeLink(schema.nodes.doc.create(null, [paragraph()]), schema.nodes.doc.create(null, [paragraph()]))).toBe(false);
  });
});

describe('link checking', () => {
  const text = '---\ntitle: x\n---\n# Intro\n\nSee [setup](docs/guide.md#setup), [missing](gone.md), [top](#intro), [bad](#nope).\n\n[site](https://example.com) [mail](mailto:a@b.c)\n\n[ref]: ./docs/guide.md#missing-heading\n';
  it('finds Markdown links and definitions with their lines', () => {
    expect(documentLinks(text, 'markdown').map(link => [link.reference, link.line])).toEqual([
      ['docs/guide.md#setup', 6], ['gone.md', 6], ['#intro', 6], ['#nope', 6],
      ['https://example.com', 8], ['mailto:a@b.c', 8], ['./docs/guide.md#missing-heading', 10],
    ]);
    expect(documentLinks('<a href="a.html#x">A</a>\n<a href="#y">Y</a>', 'html').map(link => link.reference)).toEqual(['a.html#x', '#y']);
  });
  it('checks only local links', () => {
    expect(['#x', 'a.md', './a.md', 'file:///a.md', 'a b.md'].every(localLink)).toBe(true);
    expect(['https://x', 'mailto:a', '//cdn.example', '', 'tel:1'].some(localLink)).toBe(false);
  });
  it('reports missing files, missing headings, and links outside the grants', () => {
    const links = documentLinks(text, 'markdown');
    const problems = linkProblems(links, { text, format: 'markdown' }, [
      { reference: 'docs/guide.md#setup', status: 'document', text: '# Setup\n' },
      { reference: 'gone.md', status: 'missing' },
      { reference: './docs/guide.md#missing-heading', status: 'document', text: '# Setup\n' },
    ]);
    expect(problems.map(p => [p.reference, p.problem])).toEqual([
      ['gone.md', 'File not found'],
      ['#nope', 'No heading for #nope in this document'],
      ['./docs/guide.md#missing-heading', 'No heading for #missing-heading in the linked document'],
    ]);
    expect(linkProblems([{ reference: '../x.md', label: 'x', line: 1 }], { text: '', format: 'markdown' }, [{ reference: '../x.md', status: 'outside' }])[0].problem).toContain('Outside');
  });
});
