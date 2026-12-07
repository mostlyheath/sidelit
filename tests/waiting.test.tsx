// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { Waiting } from '../src/marks';

const shell = readFileSync('src/style.css', 'utf8');
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });

describe('waiting', () => {
  it('is the running mark once and a word, announced as a status', async () => {
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<div className="loading"><Waiting word="Loading source editor…" /></div>));
    const line = host.querySelector('[role="status"]')!;
    expect(line.textContent).toBe('Loading source editor…');
    expect(line.querySelectorAll('.mark')).toHaveLength(1);
    expect(line.querySelector('.mark')!.classList.contains('mark-running')).toBe(true);
    expect(line.querySelector('.mark')!.getAttribute('aria-hidden')).toBe('true');
  });
  it('adds no second status inside one that already announces', async () => {
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<div role="status"><Waiting word="Searching…" live={false} /></div>));
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(host.querySelectorAll('.mark')).toHaveLength(1);
  });
  it('is not centred in a pane, and the status line keeps its height', () => {
    const rule = (selector: string) => shell.match(new RegExp(`\\n${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))![1];
    expect(rule('.loading')).not.toMatch(/place-items|justify-content|align-items/);
    expect(rule('.quick-open .search-status')).toMatch(/min-height:\s*1lh/);
  });
});
