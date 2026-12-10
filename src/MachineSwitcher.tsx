// The machine switcher at the top of the sidebar (SID-102), Plait's control: one row with the state mark, the machine
// glyph, the name, a hint, and a chevron, opening a menu of This Mac and every machine the person uses, each with its
// state in words and what waits there. It chooses what the sidebar lists; nothing is opened, closed, or granted here.
// Drawn only once another machine is remembered or connected.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "./api";
import Icon from "./Icon";
import { INSTALL_COMMAND, MAX_REMEMBERED, own } from "./remote-id";
import { SEARCH_FROM, SWATCHES, SWATCH_NAMES, filterRows, switcherHint, type MachineRow, type Reach, type Shows, type Swatch } from "./machine-list";
import { stepTo, useRoving } from "./roving";
import { glyphs, BY_ID } from "./shortcuts";

const REACH_WORDS: Record<Reach, string> = { on: "Reachable", off: "Not reachable", busy: "Checking" };

/** The state mark. Its meaning is always in the words beside it too. */
export function ReachMark({ reach }: { reach: Reach }) {
  const cls = reach === "on" ? "mark mark-mint" : reach === "busy" ? "mark mark-running mark-frost" : "mark mark-hollow mark-muted";
  return <span className={cls} aria-hidden="true" data-reach={reach} />;
}

/** The machine glyph, in the machine's tint when it has one, otherwise in the hint tone. */
export function MachineGlyph({ tint }: { tint?: Swatch }) {
  return <span className="machine-glyph" data-tint={tint}><Icon type="machine" /></span>;
}

const step = (key: string, items: HTMLElement[], at: number) => {
  const to = stepTo(key, at, items.length, "y");
  return to === undefined ? undefined : items[to];
};
const across = (key: string, items: HTMLElement[], at: number) => {
  const to = stepTo(key, at, items.length, "x");
  return to === undefined ? undefined : items[to];
};

