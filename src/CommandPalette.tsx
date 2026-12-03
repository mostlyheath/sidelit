import { useEffect, useId, useMemo, useRef, useState } from "react";
import Dialog from "./Dialog";
import { filterEntries, type Entry } from "./command-list";

// One field over a list of every action. It runs nothing itself: `run` is the app's own action path.
export default function CommandPalette({ entries, run, close }: {
  entries: Entry[];
  run: (id: string) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const id = useId();
  // Where focus was, so closing puts it back in an editor or a field, not on the page.
  const origin = useRef<Element | null>(null);
  if (origin.current === null) origin.current = document.activeElement;
  useEffect(() => () => {
    const from = origin.current;
    if (from instanceof HTMLElement && from.isConnected) from.focus();
  }, []);
  const shown = useMemo(() => filterEntries(entries, query), [entries, query]);
  const at = Math.min(selected, Math.max(0, shown.length - 1));
  useEffect(() => { document.getElementById(`${id}-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [id, at]);
  const choose = (entry: Entry | undefined) => { if (entry && !entry.off) run(entry.id); };
  return <Dialog title="Command Palette" onClose={close} className="command-palette" hideTitle>
    <label className="visually-hidden" htmlFor={`${id}-input`}>Command</label>
    <input id={`${id}-input`} className="field" autoFocus value={query} maxLength={128} placeholder="Type a command or a menu name…"
      role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
      aria-activedescendant={shown.length ? `${id}-${at}` : undefined}
      onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
      onKeyDown={(e) => {
        // A key that confirms or moves within an input method's candidates is not ours.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setSelected(Math.max(0, Math.min(shown.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))));
        } else if (e.key === "Enter") { e.preventDefault(); choose(shown[at]); }
        else if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k")) { e.preventDefault(); close(); }
      }} />
    <div className="search-status" role="status">{shown.length ? `${shown.length} ${shown.length === 1 ? "command" : "commands"}` : "No matching commands."}</div>
    <ul id={`${id}-list`} className="palette-list" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} role="listbox" aria-label="Commands">
      {shown.map((entry, index) => <li key={entry.id} id={`${id}-${index}`} role="option" aria-selected={at === index} aria-disabled={entry.off ? true : undefined}
        className={entry.off ? "is-off" : undefined} title={entry.off} onMouseMove={() => setSelected(index)} onClick={() => choose(entry)}>
        <span className="palette-label">{entry.label}</span>
        <span className="palette-menu">{entry.menu}</span>
        {entry.key && <kbd>{entry.key}</kbd>}
        {entry.off && <span className="palette-reason">{entry.off}</span>}
      </li>)}
    </ul>
    <div className="dialog-actions"><button onClick={close}>Close</button></div>
  </Dialog>;
}
