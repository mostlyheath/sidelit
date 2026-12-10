import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import current from '../extensions/preview-bridge/sidelit.js?raw';
// sidelit.js as 0.12 shipped it, copied in the commit that added tests/fixtures/compat. A project may keep that copy.
import shipped from './fixtures/compat/0.12/sidelit.js?raw';
import { BRIDGE_FORMAT, BRIDGE_WORDS, bridgeProblem } from '../src/bridge';

let frame: Window | undefined;
afterEach(async () => { await frame?.happyDOM.close(); frame = undefined; });

// What a page's copy of the bridge says back when this app's window says hello.
async function answer(bridge: string) {
  frame = new Window({ url: 'http://localhost:5173/' });
  const post = vi.fn();
  const parent = { postMessage: post };
  Object.defineProperty(frame, 'parent', { value: parent });
  frame.eval(bridge);
  frame.dispatchEvent(new frame.MessageEvent('message', {
    source: parent as any, origin: 'tauri://localhost',
    data: { source: 'sidelit-host', v: BRIDGE_FORMAT, token: 'token', enabled: true, inspect: false, attachment: null, later: 'a field it does not know' },
  }));
  return post.mock.calls.map(([data]) => data);
}

describe('the preview bridge format', () => {
  it('reads what the 0.12 bridge says, which names no format, and that bridge passes over the format this app sends', async () => {
    const said = await answer(shipped);
    expect(said).toContainEqual(expect.objectContaining({ source: 'sidelit-preview', token: 'token', type: 'ready' }));
    expect(said[0].v).toBeUndefined();
    expect(said.map(bridgeProblem)).toEqual(said.map(() => undefined));
  });

  it('has the current bridge name its format, and passes over fields it does not know', async () => {
    const said = await answer(current);
    expect(said).toContainEqual(expect.objectContaining({ v: BRIDGE_FORMAT, type: 'ready' }));
    expect(said.map(bridgeProblem)).toEqual(said.map(() => undefined));
    expect(bridgeProblem({ v: 1, type: 'ready', later: true })).toBeUndefined();
  });

  it('has the current bridge act on no message in a format it does not read', async () => {
    frame = new Window({ url: 'http://localhost:5173/' });
    const post = vi.fn();
    const parent = { postMessage: post };
    Object.defineProperty(frame, 'parent', { value: parent });
    frame.eval(current);
    const say = (v: unknown) => frame!.dispatchEvent(new frame!.MessageEvent('message', {
      source: parent as any, origin: 'tauri://localhost',
      data: { source: 'sidelit-host', v, token: 'token', enabled: true, inspect: false, attachment: null },
    }));
    say(BRIDGE_FORMAT + 1);
    say('two');
    expect(post).not.toHaveBeenCalled();
    say(undefined);
    expect(post).toHaveBeenCalled();
  });

  it('does not act on a bridge from a newer Sidelit, and says to update Sidelit', () => {
    expect(bridgeProblem({ source: 'sidelit-preview', v: BRIDGE_FORMAT + 1, type: 'ready' })).toBe('newer');
    expect(bridgeProblem({ v: 'two' })).toBe('newer');
    expect(bridgeProblem({ v: 0 })).toBe('older');
    expect(BRIDGE_WORDS.newer).toContain('Update Sidelit');
    expect(BRIDGE_WORDS.older).toContain('sidelit.js');
  });

  // The previous release's bridge and its reader of the bridge's messages, which `scripts/compat.py` points these at
  // (SID-25). The window's side of each is read as that release read it, from its own `src/bridge.ts`.
  const { SIDELIT_COMPAT_PREV_BRIDGE: prevBridge, SIDELIT_COMPAT_PREV_BRIDGE_TS: prevReader } = process.env;
  it.runIf(prevBridge && prevReader)('reads what the previous release\'s bridge says, and that bridge passes over what this app sends', async () => {
    const said = await answer(readFileSync(prevBridge!, 'utf8'));
    expect(said).toContainEqual(expect.objectContaining({ source: 'sidelit-preview', token: 'token', type: 'ready' }));
    expect(said.map(bridgeProblem)).toEqual(said.map(() => undefined));
  });
  it.runIf(prevBridge && prevReader)('has the previous release read what this bridge says', async () => {
    const { bridgeProblem: before } = await import(/* @vite-ignore */ prevReader!);
    const said = await answer(current);
    expect(said).toContainEqual(expect.objectContaining({ type: 'ready' }));
    expect(said.map(before)).toEqual(said.map(() => undefined));
  });
});
