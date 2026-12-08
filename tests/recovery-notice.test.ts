import { describe, expect, it } from 'vitest';
import { RECOVERY_NOTICE_KEY, RECOVERY_NOTICE_WORDS, nextRecoveryNotice, readRecoveryNotice, writeRecoveryNotice } from '../src/recovery-notice';
import { statusBar } from '../src/frame';
import { allShown } from '../src/shown';

const store = () => { const map = new Map<string, string>(); return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }; };

describe('the notice that recovery is on by default', () => {
  it('is due the first time recovery is on without a choice, and only then', () => {
    expect(nextRecoveryNotice(null, { enabled: true, byDefault: true })).toBe('due');
    // Turned on by the person, or off: nothing to say.
    expect(nextRecoveryNotice(null, { enabled: true, byDefault: false })).toBeNull();
    expect(nextRecoveryNotice(null, { enabled: false, byDefault: false })).toBeNull();
    // Once due it stays due, though Rust no longer knows after the first checkpoint; once seen it is never said again.
    expect(nextRecoveryNotice('due', { enabled: true, byDefault: false })).toBe('due');
    expect(nextRecoveryNotice('seen', { enabled: true, byDefault: true })).toBe('seen');
  });
  it('keeps one bounded key and reads nothing else from it', () => {
    const s = store();
    expect(readRecoveryNotice(s)).toBeNull();
    writeRecoveryNotice('due', s);
    expect(readRecoveryNotice(s)).toBe('due');
    writeRecoveryNotice('seen', s);
    expect(readRecoveryNotice(s)).toBe('seen');
    expect([...s.map.keys()]).toEqual([RECOVERY_NOTICE_KEY]);
    s.setItem(RECOVERY_NOTICE_KEY, 'x'.repeat(100));
    expect(readRecoveryNotice(s)).toBeNull();
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readRecoveryNotice(throwing)).toBeNull();
    expect(() => writeRecoveryNotice('seen', throwing)).not.toThrow();
  });
  it('is one plain sentence', () => {
    expect(RECOVERY_NOTICE_WORDS.match(/[.!?]/g)).toHaveLength(1);
  });
  it('brings the footer with or without a document open', () => {
    const base = { doc: false, serverUrl: false, notice: '', update: false, notes: 0, crlf: false };
    expect(statusBar(base, allShown(false)).visible).toBe(false);
    expect(statusBar({ ...base, recovery: true }, allShown(false)).visible).toBe(true);
  });
});
