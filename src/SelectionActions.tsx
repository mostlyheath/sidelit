import { useLayoutEffect, useRef, useState } from 'react';
import { INTENT_LABEL, type FeedbackIntent, type SelectionContext } from './inspection';
import Btn from './Btn';
import { BY_ID } from './shortcuts';
import { paneBounds, placeActions } from './placement';

// Layout only: what the selection captured, and when, is decided before this mounts.
// `onNote` is there while an agent waits for a review of this document; `ask` whether Explain, Review and Change are.
export default function SelectionActions({ selection, onAction, onNote, evidence, ask = true }: {
  selection: SelectionContext;
  onAction: (intent: FeedbackIntent) => void;
  onNote?: () => void;
  evidence?: { id: string; why?: string; run(): void };
  ask?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; side?: 'above' | 'below' }>({ left: 24, top: 120 });
  useLayoutEffect(() => {
    const current = selection.type === 'text' ? window.getSelection() : null;
    const editor = current?.anchorNode?.parentElement?.closest('.rich-editor:not(.reading)');
    const range = editor && current?.rangeCount ? current.getRangeAt(0).cloneRange() : undefined;
    const tools = editor ? [...editor.querySelectorAll('.milkdown > :is(.milkdown-toolbar, .milkdown-link-preview, .milkdown-link-edit)')] : [];
    const place = () => {
      const el = ref.current;
      // The pane that owns the selection, so the actions never leave it: the editor, Source, or the preview.
      // The window is only the fallback, below the tab strip and above the status bar.
      const top = document.querySelector('.tabs')?.getBoundingClientRect().bottom ?? document.querySelector('.main')?.getBoundingClientRect().top ?? 48;
      const owner = editor?.getBoundingClientRect();
      const panes = owner ? [owner] : [...document.querySelectorAll('.rich-editor, .source-editor, .preview-shell')].map(node => node.getBoundingClientRect());
      const rect = range && !range.collapsed ? range.getBoundingClientRect() : selection.rect;
      const bounds = paneBounds(panes, owner ?? rect, { top: top + 4, bottom: innerHeight - 30, left: 12, right: innerWidth - 12 });
      const toolbar = tools.map(node => node.getBoundingClientRect()).find(box => box.width && box.height);
      setPosition(placeActions(rect, { width: el?.offsetWidth ?? 240, height: el?.offsetHeight ?? 34 }, bounds, toolbar));
    };
    // Crepe positions its toolbar asynchronously and can flip it when the selection moves.
    const observer = new MutationObserver(place);
    for (const tool of tools) observer.observe(tool, { attributeFilter: ['data-show', 'style'] });
    place();
    editor?.addEventListener('scroll', place);
    addEventListener('resize', place);
    return () => {
      observer.disconnect();
      editor?.removeEventListener('scroll', place);
      removeEventListener('resize', place);
    };
  }, [selection, evidence?.id, ask, !!onNote]);
  return <div ref={ref} className="selection-actions" data-side={position.side} style={{ left: position.left, top: position.top }} role="group" aria-label="Ask about selection" onMouseDown={event => event.preventDefault()}>
    {onNote && <button className="selection-note" onClick={onNote}>Note</button>}
    {ask && (['explain', 'review', 'edit'] as const).map(intent => <button key={intent} onClick={() => onAction(intent)}>{INTENT_LABEL[intent]}</button>)}
    {evidence && <Btn why={evidence.why} onClick={evidence.run}>{BY_ID.get(evidence.id)!.label}</Btn>}
  </div>;
}
