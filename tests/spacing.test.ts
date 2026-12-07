import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Gaps, padding, and margins sit on one scale (DESIGN.md, Layout). 2 and 6 are for the inside of a control;
// this test allows them everywhere.
const SCALE = new Set([0, 2, 4, 6, 8, 12, 16, 24, 32]);

// Rules that are not chrome. Keep this narrow.
const EXEMPT: [RegExp, string][] = [
  [/(^|[\s>,(])\.empty\b/, 'welcome page, owned by SID-68'],
  [/(^|[\s>,(])\.cli-hint\b/, 'welcome page, owned by SID-68'],
  [/\.rich-editor\b|\.milkdown\b|\.ProseMirror\b|\.milkdown-host\b/, "the rendered Markdown page: page padding, gutters, and block margins belong to the reading text"],
  [/\.monaco-editor\b|\.source-editor\b/, "Monaco's own content layout"],
];

function rules(css: string) {
  const out: { selector: string; body: string }[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (text: string) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
      const head = text.slice(i, open).trim();
      const inner = text.slice(open + 1, j - 1);
      if (head.startsWith('@media') || head.startsWith('@supports') || head.startsWith('@layer')) walk(inner);
      else if (!head.startsWith('@')) out.push({ selector: head, body: inner });
      i = j;
    }
  };
  walk(clean);
  return out;
}

describe('spacing scale', () => {
  const css = readFileSync('src/style.css', 'utf8');
  const tokens = new Map<string, number>();
  for (const m of css.matchAll(/(--space-\d+)\s*:\s*(\d+)px/g)) tokens.set(m[1], Number(m[2]));

  it('puts every --space token on the scale', () => {
    expect(tokens.size).toBeGreaterThanOrEqual(6);
    for (const [name, value] of tokens) expect(SCALE.has(value), `${name}: ${value}px`).toBe(true);
  });

  it('keeps chrome gaps, padding, and margins on the scale', () => {
    const bad: string[] = [];
    for (const { selector, body } of rules(css)) {
      if (EXEMPT.some(([pattern]) => pattern.test(selector))) continue;
      for (const m of body.matchAll(/(?:^|[;\s])((?:row-|column-)?gap|padding[\w-]*|margin[\w-]*)\s*:\s*([^;]+)/g)) {
        const value = m[2].trim();
        if (/\(/.test(value.replace(/var\(--space-\d+\)/g, ''))) continue;
        for (const token of value.split(/\s+/)) {
          const space = /^var\(--space-(\d+)\)$/.exec(token);
          if (space) {
            const resolved = tokens.get(`--space-${space[1]}`);
            if (resolved === undefined || !SCALE.has(resolved)) bad.push(`${selector} { ${m[1]}: ${token} }`);
            continue;
          }
          const px = /^(-?\d*\.?\d+)px$/.exec(token);
          if (px && Number(px[1]) > 0 && !SCALE.has(Number(px[1]))) bad.push(`${selector} { ${m[1]}: ${value} }`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});
