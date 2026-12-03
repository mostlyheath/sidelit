// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markTarget } from '../src/selection-dom';

let observer: (() => void) | undefined;
class FakeResizeObserver { constructor(cb: () => void) { observer = cb; } observe() {} disconnect() {} }
afterEach(() => { document.body.replaceChildren(); observer = undefined; vi.unstubAllGlobals(); });

// A pane 100px high at the top; the passage's rect is wherever the test says.
function setup(top: number) {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  const root = document.createElement('div'); document.body.append(root);
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100, x: 0, y: 0, toJSON() {} }) as DOMRect;
  const element = document.createElement('p'); root.append(element);
  const place = { top };
  element.getClientRects = () => [{ left: 10, right: 200, top: place.top, bottom: place.top + 20, width: 190, height: 20, x: 10, y: place.top, toJSON() {} }] as unknown as DOMRectList;
  element.scrollIntoView = vi.fn();
  const stop = markTarget(root, element);
  return { element, place, stop };
}

describe('a highlighted passage after the layout changes', () => {
  it('is brought back into view when it was visible and a resize carried it out of the pane', () => {
    const { element, place, stop } = setup(40);
    // The window resize event arrives first, then the observer; reflow has moved the passage below the pane.
    place.top = 300;
    window.dispatchEvent(new Event('resize'));
    observer!();
    expect(element.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    stop();
  });
  it('is left alone when it was already out of view', () => {
    const { element, place, stop } = setup(300);
    place.top = 500;
    window.dispatchEvent(new Event('resize'));
    observer!();
    expect(element.scrollIntoView).not.toHaveBeenCalled();
    stop();
  });
  it('is left alone when the person scrolled it away before the resize', () => {
    const { element, place, stop } = setup(40);
    place.top = 300;
    document.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    observer!();
    expect(element.scrollIntoView).not.toHaveBeenCalled();
    stop();
  });
});
