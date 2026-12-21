import { formatForPath, pdfPath } from "./formats";
import { machineOf, whereOn } from "./remote-id";
import { canContinue, type Row } from "./ReadingList";
import { loadPreferences } from "./scorro/preferences";
import Icon from "./Icon";
import { Icon as ReaderIcon } from "./scorro/Icon";
import { api } from "./api";
import lightIcon from "../scripts/icon.svg";
import darkIcon from "../scripts/icon-dark.svg";

/** The first-run offer of the two set-up dialogs. It goes once either is used or it is dismissed. */
export interface SetupOffer {
  onCommandLine: () => void;
  onAgents: () => void;
  onDismiss: () => void;
}

// What the main area shows with no document and no server page.
interface Home {
  sidebar: boolean;
  toggleSidebar: () => void;
  palette: () => void;
  rows: Row[];
  open: (row: Row) => void;
}

export default function Welcome({ report, onPdf, onNew, offer, dark, home }: { home?: Home; report: (e: unknown, doing?: string) => void; onNew: () => void; onPdf?: () => void; offer?: SetupOffer; dark: boolean }) {
  const setup = offer && <div className="setup-offer" role="group" aria-label="Set up">
    <button onClick={offer.onCommandLine}>Install Command Line Tool…</button>
    <button onClick={offer.onAgents}>Set Up Agents…</button>
    <button aria-label="Dismiss the set-up offer" onClick={offer.onDismiss}>Not Now</button>
  </div>;
  if (home) {
    const recent = home.rows.filter(r => pdfPath(r.path) || r.waiting || formatForPath(r.path) === "markdown").slice(0, 5);
    const resume = loadPreferences().prefs.resume;
    const current = resume ? recent.find(canContinue) : undefined;
    const detail = (row: Row) => {
      const machine = machineOf(row.path);
      return [machine && "on " + machine, row.away && "Not reachable",
        resume && row.pdf && `Page ${row.pdf.page} of ${row.pdf.total}`].filter(Boolean).join(" · ");
    };
    const list = (label: string, rows: Row[]) => rows.length > 0 && <section aria-label={label} className="recent-pages">
      <h2>{label}</h2>
      {rows.map(row => <button key={row.path} onClick={() => home.open(row)} aria-disabled={row.away || undefined}
        title={machineOf(row.path) ? whereOn(row.path) : row.path}>
        <Icon type="file" /><span>{row.path.split("/").pop()}</span>
        <small>{detail(row) || "Open"}</small>
        {!row.away && <Icon type="chevron" />}
      </button>)}
    </section>;
    return <>
      <header className="home-bar">
        <button aria-label="Library" title="Library" aria-expanded={home.sidebar} onClick={home.toggleSidebar}><ReaderIcon name="library" /></button>
        <button onClick={home.palette} aria-label="Search commands" title="Search commands"><Icon type="search" /></button>
      </header>
      <section className="reading-home">
        <div>
          <h1><img src={dark ? darkIcon : lightIcon} alt="" width="46" height="46" />Sidelit</h1>
          <div className="home-actions">
            <button onClick={() => void api.choose(false).catch(report)}><Icon type="open" />Open a document</button>
            <button onClick={() => void api.choose(true).catch(report)}>Open folder…</button>
            <button onClick={onNew}>New Markdown file</button>
          </div>
          {current && <section className="continue-reading">
            <h2>Continue reading</h2>
            <button title={machineOf(current.path) ? whereOn(current.path) : current.path} onClick={() => home.open(current)}>
              <span>{current.path.split("/").pop()}</span><Icon type="chevron" />
              {detail(current) && <small>{detail(current)}</small>}
              {current.pdf && <progress aria-label="Reading progress" max={current.pdf.total} value={current.pdf.page} />}
              {!!current.scorro?.total && <progress aria-label="Reading progress" max={current.scorro.total} value={current.scorro.block} />}
            </button>
          </section>}
          {list("Unread", recent.filter(row => row.state === "Unread"))}
          {list("Recently read", recent.filter(row => row !== current && row.state !== "Unread"))}
        </div>
      </section>
      {setup}
    </>;
  }
  return (
    <section className="empty">
      {/* The chosen theme, not the system's appearance, picks the tile. */}
      <img className="empty-mark" aria-hidden="true" src={dark ? darkIcon : lightIcon} width="48" height="48" alt="" />
      <h1>Open a Markdown, PDF, HTML, or MDX document.</h1>
      <div className="empty-actions">
        <button
          className="primary"
          onClick={() => void api.choose(false).catch(report)}
        >
          Open a document
        </button>
        <button className="quiet" onClick={() => void api.choose(true).catch(report)}>
          Open Folder…
        </button>
        {onPdf && <button className="quiet" onClick={onPdf}>Read PDF…</button>}
        <button className="quiet" onClick={onNew}>New Markdown file</button>
      </div>
      <div className="cli-hint">
        <span>Or, from your terminal</span><code>sidelit path/to/notes.md</code>
      </div>
      {setup}
    </section>
  );
}
