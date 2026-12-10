import { describe, expect, it } from 'vitest';
import type { AgentTarget } from '../src/api';
import { CLAUDE_MARKERS, chooseTarget, hasClaudeMarkers, nextTarget, sameProject, targetBlocked } from '../src/agent-targets';

const session = (id: string, projectRoot: string, connected = true): AgentTarget => ({ id, label: id, projectRoot, connected, busy: false });

describe("Claude Code's own markers", () => {
  it('are found in any case of ASCII letters, as Rust finds them, and nothing else is', () => {
    for (const marker of CLAUDE_MARKERS) {
      expect(hasClaudeMarkers(`text ${marker}> more`)).toBe(true);
      expect(hasClaudeMarkers(`text ${marker.toUpperCase()}>`)).toBe(true);
    }
    expect(hasClaudeMarkers('<System-Reminder>')).toBe(true);
    expect(hasClaudeMarkers('a <system reminder> and </task notification>')).toBe(false);
    // The Kelvin sign lowercases to k outside ASCII; Rust does not take it for one, so neither does the window.
    expect(hasClaudeMarkers('<tas\u212a-notification>')).toBe(false);
  });
  it('are read as loosely as Rust reads them', () => {
    for (const text of ['< system-reminder>', '</ system-reminder>', '<\t/\n task-notification>', '<system_reminder>', '</TASK_NOTIFICATION>',
      '\uff1csystem-reminder\uff1e', '\uff1c\uff0ftask-notification\uff1e', '<\u3000system-reminder>', '<sys\u0001tem-reminder>']) {
      expect(hasClaudeMarkers(text), JSON.stringify(text)).toBe(true);
    }
    expect(hasClaudeMarkers('a < b and system-reminder')).toBe(false);
    // U+FEFF is white space to JavaScript but not to Rust.
    expect(hasClaudeMarkers('<\ufeffsystem-reminder>')).toBe(false);
  });
});

describe('which session is preselected', () => {
  it('takes the single connected session for the same project', () => {
    expect(chooseTarget([session('a', '/repo')], '', '/repo')).toBe('a');
    expect(chooseTarget([session('a', '/repo/sub')], '', '/repo')).toBe('a');
    expect(chooseTarget([session('a', '/repo'), session('b', '/repo')], '', '/repo')).toBe('');
    expect(chooseTarget([session('a', '/repo', false)], '', '/repo')).toBe('');
  });
  it('takes nothing for a note or request with no project, even with one unrelated session connected', () => {
    expect(chooseTarget([session('other', '/other-project')], '', undefined)).toBe('');
    expect(chooseTarget([session('other', '/other-project')], '', '')).toBe('');
  });
  it('takes nothing when the only connected session belongs to another project', () => {
    expect(chooseTarget([session('other', '/other-project')], '', '/repo')).toBe('');
    expect(sameProject('/repo', '/repo-two')).toBe(false);
  });
  it('keeps a remembered session that is still connected', () => {
    expect(chooseTarget([session('a', '/repo'), session('b', '/repo')], 'b', '/repo')).toBe('b');
    expect(chooseTarget([session('a', '/repo'), session('b', '/repo', false)], 'b', '/repo')).toBe('a');
  });
});

describe('a choice the person made', () => {
  it('is never replaced when their session disconnects and another is the only one left', () => {
    const left = [session('b', '/repo')];
    expect(nextTarget('a', true, left, '', '/repo')).toBe('a');
    expect(nextTarget('', true, left, '', '/repo')).toBe('');
    expect(nextTarget('', false, left, '', '/repo')).toBe('b');
  });
  it('leaves Send off, with the reason, until they choose again', () => {
    expect(targetBlocked('a', undefined)).toMatch(/no longer connected/);
    expect(targetBlocked('', undefined)).toBe('Choose a connected session first');
    expect(targetBlocked('a', session('a', '/repo', false))).toMatch(/needs setup/);
    expect(targetBlocked('a', session('a', '/repo'))).toBeUndefined();
  });
});
