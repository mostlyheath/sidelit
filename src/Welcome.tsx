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
export default function Welcome({ report, onPdf, onNew, offer, dark }: { report: (e: unknown, doing?: string) => void; onNew: () => void; onPdf?: () => void; offer?: SetupOffer; dark: boolean }) {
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
      {offer && <div className="setup-offer" role="group" aria-label="Set up">
        <button onClick={offer.onCommandLine}>Install Command Line Tool…</button>
        <button onClick={offer.onAgents}>Set Up Agents…</button>
        <button aria-label="Dismiss the set-up offer" onClick={offer.onDismiss}>Not Now</button>
      </div>}
    </section>
  );
}
