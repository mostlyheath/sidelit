// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import * as runtime from 'react/jsx-runtime';
import { describe, expect, it } from 'vitest';
import { render } from 'pele';
import { PreviewCodeBlock } from '../src/preview-mermaid';
import { compileStandaloneMdx } from '../src/mdx';
import { EXPAND_CLASS, renderDiagramPreview, renderMermaidBlock } from '../src/mermaid-block';
import { MAX_GROUP_DEPTH, TOO_LARGE, groupDepth, mermaidOptions, tooLarge } from '../src/mermaid-options';
import { nestedGroups, nestedStates } from '../bench/diagrams';
import guide from '../docs/user-guide.md?raw';

async function content(source: string) {
  const code = await compileStandaloneMdx(source);
  return new Function(code)(runtime).default;
}

describe('Mermaid preview', () => {
  it('renders the user guide review workflow within the shipped limits', () => {
    const diagrams = [...guide.matchAll(/^```mermaid\r?\n([\s\S]*?)^```/gm)];
    expect(diagrams).toHaveLength(1);
    const result = render(diagrams[0][1], mermaidOptions);
    expect(result.type).toBe('sequence');
    expect(result.svg).toContain('Pi in Rex');
  });
  it('renders flowcharts and sequence diagrams with no active links, images, or HTML', () => {
    for (const source of [
      'flowchart LR\n A[Read] --> B[Review]\n click A "https://example.com"',
      'sequenceDiagram\n Alice->>Bob: Review the draft',
      'flowchart LR\n A["<img src=x onerror=alert(1)>"] --> B',
      'flowchart LR\n A@{ img: "https://example.com/image.png", label: "Image" }',
      '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\n A --> B\n click A "javascript:alert(1)"',
    ]) {
      const result = render(source, { ...mermaidOptions, idPrefix: 'test-diagram' });
      const svg = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
      expect(svg.querySelector('svg')).not.toBeNull();
      expect(svg.querySelector('a,image,script,foreignObject')).toBeNull();
      expect([...svg.querySelectorAll('*')].flatMap(node => [...node.attributes]).some(attr => /^on/i.test(attr.name))).toBe(false);
      expect(result.links).toEqual([]);
    }
  });
  it('bounds source, output, and graph edges', () => {
    expect(() => render('flowchart LR\n' + ' '.repeat(20_000), mermaidOptions)).toThrow(/limit/i);
    expect(() => render('flowchart LR\n' + Array.from({ length: 501 }, (_, i) => `A${i} --> A${i + 1}`).join('\n'), mermaidOptions)).toThrow(/limit|edges/i);
    expect(() => render('flowchart LR\n A --> B', { ...mermaidOptions, outputLimit: 1 })).toThrow(/limit/i);
  });
  it('offers Expand after a drawing, and never beside a sentence shown in a drawing\'s place', async () => {
    const draw = (language: string, source: string) => new Promise<string | null>(resolve => { if (renderDiagramPreview(language, source, resolve) === null) resolve(null); });
    const drawn = await draw('mermaid', 'flowchart LR\n A --> B');
    expect(drawn).toMatch(new RegExp(`^<div class="sidelit-diagram-drawn"><svg[\\s\\S]*</svg><button type="button" class="${EXPAND_CLASS}"[^>]*>Expand</button></div>$`));
    // The button is fixed words after the drawing: a label cannot write one, or anything else, outside the SVG.
    const hostile = await draw('mermaid', `flowchart LR\n A["</svg><button class='${EXPAND_CLASS}'>x</button>"] --> B`);
    expect(hostile!.match(/<button/g)).toHaveLength(1);
    expect(hostile!.indexOf('<button')).toBe(hostile!.lastIndexOf('</svg>') + '</svg>'.length);
    for (const source of ['not a diagram', 'flowchart LR\n' + ' '.repeat(20_001)]) {
      const sentence = await draw('mermaid', source);
      expect(sentence).toMatch(/^<p role="status">/);
      expect(sentence).not.toContain('button');
    }
    expect(await draw('js', 'let a = 1')).toBeNull();
    // Export and Print draw through the plain function, which has no button.
    expect(await new Promise<string | null>(resolve => { renderMermaidBlock('mermaid', 'flowchart LR\n A --> B', resolve); })).not.toContain('button');
  });
  it('counts how deeply groups nest, and nothing else', () => {
    expect(groupDepth(nestedGroups(MAX_GROUP_DEPTH, 10))).toBe(MAX_GROUP_DEPTH);
    expect(groupDepth(nestedStates(MAX_GROUP_DEPTH + 1, 10))).toBe(MAX_GROUP_DEPTH + 1);
    // A decision node, an init directive, a block diagram's header, and class bodies one after another.
    expect(groupDepth('%%{init: {"theme":"dark"}}%%\nflowchart LR\n A{Ready?} --> B{"Yes"}')).toBe(0);
    expect(groupDepth('block-beta\n columns 2\n block:outer\n  a b\n end')).toBe(1);
    expect(groupDepth('classDiagram\nclass A {\n +x int\n}\nclass B {\n +y int\n}')).toBe(1);
    expect(groupDepth('flowchart TD\nsubgraph one\n subgraph two\n A --> B\n end\nend\nsubgraph three\n C\nend')).toBe(2);
  });
  it('reads statements as Pele does, and counts less rather than more when unsure', async () => {
    const deep = MAX_GROUP_DEPTH + 1;
    const draw = (source: string) => new Promise<string | null>(resolve => { renderMermaidBlock('mermaid', source, resolve); });
    // Statements separated by semicolons.
    const semicolons = 'flowchart TD;' + Array.from({ length: deep }, (_, i) => `subgraph g${i};`).join('') + 'a-->b;' + 'end;'.repeat(deep);
    expect(groupDepth(semicolons)).toBe(deep);
    // A comment after an opening brace.
    const commented = 'stateDiagram-v2\n' + Array.from({ length: deep }, (_, i) => `state S${i} { %% opens ${i}`).join('\n') + '\nx --> y\n' + '}\n'.repeat(deep);
    expect(groupDepth(commented)).toBe(deep);
    for (const source of [semicolons, commented]) {
      expect(render(source, mermaidOptions).svg).toContain('<svg');
      expect(await draw(source)).toBe(`<p role="status">${TOO_LARGE}</p>`);
    }
    // Groups side by side, each closed with `end;`, are one deep, and drawn.
    const siblings = 'flowchart TD\n' + Array.from({ length: deep }, (_, i) => `subgraph g${i}\n a${i} --> b${i}\nend;`).join('\n');
    expect(groupDepth(siblings)).toBe(1);
    expect(await draw(siblings)).toContain('<svg');
    // Words in a label are not statements, and a group never closed is not counted (Pele refuses it anyway).
    expect(groupDepth('flowchart TD\nA["x; subgraph y {"] --> B\nC["end"] --> D')).toBe(0);
    expect(groupDepth('flowchart TD\n' + 'subgraph g\n'.repeat(12) + 'a --> b')).toBe(0);
    expect(groupDepth('flowchart TD\nsubgraph a\n x\nend\nend\n}\n')).toBe(1);
  });
  it('draws the largest diagram within the limit and shows only a sentence past it, without drawing', async () => {
    const draw = (source: string) => new Promise<string | null>(resolve => { renderMermaidBlock('mermaid', source, resolve); });
    const largest = [nestedGroups(MAX_GROUP_DEPTH, 500 - MAX_GROUP_DEPTH), nestedStates(MAX_GROUP_DEPTH, 500 - MAX_GROUP_DEPTH)];
    for (const source of largest) {
      expect(tooLarge(source)).toBe(false);
      expect(await draw(source)).toContain('<svg');
    }
    const past = [
      nestedGroups(MAX_GROUP_DEPTH + 1, 10), nestedStates(MAX_GROUP_DEPTH + 1, 10),
      // Pele's own bounds, checked as it parses: length and edges.
      'flowchart LR\n' + Array.from({ length: 501 }, (_, i) => `A${i} --> A${i + 1}`).join('\n'),
      'flowchart LR\n A --> B\n' + '%% padding\n'.repeat(2000),
    ];
    for (const source of past) expect(await draw(source)).toBe(`<p role="status">${TOO_LARGE}</p>`);
    expect(await draw('flowchart LR\n A -->')).toContain('Diagram unavailable');
  });
  it('shows the source and one sentence for a diagram past the limit in MDX, and draws nothing', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    try {
      const source = nestedGroups(MAX_GROUP_DEPTH + 1, 4);
      const Content = await content('Before\n\n```mermaid\n' + source + '\n```\n\nAfter');
      await act(async () => root.render(createElement(Content, { components: { pre: PreviewCodeBlock } })));
      expect(container.querySelector('[role="status"]')!.textContent).toBe(TOO_LARGE);
      expect(container.querySelector('svg')).toBeNull();
      expect(container.querySelector<HTMLDetailsElement>('details')!.open).toBe(true);
      expect(container.querySelector('pre code')!.textContent!.trimEnd()).toBe(source);
      expect(container.textContent).toContain('After');
    } finally { await act(async () => root.unmount()); container.remove(); }
  });
  it('keeps other code blocks unchanged in MDX', async () => {
    const Content = await content('# Plan\n\n```js\nconst x = 1;\n```\n\n```mermaid\nflowchart LR\n A-->B\n```');
    const html = renderToStaticMarkup(createElement(Content, { components: { pre: PreviewCodeBlock } }));
    expect(html).toContain('tok-keyword');
    expect(html).toContain('Diagram source');
    expect(html).toContain('A--&gt;B');
  });
  it('keeps excess diagrams as visible source', async () => {
    const Content = await content(Array(33).fill('```mermaid\nflowchart LR\n A-->B\n```').join('\n\n'));
    const html = renderToStaticMarkup(createElement(Content, { components: { pre: PreviewCodeBlock } }));
    expect(html.match(/Only the first 32 diagrams/g)).toHaveLength(1);
    expect(html.match(/A--&gt;B/g)).toHaveLength(33);
  });
  it('shows invalid source without losing the surrounding prose or creating markup from the error', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    try {
      const Content = await content('# Before\n\n```mermaid\n<script>bad()</script>\n```\n\nAfter');
      await act(async () => root.render(createElement(Content, { components: { pre: PreviewCodeBlock } })));
      expect(container.textContent).toContain('Diagram unavailable');
      expect(container.textContent).toContain('<script>bad()</script>');
      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector<HTMLDetailsElement>('details:not(.message-details)')?.open).toBe(true);
      expect(container.textContent).toContain('Before');
      expect(container.textContent).toContain('After');
    } finally { await act(async () => root.unmount()); container.remove(); }
  });
  it('draws Mermaid blocks in the rich editor and leaves other languages alone', async () => {
    expect(renderMermaidBlock('js', 'const x = 1', () => { throw Error('unexpected'); })).toBeNull();
    const draw = (source: string) => new Promise<string | null>(resolve => { expect(renderMermaidBlock('mermaid', source, resolve)).toBeUndefined(); });
    const [first, second] = await Promise.all([draw('flowchart LR\n A --> B'), draw('flowchart LR\n A --> B')]);
    const ids = (svg: string | null) => [...new DOMParser().parseFromString(svg!, 'image/svg+xml').querySelectorAll('[id]')].map(node => node.id);
    expect(first).toContain('<svg');
    expect(ids(first).filter(id => ids(second).includes(id))).toEqual([]);
    const failed = await draw('<script>bad()</script>');
    expect(failed).toContain('Diagram unavailable');
    expect(failed).not.toContain('bad()');
  });
});
