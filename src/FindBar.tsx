import { useEffect, useRef } from "react";
import { MAX_FIND_MATCHES } from "./find";
import type { Step } from "./DocumentBar";

function FindField({ query, count, index, focus, onQuery, onStep, onClose }: {
  query: string; count: number; index: number; focus: number;
  onQuery: (query: string) => void; onStep: (delta: number) => void; onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [focus]);
  return <>
    <input ref={input} className="field" type="text" value={query} placeholder="Find" aria-label="Find in document" spellCheck={false}
      onChange={event => onQuery(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); onStep(event.shiftKey ? -1 : 1); }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      }} />
    <span className="find-count" role="status">{query.trim() ? count ? `${Math.min(index, count - 1) + 1} of ${count}${count >= MAX_FIND_MATCHES ? "+" : ""}` : "No matches" : ""}</span>
  </>;
}

/** Find, as the body and actions of the shared bar, and the steps its Previous and Next take. */
export function findBar(props: { query: string; count: number; index: number; focus: number; onQuery: (query: string) => void; onStep: (delta: number) => void; onClose: () => void }) {
  const only = props.count < 2 ? "No other match to go to" : undefined;
  const step: Step = { noun: "match", keys: "⌘G", prevWhy: only, nextWhy: only, onPrev: () => props.onStep(-1), onNext: () => props.onStep(1) };
  return { body: <FindField {...props} />, actions: <button title="Close (Esc)" onClick={props.onClose}>Close</button>, step };
}
