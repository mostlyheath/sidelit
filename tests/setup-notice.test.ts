import { describe, expect, it } from 'vitest';
import type { AgentSetup, HookState, PlaceState } from '../src/api';
import { noticeWords, readNoticeSeen, readWelcomeOffered, writeNoticeSeen, writeWelcomeOffered, SETUP_NOTICE_KEY } from '../src/setup-notice';
import { statusBar } from '../src/frame';
import { allShown } from '../src/shown';

const setup = (states: Partial<Record<'pi' | 'skill' | 'claude', PlaceState>>, version = '0.13.0', hook: HookState = 'missing'): AgentSetup => ({
  version, claude: 'claude' in states, folder: { path: '~/.pi/agent', from: 'default', missing: null },
  hook: { path: '~/.claude/settings.json', state: hook, reason: null, outcome: null, error: null, refused: null },
  requests: { path: '~/.claude/settings.json', state: 'missing', reason: null, outcome: null, error: null, refused: null },
  places: Object.entries(states).map(([id, state]) => ({ id: id as 'pi', path: '', state: state!, outcome: null, error: null })),
});
const store = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }; };

describe('the notice after an update', () => {
  it('speaks only of what is from an older Sidelit, and not of what is missing or yours', () => {
    expect(noticeWords(setup({ pi: 'older', skill: 'current' }), null)).toBe('The Pi extension is from an older Sidelit.');
    expect(noticeWords(setup({ pi: 'current', skill: 'older', claude: 'older' }), null)).toBe('The agent skill is from an older Sidelit.');
    expect(noticeWords(setup({ pi: 'older', skill: 'older' }), null)).toBe('The Pi extension and agent skill are from an older Sidelit.');
    expect(noticeWords(setup({ pi: 'missing', skill: 'yours' }), null)).toBeUndefined();
    expect(noticeWords(undefined, null)).toBeUndefined();
  });
  it('speaks of a plan hook the person turned on whose Sidelit is gone, never of another copy\'s or one that is off', () => {
    expect(noticeWords(setup({ pi: 'current' }, '0.13.0', 'broken'), null)).toBe("Claude Code's plan hook runs a copy of Sidelit that is gone.");
    expect(noticeWords(setup({ pi: 'older' }, '0.13.0', 'broken'), null)).toBe("The Pi extension is from an older Sidelit. Claude Code's plan hook runs a copy of Sidelit that is gone.");
    expect(noticeWords(setup({ pi: 'current' }, '0.13.0', 'another'), null)).toBeUndefined();
    expect(noticeWords(setup({ pi: 'older' }, '0.13.0', 'another'), null)).toBe("The Pi extension is from an older Sidelit.");
    for (const state of ['missing', 'current', 'taken', 'unreadable', 'noClaude'] as const) {
      expect(noticeWords(setup({ pi: 'current' }, '0.13.0', state), null)).toBeUndefined();
    }
  });
  it('is said once per version', () => {
    const s = store();
    expect(readNoticeSeen(s)).toBeNull();
    writeNoticeSeen('0.13.0', s);
    expect(noticeWords(setup({ pi: 'older' }), readNoticeSeen(s))).toBeUndefined();
    expect(noticeWords(setup({ pi: 'older' }, '0.14.0'), readNoticeSeen(s))).toBeTruthy();
  });
  it('reads nothing oversized, and survives a store that throws', () => {
    const s = store();
    s.setItem(SETUP_NOTICE_KEY, 'x'.repeat(65));
    expect(readNoticeSeen(s)).toBeNull();
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(readNoticeSeen(broken)).toBeNull();
    expect(readWelcomeOffered(broken)).toBe(false);
    expect(() => writeNoticeSeen('1', broken)).not.toThrow();
  });
  it('brings the footer even with no document open', () => {
    const none = allShown(false);
    expect(statusBar({ doc: false, serverUrl: false, notice: '', update: false, setup: true, notes: 0, crlf: false }, none).visible).toBe(true);
    expect(statusBar({ doc: false, serverUrl: false, notice: '', update: false, setup: false, notes: 0, crlf: false }, none).visible).toBe(false);
  });
});

describe('the first-run offer', () => {
  it('goes for good once used or dismissed', () => {
    const s = store();
    expect(readWelcomeOffered(s)).toBe(false);
    writeWelcomeOffered(s);
    expect(readWelcomeOffered(s)).toBe(true);
  });
});
