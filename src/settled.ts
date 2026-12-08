import { useCallback, useEffect, useReducer, useRef } from "react";

// How long typing must pause before work on the whole document runs. Short enough that marks feel current.
export const SETTLE_MS = 250;

const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, at) => Object.is(value, b[at]));

/**
 * Work on a document's whole text that is too slow for a keystroke, such as its changes or its outline.
 * `inputs` are everything the work reads besides the text; `undefined` means there is no work.
 * While the person types (`typing`: the text is what an editor last reported), the last result stands and
 * the work runs once typing pauses. Any other change, such as opening a document, switching tabs, a new
 * baseline, or a reload, runs it at once. `now` gives the result for the text as it is at that moment,
 * doing the work first if the one shown is behind; an action uses it, never the drawn value.
 */
export function useSettled<T>(inputs: readonly unknown[] | undefined, text: string, typing: boolean, work: (text: string) => T) {
  const held = useRef<{ inputs: readonly unknown[]; text: string; value: T }>(undefined);
  const latest = useRef({ inputs, text, work });
  latest.current = { inputs, text, work };
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const result = useCallback((text: string) => {
    const { inputs, work } = latest.current;
    if (!inputs) return { value: undefined, fresh: false };
    const last = held.current;
    if (last && same(last.inputs, inputs) && last.text === text) return { value: last.value, fresh: false };
    held.current = { inputs, text, value: work(text) };
    return { value: held.current.value, fresh: true };
  }, []);
  let value: T | undefined;
  // With no work to do, nothing is kept: a result from before would be stale when the work starts again.
  if (!inputs) held.current = undefined;
  else {
    const last = held.current;
    value = last && same(last.inputs, inputs) && (last.text === text || typing) ? last.value : result(text).value;
  }
  const behind = !!inputs && held.current?.text !== text;
  useEffect(() => {
    if (!behind) return;
    const timer = setTimeout(() => { if (result(latest.current.text).fresh) redraw(); }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [behind, text, result]);
  const now = useCallback((text: string = latest.current.text) => {
    const { value, fresh } = result(text);
    if (fresh) redraw();
    return value;
  }, [result]);
  return { value, behind, now };
}
