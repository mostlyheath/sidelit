// @vitest-environment happy-dom
// Export as HTML and Print (src/export-page.ts): the page as Read draws it, made into a file that runs nothing and asks
// the network for nothing. happy-dom's DOMPurify keeps a <script> and never calls its hooks (tests/html-allow.test.ts),
// so here it stands in for a sanitizer that fails, and the check after it must still refuse. browser/export.spec.ts
// runs the real one, on the real page.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { render } from 'pele';
import {
  EXPORT_CSP, IMAGE_DATA, buildPage, checkExport, exportFile, safeStyle, sanitizeExport, serialize, webLink, type CodeBlock,
} from '../src/export-page';
import { exportStyle, katexStyle } from '../src/export-style';
import { UNSAFE_DOCUMENT, UNSAFE_HTML, UNSAFE_INLINE } from './html-cases';

const fresh = () => document.implementation.createHTMLDocument('');
/** A drawn page holding `html`, as the reader's `.ProseMirror` would. */
function drawn(html: string) {
  const root = document.createElement('div');
  root.className = 'ProseMirror';
  root.innerHTML = html;
  return root;
}
const built = (root: Element, code: CodeBlock[] = []) => serialize(buildPage(root, { code }, fresh()));

/** What no exported page may hold: anything that runs, loads, navigates by itself, or posts. */
export function inert(html: string): string[] {
  const found: string[] = [];
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const elements = [...parsed.querySelectorAll('*')];
  for (const element of elements) {
    const tag = element.localName;
    if (['script', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'base', 'link', 'portal', 'template', 'noscript', 'foreignobject', 'image', 'use', 'animate', 'set', 'math'].includes(tag.toLowerCase()))
      found.push(`<${tag}>`);
    if (tag === 'meta' && element.getAttribute('http-equiv')?.toLowerCase() !== 'content-security-policy' && element.hasAttribute('http-equiv')) found.push('meta http-equiv');
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase(), value = attribute.value;
      if (name.startsWith('on')) found.push(`${tag}@${name}`);
      if (['srcset', 'srcdoc', 'action', 'formaction', 'xlink:href', 'background', 'poster', 'data', 'ping'].includes(name)) found.push(`${tag}@${name}`);
      if (name === 'src' && !IMAGE_DATA.test(value)) found.push(`${tag}@src=${value.slice(0, 40)}`);
      if (name === 'href' && !(tag === 'a' && (/^(https?:\/\/[^\s]|mailto:)/.test(value) || /^#/.test(value)))) found.push(`${tag}@href=${value.slice(0, 40)}`);
      if (/javascript:|vbscript:|data:text|url\((?!#|data:font\/woff2)/i.test(value)) found.push(`${tag}@${name}=${value.slice(0, 40)}`);
      if (name === 'style' && !safeStyle(value)) found.push(`${tag}@style`);
    }
  }
  for (const style of parsed.querySelectorAll('style'))
    for (const match of style.textContent!.matchAll(/url\(([^)]*)\)|@import/g))
      if (!match[1]?.startsWith('data:font/woff2;base64,')) found.push(`style ${match[0].slice(0, 40)}`);
  return found;
}

const STYLE = exportStyle(false);
const file = (root: Element, code: CodeBlock[] = []) => {
  const checked = sanitizeExport(built(root, code));
  return checked && exportFile(serialize(checked), 'Page', STYLE, '#f4f5fb');
};

describe('what an export keeps', () => {
  it('keeps links only to web and mail addresses, written out in full', () => {
    expect(webLink('https://example.com/a b')).toBeUndefined();
    expect(webLink('https://example.com/path?q=1#x')).toBe('https://example.com/path?q=1#x');
    expect(webLink('HTTP://Example.com')).toBe('http://example.com/');
    expect(webLink('mailto:someone@example.com')).toBe('mailto:someone@example.com');
    for (const bad of ['javascript:alert(1)', ' javascript:x', 'JaVaScRiPt:x', 'data:text/html,x', 'file:///etc/passwd', 'plan.md', '/abs/plan.md', '//host/x',
      'vbscript:x', 'tauri://x', 'https://', 'https://a.invalid/"onmouseover=1', '\\\\host\\share', 'ftp://x.invalid/'])
      expect(webLink(bad), bad).toBeUndefined();
  });

  it('keeps a style only of plain values, never anything that loads', () => {
    for (const ok of ['height:0.6833em;vertical-align:-0.15em;', 'top:-2.55em;margin-left:0em;margin-right:0.05em;', 'border-bottom-width:0.04em;',
      'max-width:100%;height:auto;--_bg:var(--pele-bg,#fff);color:var(--_fg);font:16px sans-serif;font-family:var(--pele-font,sans-serif)', 'rx:var(--_r)', 'color:#ff0000', 'width:calc((1em + 2px) * 3)'])
      expect(safeStyle(ok), ok).toBe(true);
    for (const bad of ['background:url(https://a.invalid/x.png)', 'background:URL(x)', 'background-image:image-set("x.png" 1x)', 'background:u\\72l(x)',
      'list-style:url(x)', '@import "x"', 'width:expression(alert(1))', 'behavior:url(x.htc)', 'content:"x"', 'a:b:c', 'x', '--a:url(x)', 'mask:element(#a)',
      'font-family:"x"', 'color:red;}body{background:red'])
      expect(safeStyle(bad), bad).toBe(false);
  });

  it('draws the page from the drawn reader, leaving out hidden source and controls', () => {
    const page = drawn(`<h1 id="title">Title</h1><p>Text <span class="math-source">$x$</span><span class="math-drawn"><span class="katex"><span class="mord" style="height:1em">x</span></span></span>
      and <span data-type="html" data-value="&lt;kbd&gt;" class="sidelit-html-source">&lt;kbd&gt;</span><kbd class="sidelit-html-inline">K</kbd></p>
      <div class="milkdown-code-block"><div class="tools"><button>Copy</button></div><div class="codemirror-host"><div class="cm-line">drawn lazily</div></div></div>
      <div class="sidelit-removed" data-removed="gone"></div><p class="sidelit-html-hidden">&lt;/div&gt;</p><p><br class="ProseMirror-trailingBreak"></p>`);
    const html = built(page, [{ text: 'let a = 1;', spans: [[0, 3, 'tok-keyword']] }]);
    expect(html).toContain('<h1 id="title">Title</h1>');
    expect(html).toContain('<span class="math-drawn"><span class="katex"><span class="mord" style="height:1em">x</span></span></span>');
    expect(html).toContain('<kbd>K</kbd>');
    expect(html).toContain('<pre class="sidelit-code"><code><span class="tok-keyword">let</span> a = 1;</code></pre>');
    for (const gone of ['$x$', '&lt;kbd&gt;', 'Copy', 'drawn lazily', 'gone', '&lt;/div&gt;', '<p></p>']) expect(html).not.toContain(gone);
  });

  it('turns a drawn disclosure into one the reader of the file opens, holding the blocks up to its end', () => {
    const page = drawn(`<p class="sidelit-details-summary"><button class="sidelit-disclosure" aria-expanded="false"><svg></svg><span class="sidelit-summary">More <kbd>k</kbd></span></button><span class="sidelit-html-source">&lt;details&gt;</span></p>
      <p class="sidelit-details-closed">Inside</p><p class="sidelit-html-hidden" data-sidelit-details-end="">&lt;/details&gt;</p><p>After</p>`);
    const html = built(page);
    expect(html).toMatch(/^<details><summary>More <kbd>k<\/kbd><\/summary>\s*<p>Inside<\/p>\s*<\/details>\s*<p>After<\/p>$/);
  });

  it('numbers footnotes and links them both ways, by numbers the page set', () => {
    const page = drawn(`<p>Text<sup class="sidelit-note-ref ProseMirror-widget" data-sidelit-note-ref="1">1</sup><sup class="sidelit-note-source">a</sup> again<sup class="sidelit-note-ref" data-sidelit-note-ref="1">1</sup></p>
      <dl class="sidelit-note" data-sidelit-note="1"><dt>a</dt><dd><span class="sidelit-note-number"><span>1</span><span class="sidelit-note-back" data-sidelit-note-back="1"></span></span><p>Note</p></dd></dl>
      <sup class="sidelit-note-ref" data-sidelit-note-ref="1&quot; onclick=&quot;x">1</sup>`);
    const html = built(page);
    expect(html).toContain('<sup class="sidelit-note-ref"><a href="#sidelit-note-1" id="sidelit-ref-1">1</a></sup> again<sup class="sidelit-note-ref"><a href="#sidelit-note-1">1</a></sup>');
    expect(html).toContain('<dl class="sidelit-note sidelit-numbered" id="sidelit-note-1"><dd><span class="sidelit-note-number">1<a class="sidelit-note-back" href="#sidelit-ref-1" aria-label="Back to the text">↩</a></span><p>Note</p></dd></dl>');
    expect(html).not.toContain('onclick');
  });

  it('keeps an image only as a data: URL of a kind Sidelit reads, an SVG among them; any other reads as its description', () => {
    const svg = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
    const page = drawn(`<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="png" width="12" height="9"> <img src="${svg}" alt="svg">
      <img alt="web (image unavailable or outside allowed folders)"> <img src="https://a.invalid/x.png" alt="remote"> <img src="data:text/html;base64,PHNjcmlwdD4=" alt="html">
      <span class="remote-image">Image on arthur: chart</span></p>`);
    const html = built(page);
    expect(html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="png" width="12" height="9">');
    expect(html).toContain(`<img src="${svg}" alt="svg">`);
    for (const words of ['web (image unavailable or outside allowed folders)', 'remote', 'html', 'Image on arthur: chart'])
      expect(html).toContain(`<span class="sidelit-image-missing">${words}</span>`);
    expect(html).not.toContain('<svg');
    expect(inert(file(page)!)).toEqual([]);
  });

  it('keeps links to the web and to places in the page, and reads any other as its words', () => {
    const page = drawn(`<h2 id="here">Here</h2><p><a href="https://example.com/x">web</a> <a href="mailto:a@example.com">mail</a> <a href="plan.md">file</a>
      <a href="#here">here</a> <a href="#nowhere">nowhere</a> <a href="javascript:alert(1)">js</a> <a data-sidelit-href="https://example.com/y" role="link">drawn</a>
      <a data-sidelit-href="javascript:alert(1)">drawn js</a></p>`);
    const html = built(page);
    expect(html).toContain('<a href="https://example.com/x" rel="noreferrer noopener">web</a>');
    expect(html).toContain('<a href="mailto:a@example.com" rel="noreferrer noopener">mail</a>');
    expect(html).toContain('<a href="#here">here</a>');
    expect(html).toContain('<a href="https://example.com/y" rel="noreferrer noopener">drawn</a>');
    for (const words of ['file', 'nowhere', 'js', 'drawn js']) expect(html).toContain(`<span>${words}</span>`);
    expect(html).not.toContain('javascript');
  });
});

describe('hostile HTML exports inert', () => {
  // The worst case: the hostile markup itself in the drawn page, as if drawing had let it through.
  for (const [name, source] of UNSAFE_HTML) {
    it(name, () => {
      const page = drawn(source);
      const html = built(page);
      expect(inert(html), html.slice(0, 300)).toEqual([]);
      const whole = file(page);
      expect(whole).toBeDefined();
      expect(inert(whole!)).toEqual([]);
      expect(whole).not.toMatch(/__pwned|attacker\.invalid\/(?!page)/);
    });
  }
  it('inline pieces', () => {
    for (const source of UNSAFE_INLINE) expect(inert(file(drawn(`<p>${source}</p>`))!)).toEqual([]);
  });
  it('the whole hostile document at once', () => {
    expect(inert(file(drawn(UNSAFE_DOCUMENT))!)).toEqual([]);
  });

  it('refuses when what comes back from the sanitizer is off the tables, rather than writing part of it', () => {
    // happy-dom's DOMPurify passes these through; the check after it refuses each.
    for (const source of ['<script>window.__pwned=1</script>', '<p onclick="x">a</p>', '<a href="javascript:x">a</a>', '<img src="https://a.invalid/x.png">',
      '<p style="background:url(https://a.invalid/x)">a</p>', '<svg><image href="https://a.invalid/x.png"/></svg>', '<svg><foreignObject><p>x</p></foreignObject></svg>',
      '<svg><use href="#a"/></svg>', '<svg><path fill="url(https://a.invalid/x#a)"/></svg>', '<svg><a href="https://a.invalid/">x</a></svg>', '<iframe></iframe>',
      '<meta http-equiv="refresh" content="0;url=https://a.invalid/">', '<base href="https://a.invalid/">', '<form action="https://a.invalid/"></form>',
      '<math><mi>x</mi></math>', '<p data-x="1">a</p>', '<!-- c --><p>a</p>', '<img src="data:image/png;base64,AAAA" srcset="https://a.invalid/x 2x">'])
    {
      expect(checkExport(drawn(source)), source).toBe(false);
      const out = sanitizeExport(source);
      if (out) expect(inert(serialize(out)), source).toEqual([]);
    }
    expect(checkExport(drawn('<p class="a b">x</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">'))).toBe(true);
  });
});

describe('Pele and KaTeX keep their drawing', () => {
  const DIAGRAMS = [
    'flowchart LR\n  A[Client] --> B{In cache?}\n  B -->|yes| C[Return cached]\n  B -->|no| D[(Database)]\n  style A fill:#f9f,stroke:#333',
    'sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi\n  Note over Alice,Bob: a note',
    'classDiagram\n  Animal <|-- Dog\n  class Animal { +String name }',
    'stateDiagram-v2\n  [*] --> Still\n  Still --> [*]',
    'erDiagram\n  CUSTOMER ||--o{ ORDER : places',
    'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
    'gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task :a1, 2024-01-01, 30d',
    'sankey-beta\nA,B,10\nB,C,5',
    'mindmap\n  root((map))\n    One\n    Two',
  ];
  it('copies every element of each diagram through the SVG tables', () => {
    for (const source of DIAGRAMS) {
      const svg = new DOMParser().parseFromString(render(source, { links: false, images: false, idPrefix: 'x' }).svg, 'text/html').querySelector('svg')!;
      const html = built(drawn('<div class="milkdown-code-block"></div>'), [{ text: source, diagram: { svg } }]);
      const copy = new DOMParser().parseFromString(html, 'text/html').querySelector('figure.sidelit-diagram > svg')!;
      expect(copy, source).not.toBeNull();
      expect(copy.querySelectorAll('*').length, source).toBe(svg.querySelectorAll('*').length);
      expect(copy.getAttribute('style'), source).toBe(svg.getAttribute('style'));
      expect(checkExport(buildPage(drawn('<div class="milkdown-code-block"></div>'), { code: [{ text: source, diagram: { svg } }] }, fresh())), source).toBe(true);
    }
  });
  it('shows the sentence and the source when a diagram is not drawn', () => {
    const html = built(drawn('<div class="milkdown-code-block"></div>'), [{ text: 'graph', diagram: { status: 'This diagram is too large to draw.' } }]);
    expect(html).toBe('<figure class="sidelit-diagram"><p class="sidelit-diagram-status">This diagram is too large to draw.</p></figure><pre class="sidelit-code"><code>graph</code></pre>');
  });
  it('copies KaTeX\'s spans and styles, and the SVG it draws symbols with', () => {
    for (const source of ['\\sqrt{\\frac{1}{n}\\sum_{i=1}^n (x_i-\\mu)^2}', 'E[t] = h \\cdot t_{hit}', '\\color{red}{x} \\overrightarrow{AB} \\mathbb{R} \\mathcal{L}', '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}']) {
      const math = katex.renderToString(source, { displayMode: true, throwOnError: false, trust: false, output: 'html' });
      const page = drawn(`<div class="math-drawn math-display">${math}</div>`);
      const before = page.querySelectorAll('.math-drawn *').length;
      const html = built(page);
      const copy = new DOMParser().parseFromString(html, 'text/html');
      expect(copy.querySelectorAll('.math-drawn *').length, source).toBe(before);
      expect(checkExport(buildPage(page, { code: [] }, fresh())), source).toBe(true);
    }
  });
});

describe('the file', () => {
  it('begins with the policy, exactly as export_html in service.rs requires before it writes anything', () => {
    const rust = readFileSync('src-tauri/src/service.rs', 'utf8');
    const literal = /pub const EXPORT_PREFIX: &str =\s*"((?:[^"\\]|\\.)*)";/.exec(rust)![1];
    const prefix = literal.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
    expect(prefix).toContain(EXPORT_CSP);
    expect(exportFile('<p>x</p>', 'Page', STYLE, '#f4f5fb').startsWith(prefix)).toBe(true);
  });
  it('carries a policy that allows only inline style and data: images and fonts, and an escaped title', () => {
    const html = exportFile('<p>x</p>', '</title><script>alert(1)</script>', STYLE, '#f4f5fb');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">`);
    expect(EXPORT_CSP).toMatch(/^default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:/);
    expect(html).toContain('<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>');
    expect(inert(html)).toEqual([]);
  });
  it('has its fonts inside it and refers to no other file', () => {
    for (const style of [exportStyle(false), exportStyle(null), exportStyle(new Set(['KaTeX_Main']))]) {
      const urls = [...style.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]);
      expect(urls.length).toBeGreaterThanOrEqual(3);
      for (const url of urls) expect(url).toMatch(/^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/);
      expect(style).not.toMatch(/@import/);
    }
    expect(katexStyle(new Set(['KaTeX_Main'])).match(/@font-face/g)).toHaveLength(4);
    expect(katexStyle(null).match(/@font-face/g)).toHaveLength(20);
  });
});
