// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import Btn, { isOff } from '../src/Btn';
import { BY_ID, glyphs, matches } from '../src/shortcuts';
import { stepIndex } from '../src/stepping';
import { readApplies } from '../src/mode-switch';
import { buttonMark } from '../src/requests';

describe('a shortcut does only what its button does', () => {
  it.each(["darwin", "windows", "linux"] as const)("labels the same Find and Save bindings on %s", platform => {
    const mac = platform === "darwin";
    for (const [id, label] of [["find", mac ? "⌘F" : "Ctrl+F"], ["find-prev", mac ? "⇧⌘G" : "Ctrl+Shift+G"],
      ["save", mac ? "⌘S" : "Ctrl+S"], ["change-prev", mac ? "⇧F8" : "Shift+F8"],
      ["machines", mac ? "⌃M" : "Ctrl+M"]]) {
      const key = BY_ID.get(id)!.keys[0];
      expect(glyphs(key, platform)).toBe(label);
      expect(matches(key, { key: key.key, ctrlKey: (!mac && !!key.cmd) || !!key.control, metaKey: mac && !!key.cmd,
        altKey: false, shiftKey: !!key.shift })).toBe(true);
    }
  });

  it('lists both directions under Go with the Xcode keys', () => {
    for (const [id, key] of [['back', '⌃⌘←'], ['forward', '⌃⌘→']]) {
      const action = BY_ID.get(id)!;
      expect(action.menu).toBe('Go');
      expect(glyphs(action.keys[0])).toBe(key);
    }
  });
  it('steps nowhere when there is no other match or change, and wraps otherwise', () => {
    expect(stepIndex(0, 1, 1)).toBeUndefined();
    expect(stepIndex(0, 1, 1, 1)).toBe(0);
    expect(stepIndex(0, -1, 1, 1)).toBe(0);
    expect(stepIndex(0, 1, 0, 1)).toBeUndefined();
    expect(stepIndex(0, -1, 1)).toBeUndefined();
    expect(stepIndex(0, 1, 0)).toBeUndefined();
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
  });
  it('treats Read as unchanged when the fidelity gate keeps the file in Source', () => {
    expect(readApplies('source')).toBe(false);
    expect(readApplies('rendered')).toBe(true);
  });
  it('recognizes a click on a control that is off, so a menu stays open', () => {
    const host = document.createElement('div');
    host.innerHTML = '<button aria-disabled="true"><span>Save As</span></button><button>New</button>';
    expect(isOff(host.querySelector('span'))).toBe(true);
    expect(isOff(host.querySelectorAll('button')[1])).toBe(false);
    expect(typeof Btn).toBe('function');
  });
});

describe('the Request button names the request it opens', () => {
  const failed = { context: { id: 'a' }, error: 'Pi was not started', sending: false } as any;
  it('shows nothing for a draft-less button even when history holds a failure', () => {
    expect(buttonMark(undefined, false)).toBeUndefined();
  });
  it('shows the draft in hand, not an older failure', () => {
    expect(buttonMark(undefined, true)).toBe('draft');
  });
  it('shows the state of a request that was sent', () => {
    expect(buttonMark({ ...failed, error: '' , ack: { status: 'accepted' } }, false)).toBe('waiting');
  });
});
