import { api } from "./api";
import lightIcon from "../scripts/icon.svg";
import darkIcon from "../scripts/icon-dark.svg";

// What the main area shows with no document and no server page.
export default function Welcome({ report, onNew }: { report: (e: unknown, doing?: string) => void; onNew: () => void }) {
  return (
    <section className="empty">
      <picture className="empty-mark" aria-hidden="true">
        <source srcSet={darkIcon} media="(prefers-color-scheme: dark)" />
        <img src={lightIcon} width="48" height="48" alt="" />
      </picture>
      <h1>Open a Markdown, HTML, or MDX document.</h1>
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
        <button className="quiet" onClick={onNew}>New Markdown file</button>
      </div>
      <div className="cli-hint">
        <span>Or, from your terminal</span><code>sidelit path/to/notes.md</code>
      </div>
    </section>
  );
}
