// @vitest-environment happy-dom
// The allow-list for raw HTML drawn while reading (src/html-allow.ts). happy-dom's DOM is not a browser's: DOMPurify
// run on it keeps a <script> and never calls its hooks. That makes it a fair stand-in for a sanitizer that fails, and
// these tests show the check after it still draws nothing outside the list. browser/html.spec.ts runs the real one.
import { describe, expect, it } from 'vitest';
import { BLOCK_TAGS, INLINE_TAGS, MAX_HTML_DEPTH, MAX_HTML_ELEMENTS, MAX_HTML_SOURCE, TARGET, checkSanitized, complete, inlineTag, sanitizeHtml, summaryOf, type Described } from '../src/html-allow';
import { UNSAFE_HTML } from './html-cases';

/** Every tag and attribute name in a described tree, to hold against the lists. */
function names(nodes: Described[]): string[] {
  return nodes.flatMap((node) => 'text' in node ? [] : [node.tag, ...node.attributes.map(([name]) => `${node.tag}@${name}`), ...names(node.children)]);
}
const allowed = (name: string) => {
  const [tag, attribute] = name.split('@');
  return BLOCK_TAGS.has(tag) && (attribute === undefined || BLOCK_TAGS.get(tag)!.has(attribute));
};

describe('raw HTML allow-list', () => {
  it('reads an inline tag only when it is bare', () => {
    expect(['<kbd>', '</kbd>', '<SUB>', '</sup >', '<br>', '<br/>', '<br />', '<BR>'].map(inlineTag)).toEqual([
      { tag: 'kbd', close: false }, { tag: 'kbd', close: true }, { tag: 'sub', close: false }, { tag: 'sup', close: true },
      { tag: 'br', close: false }, { tag: 'br', close: false }, { tag: 'br', close: false }, { tag: 'br', close: false },
    ]);
    for (const value of ['<kbd class="x">', '<kbd onclick=1>', '<span>', '<a href="x">', '</br>', '<kbd/>', '<script>', '<kbd >x', ' <kbd>', '<img src=x>'])
      expect(inlineTag(value), value).toBeUndefined();
    expect([...INLINE_TAGS.keys()].sort()).toEqual(['b', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'mark', 's', 'small', 'strong', 'sub', 'sup', 'u']);
  });

  it('attempts only HTML complete in itself, built of allowed tags', () => {
    for (const source of ['<table><tr><td>a</td></tr></table>', '<p align="center">\n  <img src="a.png" width="9">\n</p>', 'a < b and <br> c', '<dl><dt>x</dt><dd>y</dd></dl>', '<p title=\'a>b\'>x</p>'])
      expect(complete(source), source).toBe(true);
    for (const source of [
      '<div>', '</div>', '<p>a', '<b><i>x</b></i>', '<p>x</div>', '<div/>', '<br></br>', '<p></p >x</p>',
      '<!-- c --><p>x</p>', '<!DOCTYPE html>', '<?xml?>', '<![CDATA[x]]>', '<p>x<script>y</script></p>', '<span style="x">a</span>x<font>',
      '<p a="x>y</p>', '<svg></svg>', '<math></math>', '<template></template>', '<noscript></noscript>',
    ]) expect(complete(source), source).toBe(false);
    expect(complete('<div>'.repeat(MAX_HTML_DEPTH) + '</div>'.repeat(MAX_HTML_DEPTH))).toBe(true);
    expect(complete('<div>'.repeat(MAX_HTML_DEPTH + 1) + '</div>'.repeat(MAX_HTML_DEPTH + 1))).toBe(false);
    expect(complete('<br>'.repeat(MAX_HTML_ELEMENTS))).toBe(true);
    expect(complete('<br>'.repeat(MAX_HTML_ELEMENTS + 1))).toBe(false);
    // HTML's whitespace, not JavaScript's: before a no-break or vertical space a browser reads an unquoted value, and the
    // tag inside the quotes as a tag; so a quoted value read here after one would hide that tag from this check.
    for (const space of ['\u00a0', '\u000b', '\u2003', '\ufeff']) {
      expect(complete(`<p title=${space}"<b x=1>">t</p>`), JSON.stringify(space)).toBe(false);
      expect(complete(`<p${space}align="center">t</p>`), JSON.stringify(space)).toBe(false);
    }
    expect(complete('<p\falign="center"\ntitle\r=\t"x">t</p>')).toBe(true);
  });

  it('lets a link or image point only where a Markdown one may', () => {
    for (const value of ['https://a.b/c', 'http://a.b', 'mailto:a@b.c', 'docs/a.png', './a.md#x', '#install', '../up.md', '?q'])
      expect(TARGET(value), value).toBe(true);
    for (const value of ['javascript:alert(1)', 'JaVaScRiPt:x', ' javascript:x', 'java\tscript:x', 'java\nscript:x', 'data:image/png;base64,x', 'vbscript:x', 'file:///etc/passwd', 'blob:x', 'java\u0000script:x', '\u0001javascript:x', '', ' ',
      // Another machine, which a file path on Windows would reach over the network.
      '//attacker.invalid/a.png', ' //attacker.invalid/a.png', '\\\\attacker.invalid\\a.png', '/\\attacker.invalid/a.png'])
      expect(TARGET(value), JSON.stringify(value)).toBe(false);
  });

  it('draws nothing outside the list from any unsafe input, even when the sanitizer before the check fails', () => {
    for (const [name, source] of UNSAFE_HTML) {
      const tree = sanitizeHtml(source);
      if (tree) expect(names(tree).filter((found) => !allowed(found)), name).toEqual([]);
    }
  });

  it('refuses whatever a sanitizer let through that is not on the list, on its own', () => {
    const fragment = (build: (root: DocumentFragment) => void) => { const root = document.createDocumentFragment(); build(root); return root; };
    const element = (tag: string, attributes: Record<string, string> = {}, ns?: string) => {
      const dom = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) dom.setAttribute(name, value);
      return dom;
    };
    const good = fragment((root) => { const p = element('p', { align: 'center' }); p.append('text', element('br'), element('kbd')); root.append(p); });
    expect(checkSanitized(good)).toEqual([{ tag: 'p', attributes: [['align', 'center']], children: [{ text: 'text' }, { tag: 'br', attributes: [], children: [] }, { tag: 'kbd', attributes: [], children: [] }] }]);
    for (const [name, bad] of [
      ['script', fragment((root) => root.append(element('script')))],
      ['nested script', fragment((root) => { const p = element('p'); p.append(element('script')); root.append(p); })],
      ['handler', fragment((root) => root.append(element('p', { onclick: 'x' })))],
      ['style', fragment((root) => root.append(element('p', { style: 'x' })))],
      ['id', fragment((root) => root.append(element('p', { id: 'x' })))],
      ['attribute not for this tag', fragment((root) => root.append(element('span', { align: 'center' })))],
      ['bad value', fragment((root) => root.append(element('p', { align: 'expression(x)' })))],
      ['javascript href', fragment((root) => root.append(element('a', { href: 'javascript:x' })))],
      ['remote-looking data image', fragment((root) => root.append(element('img', { src: 'data:image/png;base64,x' })))],
      ['svg p', fragment((root) => root.append(element('p', {}, 'http://www.w3.org/2000/svg')))],
      ['math', fragment((root) => root.append(element('math', {}, 'http://www.w3.org/1998/Math/MathML')))],
      ['comment', fragment((root) => root.append(document.createComment('x')))],
      ['iframe', fragment((root) => root.append(element('iframe')))],
      ['image with an inline handler', fragment((root) => root.append(element('img', { src: 'a.png', onerror: 'x' })))],
      ['image with srcset', fragment((root) => root.append(element('img', { src: 'a.png', srcset: 'b.png 2x' })))],
    ] as const) expect(checkSanitized(bad), name).toBeUndefined();
    // Past the limits on elements and depth.
    expect(checkSanitized(fragment((root) => { for (let i = 0; i <= MAX_HTML_ELEMENTS; i++) root.append(element('br')); }))).toBeUndefined();
    expect(checkSanitized(fragment((root) => { let at: ParentNode = root; for (let i = 0; i <= MAX_HTML_DEPTH; i++) { const div = element('div'); at.append(div); at = div; } }))).toBeUndefined();
  });

  it('reads a summary as text and bare inline tags only, with no parser', () => {
    expect(summaryOf('Why <kbd>K</kbd> &amp; <b>bold <i>it</i></b><br>&#x1F600;&lt;script&gt;')).toEqual([
      { text: 'Why ' }, { tag: 'kbd', attributes: [], children: [{ text: 'K' }] }, { text: ' & ' },
      { tag: 'b', attributes: [], children: [{ text: 'bold ' }, { tag: 'i', attributes: [], children: [{ text: 'it' }] }] },
      { tag: 'br', attributes: [], children: [] }, { text: '😀<script>' },
    ]);
    expect(summaryOf('&unknown; &#0; &#xD800; &#1114112;')).toEqual([{ text: '&unknown; � � �' }]);
    expect(summaryOf('a < b')).toEqual([{ text: 'a < b' }]);
    for (const source of ['<b class="x">x</b>', '<script>x</script>', '<img src=x>', '<a href="x">x</a>', '<b>x', 'x</b>', '<b><i>x</b></i>', '<!-- c -->', '<span>x</span>', '<kbd/>', '</br>', '<svg></svg>'])
      expect(summaryOf(source), source).toBeUndefined();
  });

  it('shows the source of a block past the limit, before parsing it', () => {
    const long = '<p>' + 'a'.repeat(MAX_HTML_SOURCE) + '</p>';
    const started = performance.now();
    expect(sanitizeHtml(long)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(50);
  });
});
