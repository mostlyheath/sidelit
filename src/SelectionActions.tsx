import { useLayoutEffect, useRef, useState } from 'react';
import { INTENT_LABEL, type FeedbackIntent, type SelectionContext } from './inspection';
import { placeActions } from './placement';

// Layout only: what the selection captured, and when, is decided before this mounts.
export default function SelectionActions({ selection, onAction }: { selection: SelectionContext; onAction: (intent: FeedbackIntent) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; side?: 'above' | 'below' }>({ left: 24, top: 120 });
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      // The pane starts under the tab strip; the status bar takes the last 30px.
      const pane = document.querySelector('.tabs')?.getBoundingClientRect().bottom ?? document.querySelector('.main')?.getBoundingClientRect().top ?? 48;
      setPosition(placeActions(selection.rect, { width: el?.offsetWidth ?? 240, height: el?.offsetHeight ?? 34 }, { top: pane + 4, bottom: innerHeight - 30, left: 12, right: innerWidth - 12 }));
    };
    place(); addEventListener('resize', place); return () => removeEventListener('resize', place);
  }, [selection]);
  return <div ref={ref} className="selection-actions" data-side={position.side} style={{ left: position.left, top: position.top }} role="group" aria-label="Ask about selection" onMouseDown={event => event.preventDefault()}>
    {(['explain', 'review', 'edit'] as const).map(intent => <button key={intent} onClick={() => onAction(intent)}>{INTENT_LABEL[intent]}</button>)}
  </div>;
}
