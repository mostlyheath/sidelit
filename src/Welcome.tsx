import { formatForPath } from "./formats";
import { isRemote } from "./remote-id";
import type { Place } from "./reading";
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
  places: Place[];
  open: (path: string) => void;
}

export default function Welcome({ report, onPdf, onNew, offer, dark, home }: { home?: Home; report: (e: unknown, doing?: string) => void; onNew: () => void; onPdf?: () => void; offer?: SetupOffer; dark: boolean }) {
  const setup = offer && <div className="setup-offer" role="group" aria-label="Set up">
    <button onClick={offer.onCommandLine}>Install Command Line Tool…</button>
    <button onClick={offer.onAgents}>Set Up Agents…</button>
    <button aria-label="Dismiss the set-up offer" onClick={offer.onDismiss}>Not Now</button>
  </div>;
  if (home) {
    const recent = home.places.filter(p => p.seen && !p.handed && !isRemote(p.path) && formatForPath(p.path) === "markdown")
      .sort((a, b) => b.updated - a.updated).slice(0, 5);
    const resume = loadPreferences().prefs.resume;
    const current = resume && recent.find(p => p.scorro && !p.scorro.end);
    const others = recent.filter(p => p !== current);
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
            <button title={current.path} onClick={() => home.open(current.path)}>
              <span>{current.path.split("/").pop()}</span><Icon type="chevron" />
              {!!current.scorro?.total && <progress aria-label="Reading progress" max={current.scorro.total} value={current.scorro.block} />}
            </button>
          </section>}
          {others.length > 0 && <section aria-label="Recently read" className="recent-pages">
            <h2>Recently read</h2>
            {others.map(({ path, scorro }) => <button key={path} onClick={() => home.open(path)} title={path}>
              <Icon type="file" /><span>{path.split("/").pop()}</span>
              <small>{resume && scorro && !scorro.end ? "Resume" : "Open"}</small>
              <Icon type="chevron" />
            </button>)}
          </section>}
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
