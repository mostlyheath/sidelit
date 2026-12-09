// SID-101: Pi's sidelit_review tool runs `sidelit review` and tells the model the person's verdict, or that there was
// none, which is never approval.
import { describe, expect, it } from 'vitest';

// Loaded by name, as in pi-bridge.test.ts, so the type check does not need Pi's own types.
const extensionModule = '../extensions/pi-sidelit/index.ts';
const { reviewTool, reviewResult, reviewFrom, findSidelit, NO_VERDICT_WORDS } = await import(/* @vite-ignore */ extensionModule);

const APPROVED = '# Review: approved\n\nNo notes.\n';
const CHANGES = '# Review: changes requested\n\n> Step 2\n\nDo step 3 first.\n';
const line = (verdict: string, text: string) => JSON.stringify({ schemaVersion: 1, verdict, text }) + '\n';

describe('sidelit_review', () => {
  it('runs the review command once, with the file, who waits, and the signal', async () => {
    const calls: any[] = [];
    const signal = new AbortController().signal;
    const tool = reviewTool({ exec: async (...args: any[]) => { calls.push(args); return { stdout: line('changes', CHANGES), stderr: '', code: 0 }; } }, async () => '/usr/local/bin/sidelit');
    expect(tool.name).toBe('sidelit_review');
    expect(tool.parameters.required).toEqual(['path']);
    const result = await tool.execute('call', { path: '@plans/plan.md', label: 'auth refactor' }, signal, undefined, { cwd: '/work' });
    expect(calls).toEqual([['/usr/local/bin/sidelit', ['review', '--from', 'Pi: auth refactor', '--json', '--', '/work/plans/plan.md'], { signal, cwd: '/work', maxBuffer: 1024 * 1024 }]]);
    expect(result).toEqual({ content: [{ type: 'text', text: CHANGES }], details: { verdict: 'changes' } });
  });

  it('says the fixed words agents are told', () => {
    expect(NO_VERDICT_WORDS).toContain('no verdict is not approval; ask the person');
  });

  it('gives the verdict only for exit 0 with the documented line', () => {
    expect(reviewResult({ stdout: line('approved', APPROVED), stderr: '', code: 0 })).toEqual({ content: [{ type: 'text', text: APPROVED }], details: { verdict: 'approved' } });
    for (const stdout of ['', 'approved', line('approved', CHANGES), line('maybe', APPROVED), JSON.stringify({ schemaVersion: 2, verdict: 'approved', text: APPROVED })]) {
      const result = reviewResult({ stdout, stderr: '', code: 0 });
      expect(result.details.verdict).toBeNull();
      expect(result.content[0].text).toContain(NO_VERDICT_WORDS);
    }
  });

  it('says no verdict is not approval, with the command own sentence, when there is none', () => {
    const result = reviewResult({ stdout: '', stderr: 'sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead\n', code: 1 });
    expect(result.details.verdict).toBeNull();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe(`sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead. ${NO_VERDICT_WORDS}`);
    expect(reviewResult({ stdout: line('approved', APPROVED), stderr: '', code: 0 }, true).details.verdict).toBeNull();
    expect(reviewResult({ stdout: '', stderr: '', code: 143, killed: true }).content[0].text).toContain('stopped before the person gave a verdict');
    const invalid = reviewResult({ stdout: '', stderr: 'sidelit: only a .md or .markdown file can be reviewed\n', code: 2 });
    expect(invalid.isError).toBe(true);
    expect(invalid.details.verdict).toBeNull();
  });

  it('opens nothing and says so when there is no sidelit command', async () => {
    let ran = false;
    const tool = reviewTool({ exec: async () => { ran = true; return { stdout: '', stderr: '', code: 0 }; } }, async () => undefined);
    const result = await tool.execute('call', { path: 'plan.md' }, undefined, undefined, { cwd: '/work' });
    expect(ran).toBe(false);
    expect(result.content[0].text).toContain(NO_VERDICT_WORDS);
    expect((await tool.execute('call', { path: '' }, undefined, undefined, { cwd: '/w' })).isError).toBe(true);
  });

  it('finds sidelit on PATH, then in Applications, as the skill does', async () => {
    const found = (present: string[]) => findSidelit({ PATH: 'relative:/opt/bin:/usr/bin', HOME: '/Users/me' }, async (p: string) => present.includes(p));
    // The app and ~/.local/bin come before PATH.
    expect(await found(['/usr/bin/sidelit', '/Applications/Sidelit.app/Contents/MacOS/sidelit'])).toBe('/Applications/Sidelit.app/Contents/MacOS/sidelit');
    expect(await found(['/usr/bin/sidelit', '/Users/me/Applications/Sidelit.app/Contents/MacOS/sidelit'])).toBe('/Users/me/Applications/Sidelit.app/Contents/MacOS/sidelit');
    expect(await found(['/usr/bin/sidelit', '/Users/me/.local/bin/sidelit'])).toBe('/Users/me/.local/bin/sidelit');
    expect(await found(['/opt/bin/sidelit', '/usr/bin/sidelit'])).toBe('/opt/bin/sidelit');
    expect(await found(['relative/sidelit'])).toBeUndefined();
  });

  it('never takes a sidelit inside the project, on PATH or by a link', async () => {
    const env = { PATH: '/work/repo/bin:/work/repo/node_modules/.bin:/link/bin:/usr/bin', HOME: '/Users/me' };
    // /link/bin/sidelit leads into the project; /alias is the project by another name.
    const real = async (p: string) => p === '/link/bin/sidelit' ? '/work/repo/tools/sidelit' : p === '/alias' ? '/work/repo' : p;
    const all = ['/work/repo/bin/sidelit', '/work/repo/node_modules/.bin/sidelit', '/link/bin/sidelit', '/usr/bin/sidelit'];
    const find = (project?: string, present = all) => findSidelit(env, async (p: string) => present.includes(p), project, real);
    expect(await find('/work/repo')).toBe('/usr/bin/sidelit');
    expect(await find('/alias')).toBe('/usr/bin/sidelit');
    expect(await find('/work/repo', all.slice(0, 3))).toBeUndefined();
    // Without a project, PATH order as before.
    expect(await find(undefined)).toBe('/work/repo/bin/sidelit');
  });

  it('always takes the three install places, even when the project is the home folder or /', async () => {
    const env = { PATH: '/Users/me/bin:/usr/bin', HOME: '/Users/me' };
    const real = async (p: string) => p;
    for (const project of ['/Users/me', '/']) {
      for (const place of ['/Applications/Sidelit.app/Contents/MacOS/sidelit', '/Users/me/Applications/Sidelit.app/Contents/MacOS/sidelit', '/Users/me/.local/bin/sidelit']) {
        expect(await findSidelit(env, async (p: string) => p === place || p === '/usr/bin/sidelit', project, real)).toBe(place);
      }
      // Through PATH, inside the project is still skipped: with / as the project, nothing on PATH is taken.
      const onPath = await findSidelit(env, async (p: string) => p === '/Users/me/bin/sidelit' || p === '/usr/bin/sidelit', project, real);
      expect(onPath).toBe(project === '/' ? undefined : '/usr/bin/sidelit');
    }
  });

  it('looks for sidelit for the session\'s own folder', async () => {
    const asked: string[] = [];
    const tool = reviewTool({ exec: async () => ({ stdout: line('approved', APPROVED), stderr: '', code: 0 }) }, async (project: string) => { asked.push(project); return '/usr/bin/sidelit'; });
    await tool.execute('call', { path: 'plan.md' }, undefined, undefined, { cwd: '/work/repo' });
    expect(asked).toEqual(['/work/repo']);
  });

  it('takes output past 256 KiB as no verdict, whatever Pi\'s exec bounds', () => {
    const long = APPROVED + 'x'.repeat(256 * 1024);
    const result = reviewResult({ stdout: line('approved', long), stderr: '', code: 0 });
    expect(result.details.verdict).toBeNull();
    expect(result.content[0].text).toContain(NO_VERDICT_WORDS);
    // Just under the bound is still read.
    const near = APPROVED + 'x'.repeat(200 * 1024);
    expect(reviewResult({ stdout: line('approved', near), stderr: '', code: 0 }).details.verdict).toBe('approved');
  });

  it('names who waits within the command bounds, without control characters', () => {
    expect(reviewFrom(undefined)).toBe('Pi');
    expect(reviewFrom('  ')).toBe('Pi');
    expect(reviewFrom('a\u0007b‮c')).toBe('Pi: a b c');
    expect(Array.from(reviewFrom('x'.repeat(100))).length).toBe(40);
  });
});
