import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import Btn from "./Btn";
import { dirty } from "./documents";
import { copyDiagnostics } from "./diagnostics";
import { described, logError } from "./error-log";
import { explainError } from "./messages";
import { documents } from "./open-documents";
import { NATIVE } from "./shortcuts";

const name = (path: string) => path.split("/").pop() || path;
const documentsWord = (n: number) => `${n} ${n === 1 ? "document" : "documents"}`;

// Around App. When App fails its state is gone, but the documents store is not: the screen lists each draft and
// saves it through the same `Documents.save` as the toolbar, or to a new file the person chooses.
export class Recoverable extends Component<{ children: ReactNode }, { failed: boolean; error?: unknown }> {
  state: { failed: boolean; error?: unknown } = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }
  componentDidCatch(error: unknown) {
    logError(error, "app");
  }
  render() {
    return this.state.failed ? <ErrorScreen error={this.state.error} /> : this.props.children;
  }
}

interface Leaving {
  kind: "reload" | "quit";
  // The drafts the person agreed to discard, at the revisions they saw.
  approved: { path: string; revision: number }[];
}

export function ErrorScreen({ error }: { error: unknown }) {
  const docs = useSyncExternalStore(documents.subscribe, documents.snapshot);
  // The documents that were unsaved when the window failed stay listed, so a save's result stays beside its name.
  const [listed] = useState(() => documents.docs.filter(dirty).map((d) => d.path));
  const rows = listed.flatMap((path) => docs.filter((d) => d.path === path));
  const unsaved = docs.filter(dirty);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [leaving, setLeaving] = useState<Leaving>();
  const [status, setStatus] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [dialog, setDialog] = useState(false);
  const note = (path: string, text: string) => setNotes((old) => ({ ...old, [path]: text }));
  const { name: errorName, message } = described(error);

  const leave = (kind: Leaving["kind"]) => {
    if (documents.docs.some((d) => d.saving)) { setStatus("Wait for the save to finish."); return; }
    const current = documents.docs.filter(dirty);
    if (!current.length) { if (kind === "quit") void api.quit(); else location.reload(); return; }
    setStatus("");
    setLeaving({ kind, approved: current.map((d) => ({ path: d.path, revision: d.revision })) });
  };
  // Discarding is approved for the drafts as they were asked about. A save or a change since then asks again.
  const discard = () => {
    if (!leaving) return;
    const current = documents.docs.filter(dirty);
    const same = !documents.docs.some((d) => d.saving) && current.length === leaving.approved.length
      && current.every((d) => leaving.approved.some((a) => a.path === d.path && a.revision === d.revision));
    setLeaving(undefined);
    if (!same) { setStatus("The unsaved documents changed. Try again."); return; }
    if (leaving.kind === "quit") void api.quit().catch((e) => setStatus(explainError(e, "quit").text));
    else location.reload();
  };
  const copied = async () => {
    try { await copyDiagnostics(); setStatus("Diagnostics copied."); }
    catch (e) { setStatus(explainError(e, "copy the diagnostics").text); }
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const copiedRef = useRef(copied);
  copiedRef.current = copied;
  useEffect(() => {
    // App's listeners went with it. Quit and Copy Diagnostics still answer here; nothing else in the menu can.
    void api.setMenuState({ checked: [], disabled: NATIVE.map((c) => c.id).filter((id) => id !== "quit" && id !== "diagnostics") }).catch(() => {});
    void api.recoveryStatus().then((s) => setRecovery(s.enabled)).catch(() => {});
    const quit = listen("request-quit", () => leaveRef.current("quit"));
    const menu = listen<string>("menu-action", (event) => {
      if (event.payload === "quit") leaveRef.current("quit");
      if (event.payload === "diagnostics") void copiedRef.current();
    });
    return () => {
      void quit.then((off) => off());
      void menu.then((off) => off());
    };
  }, []);

  const save = async (path: string) => {
    note(path, "Saving…");
    try {
      const saved = await documents.save(path);
      const now = documents.get(path);
      note(path, saved || (now && !dirty(now)) ? "Saved."
        : now?.pending?.conflict ? "Not saved: the file on disk changed since this draft began. Save a copy instead."
        : "Not saved. Try again, or save a copy.");
    } catch (e) {
      const m = explainError(e, "save this document");
      note(path, m.next ? `${m.text} ${m.next}` : m.text);
    }
  };
  const saveCopy = async (path: string) => {
    const doc = documents.get(path);
    if (!doc) return;
    setDialog(true);
    try {
      const file = await api.copy(doc.path, doc.text);
      if (file) note(path, `A copy was saved as ${name(file.path)}. The draft here is still unsaved.`);
    } catch (e) {
      const m = explainError(e, "save the copy");
      note(path, m.next ? `${m.text} ${m.next}` : m.text);
    } finally {
      setDialog(false);
    }
  };
  const wait = dialog ? "Finish the save dialog first" : undefined;
  const asking = leaving && `Discard unsaved changes to ${documentsWord(leaving.approved.length)} and ${leaving.kind === "quit" ? "quit" : "reload the window"}?`;

  return <main className="error-screen">
    <div className="error-screen-body">
      <h1>Sidelit ran into an error and cannot go on in this window.</h1>
      <p>{rows.length ? "Your unsaved changes are still here. Save each document, or save a copy, before you reload." : "Nothing was unsaved. Reload the window to go on."}</p>
      {rows.length > 0 && <ul className="error-screen-documents" aria-label="Unsaved documents">
        {rows.map((d) => <li key={d.path}>
          <span className="error-screen-name" title={d.path}>{name(d.path)}</span>
          {dirty(d) && <span className="error-screen-actions">
            <Btn className="standard" why={wait ?? (d.saving ? "Saving" : undefined)} onClick={() => void save(d.path)}>Save</Btn>
            <Btn className="standard" why={wait} onClick={() => void saveCopy(d.path)}>Save a copy…</Btn>
          </span>}
          {notes[d.path] && <span className="error-screen-note" role="status">{notes[d.path]}</span>}
        </li>)}
      </ul>}
      <details className="message-details"><summary>Details</summary><pre>{message ? `${errorName}: ${message}` : errorName}</pre></details>
      {asking ? <div className="error-screen-confirm" role="group" aria-label="Confirm">
        <p>{asking}{recovery ? " Recovery may still offer its last checkpoint of them." : ""}</p>
        <div className="error-screen-row">
          <button className="standard" autoFocus onClick={() => setLeaving(undefined)}>Cancel</button>
          <button className="destructive" onClick={discard}>{leaving.kind === "quit" ? "Discard and Quit" : "Discard and Reload"}</button>
        </div>
      </div> : <div className="error-screen-row">
        <Btn className={unsaved.length ? "standard" : "primary"} why={wait} onClick={() => leave("reload")}>Reload Window</Btn>
        <button className="quiet" onClick={() => void copied()}>Copy Diagnostics</button>
      </div>}
      {status && <p className="error-screen-status" role="status">{status}</p>}
    </div>
  </main>;
}
