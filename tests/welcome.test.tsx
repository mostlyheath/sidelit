// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Welcome from '../src/Welcome';

vi.mock('../src/api', () => ({ api: { choose: vi.fn(async () => {}) } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });

describe('the welcome page', () => {
  it('says one sentence and has one primary button among its three', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<Welcome report={vi.fn()} onNew={vi.fn()} dark={false} />));
    expect(document.querySelector('.empty h1')!.textContent).toBe('Open a Markdown, PDF, HTML, or MDX document.');
    expect(document.querySelectorAll('.empty p')).toHaveLength(0);
    const buttons = [...document.querySelectorAll('.empty button')];
    expect(buttons.map(b => b.textContent)).toEqual(['Open a document', 'Open Folder…', 'New Markdown file']);
    expect(buttons.filter(b => b.classList.contains('primary')).map(b => b.textContent)).toEqual(['Open a document']);
  });
  it('uses only the four text sizes, and no letter spacing of its own', () => {
    const css = readFileSync('src/style.css', 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /\.(empty|cli-hint)\b/.test(selector));
    expect(rules.length).toBeGreaterThan(3);
    for (const [, selector, body] of rules) {
      for (const [, size] of body.matchAll(/font-size:\s*([^;]+);/g)) expect(size.trim(), selector.trim()).toMatch(/^var\(--text-(title|row|label|small)\)$/);
      expect(body, selector.trim()).not.toMatch(/letter-spacing/);
    }
  });
});
