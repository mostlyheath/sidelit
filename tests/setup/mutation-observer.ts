// happy-dom 20 reaches a MutationObserver's listener only through a WeakRef (21 holds it), so a garbage collection
// between observe() and a mutation silences the observer for good, and a test that waits on it fails however long
// it waits. Here an observer holds its listeners for as long as it observes, as a browser's does.
// `tests/tab-strip.test.tsx` collects garbage before a mutation to hold this.
if (typeof MutationObserver !== 'undefined') {
  const { PropertySymbol } = await import('happy-dom');
  type Listeners = { callback: WeakRef<object> }[];
  const held = new WeakMap<MutationObserver, object[]>();
  const { observe, disconnect } = MutationObserver.prototype;
  MutationObserver.prototype.observe = function (target, options) {
    const listeners = (target as unknown as Record<symbol, Listeners | undefined>)?.[PropertySymbol.mutationListeners];
    const before = listeners?.length ?? 0;
    observe.call(this, target, options);
    // A WeakRef's target lives to the end of the turn that made it, so it is still there to hold.
    const added = listeners && listeners.length > before ? listeners[listeners.length - 1].callback.deref() : undefined;
    if (added) held.set(this, [...(held.get(this) ?? []), added]);
  };
  MutationObserver.prototype.disconnect = function () { disconnect.call(this); held.delete(this); };
}
export {};
