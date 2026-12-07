import { Mark, Waiting, type DocumentKind } from "./marks";
import type { Document } from "./documents";
import type { AvailableUpdate } from "./api";
import type { statusBar } from "./frame";

export const CHECKING_UPDATES = "Checking for updates…";

export default function StatusFooter({
  status, doc, serverUrl, updateNotice, update, checkingUpdate, notes, mark, onInstall, onDismissUpdate,
}: {
  status: ReturnType<typeof statusBar>;
  doc: Document | undefined;
  serverUrl: string;
  updateNotice: string;
  update: AvailableUpdate | null;
  checkingUpdate: boolean;
  notes: string[];
  // The mark of the document on screen, when it has one.
  mark: DocumentKind | undefined;
  onInstall: (version: string) => void;
  onDismissUpdate: () => void;
}) {
  return (
    <footer className="statusbar" role="region" aria-label="Status">
        {status.path && <span className="status-path" title={serverUrl || doc?.path}>{serverUrl || doc?.path}</span>}
        <span className="status-notices">
          {updateNotice && <span className="status-notice" role="status">
            {checkingUpdate && updateNotice === CHECKING_UPDATES ? <Waiting word={updateNotice} live={false} /> : <span className="status-text" title={updateNotice}>{updateNotice}</span>}
            {update && <button disabled={checkingUpdate} title={checkingUpdate ? "Wait for the update check to finish" : undefined} onClick={() => onInstall(update.version)}>Install & Restart</button>}
            <button onClick={onDismissUpdate}>Dismiss</button>
          </span>}
          {notes.map(note => <span key={note} className="status-text" title={note}>{note}</span>)}
        </span>
        {status.state !== "none" && <span className="status-state" role="status">
          {status.state === "server" ? 'Development server' : status.state === "mark" && doc
            ? <Mark kind={mark!} word large />
            : status.state === "notice" ? doc?.notice : "All changes saved"}
        </span>}
        {status.encoding && doc && <span className={"status-encoding" + (doc.text.includes("\r\n") ? " is-crlf" : "")}>{doc.text.includes("\r\n") ? "CRLF" : "LF"} · UTF-8</span>}
      </footer>
  );
}