export default function MachineSwitcher({ rows, chosen, shows, newer, open, setOpen, onChoose, onShows, onTint, onRetry, onConnect }: {
  /** This Mac first, then every other machine, as `machineRows` gives them. */
  rows: MachineRow[];
  /** The machine the sidebar shows; none for This Mac. */
  chosen?: string;
  shows: Shows;
  /** A newer Sidelit saved these choices: they hold in this run only. */
  newer: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onChoose: (machine: string | undefined) => void;
  onShows: (shows: Shows) => void;
  onTint: (machine: string, tint: Swatch | undefined) => void;
  onRetry: (machine: string) => void;
  onConnect: () => void;
}) {
  const id = useId();
  const control = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const [tints, setTints] = useState<HTMLDivElement | null>(null);
  const [kinds, setKinds] = useState<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<Record<string, "copied" | "failed">>({});
  const current = rows.find((row) => row.machine === chosen) ?? rows[0];
  const search = rows.length >= SEARCH_FROM;
  const shown = filterRows(rows, query);
  useRoving(list, ".machine-row, .machine-failure button", step, '[aria-current="true"]', open);
  useRoving(tints, ".machine-swatch", across, '[aria-checked="true"]', open);
  useRoving(kinds, ".machine-segment", across, '[aria-checked="true"]', open);

  const close = (restore: boolean) => { setOpen(false); setQuery(""); if (restore) control.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !control.current || !popup.current) return;
    const at = control.current.getBoundingClientRect();
    // Under the control at its left edge, as wide as the control, so a narrow sidebar never has a wider menu.
    setPlace({ left: at.left, top: at.bottom + 4, width: at.width, maxHeight: Math.max(160, innerHeight - at.bottom - 12) });
    const field = popup.current.querySelector<HTMLElement>(".machine-search");
    // The machine shown, which is also the list's Tab stop: Return at once keeps it. Tabindex is no guide here,
    // since the roving hook has not set it yet.
    (field ?? popup.current.querySelector<HTMLElement>('.machine-row[aria-current="true"]') ?? popup.current.querySelector<HTMLElement>(".machine-row"))?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!control.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) close(false); };
    const away = () => close(!!popup.current?.contains(document.activeElement));
    document.addEventListener("pointerdown", outside, true); addEventListener("resize", away);
    return () => { document.removeEventListener("pointerdown", outside, true); removeEventListener("resize", away); };
  });

  const key = BY_ID.get("machines")!.keys[0];
  const title = `${current.name}: ${switcherHint(current, shows)}. Choose what the sidebar shows (${glyphs(key)})`;
  const tinted = chosen ? rows.find((row) => row.machine === chosen) : undefined;
  // Focus that moves to something outside the menu and its control closes it, as Tab past its end does. A press on
  // text inside moves focus nowhere, so it has no related target and keeps the menu open.
  return <div className="machine-switcher" onBlur={(event) => {
    const to = event.relatedTarget as Node | null;
    if (open && to && !event.currentTarget.contains(to)) close(false);
  }}>
    <button ref={control} className="machine-control" aria-haspopup="dialog" aria-expanded={open} title={title}
      onClick={() => (open ? close(false) : setOpen(true))}
      onKeyDown={(event) => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); setOpen(true); } }}>
      <ReachMark reach={current.reach} />
      <MachineGlyph tint={current.tint} />
      <span className="machine-name">{current.name}</span>
      <span className="machine-hint">{switcherHint(current, shows)}</span>
      <span className={open ? "chevron expanded" : "chevron"} aria-hidden="true"><Icon type="chevron" /></span>
    </button>
    {open && <div ref={popup} className="menu-popup machine-menu" role="dialog" aria-label="Machines" style={place}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); } }}>
      {search && <input className="field machine-search" aria-label="Find a machine" placeholder="Find a machine" value={query} spellCheck={false}
        autoComplete="off" onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); list?.querySelector<HTMLElement>(".machine-row")?.focus(); }
          if (event.key === "Enter") { event.preventDefault(); const first = shown[0]; if (first) { onChoose(first.machine); close(true); } }
        }} />}
      <ul className="machine-list" ref={setList} aria-label="Machines">
        {shown.map((row) => {
          const id = row.machine ?? "";
          const here = row.machine === chosen;
          return <li key={id} className={row.reach === "off" ? "machine-item unreachable" : "machine-item"}>
            <button className="machine-row" aria-current={here ? "true" : undefined}
              title={row.machine ? `${row.machine}, reached ${row.via === "ssh" ? "over SSH" : "through Rex"}. ${row.line}.` : "This Mac"}
              onClick={() => { onChoose(row.machine); close(true); }}>
              <ReachMark reach={row.reach} />
              <MachineGlyph tint={row.tint} />
              <span className="machine-row-text">
                <span className="machine-name">{row.name}</span>
                <span className="machine-line">{row.line}</span>
              </span>
              {here && <span className="machine-chosen" aria-label="Shown in the sidebar">✓</span>}
            </button>
            {row.failure && row.machine && <div className="machine-failure">
              <p>{row.failure.text}{row.failure.next ? ` ${row.failure.next}` : ""}</p>
              {row.failure.install && <code>{INSTALL_COMMAND}</code>}
              {own(copied, id) && <p role="status">{own(copied, id) === "copied" ? "Copied." : "Sidelit could not copy it. Select the line and copy it."}</p>}
              <div className="machine-failure-actions">
                {row.failure.install && <button className="standard"
                  onClick={() => void api.copyText(INSTALL_COMMAND).then(() => setCopied((all) => ({ ...all, [id]: "copied" })), () => setCopied((all) => ({ ...all, [id]: "failed" })))}>Copy Install Line</button>}
                {row.failure.retry && <button className="standard" aria-label={`Retry ${row.machine}`} onClick={() => onRetry(row.machine!)}>Retry</button>}
              </div>
            </div>}
          </li>;
        })}
        {!shown.length && <li className="machine-none" role="status">No machine matches “{query}”</li>}
      </ul>
      <div className="machine-choice">
        <span id={`${id}-shows`} className="field-label">Sidebar shows</span>
        <div className="machine-segments" role="radiogroup" aria-labelledby={`${id}-shows`} ref={setKinds}>
          {(["this", "all"] as const).map((kind) => <button key={kind} role="radio" className="machine-segment" aria-checked={shows === kind} onClick={() => onShows(kind)}>
            {kind === "this" ? "This machine" : "All machines"}
          </button>)}
        </div>
      </div>
      {tinted && !tinted.kept && <p className="machine-newer">Sidelit remembers the last {MAX_REMEMBERED} machines you connected to and keeps a tint only for those. {tinted.name} is not among them now.</p>}
      {tinted?.kept && <div className="machine-choice">
        <span id={`${id}-tint`} className="field-label">Tint for {tinted.name}: {tinted.tint ? SWATCH_NAMES[tinted.tint] : "None"}</span>
        <div className="machine-tints" role="radiogroup" aria-labelledby={`${id}-tint`} ref={setTints}>
          <button role="radio" className="machine-swatch none" aria-checked={!tinted.tint} aria-label="None" title="None" onClick={() => onTint(tinted.name, undefined)} />
          {SWATCHES.map((swatch) => <button key={swatch} role="radio" className="machine-swatch" data-tint={swatch} aria-checked={tinted.tint === swatch}
            aria-label={SWATCH_NAMES[swatch]} title={SWATCH_NAMES[swatch]} onClick={() => onTint(tinted.name, swatch)} />)}
        </div>
      </div>}
      {newer && <p className="machine-newer">A newer Sidelit saved these choices. This one leaves them as they are, so a change here lasts until Sidelit quits.</p>}
      <button className="machine-connect" onClick={() => { close(false); onConnect(); }}>Connect a machine…</button>
    </div>}
  </div>;
}
