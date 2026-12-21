import { formatForPath, pdfPath } from "./formats";
import { canContinue, readingLabels, readingProgress, ReadingTitle, type Row } from "./ReadingList";
import type { Preferences } from "./scorro/preferences";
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
  preferences: Preferences;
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
    const available = home.rows.filter(r => pdfPath(r.path) || r.waiting || formatForPath(r.path) === "markdown");
    const { resume, progress: showProgress } = home.preferences;
    // A burst of new handoffs shouldn't push the last unfinished document off Home.
    const current = resume ? available.find(canContinue) : undefined;
    const recent = available.filter(r => r !== current).slice(0, current ? 4 : 5);
    const labels = readingLabels(current ? [current, ...recent] : recent);
    const entry = (row: Row) => {
      const { name, title, location, machine, format, stamp } = labels.get(row.path)!;
      const progress = readingProgress(row, resume && showProgress);
      const detail = [format, stamp, machine && "on " + machine, row.away && "Not reachable"].filter(Boolean).join(" · ");
      return <button key={row.path} onClick={() => !row.away && home.open(row)} aria-disabled={row.away || undefined}
        title={location}>
        <span className="home-title"><ReadingTitle name={name} title={title} /></span>
        <small>{detail}</small>
        {progress && <small className="home-position">{progress.label}</small>}
        {!row.away && <Icon type="chevron" />}
        {progress && <progress aria-hidden="true" max={progress.max} value={progress.value} />}
      </button>;
    };
    const list = (label: string, rows: Row[]) => rows.length > 0 && <section aria-label={label} className="recent-pages">
      <h2>{label}</h2>
      {rows.map(entry)}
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
            {entry(current)}
          </section>}
          {list("Unread", recent.filter(row => row.state === "Unread"))}
          {list("Recently read", recent.filter(row => row.state !== "Unread"))}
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
