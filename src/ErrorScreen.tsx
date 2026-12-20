import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { annotations } from "./annotations";
import Btn from "./Btn";
import { dirty } from "./documents";
import { copyDiagnostics, copyPlain } from "./diagnostics";
import { described, logError } from "./error-log";
import { explainError } from "./messages";
import { documents } from "./open-documents";
import { heldNow, unsentText } from "./held";
import { sessionSnapshot } from "./recovery";
import { NATIVE } from "./shortcuts";
import { verdicts } from "./verdicts";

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
  // What the person agreed to discard: the drafts at the revisions they saw, and the unsent request or note edit.
  approved: { path: string; revision: number }[];
  unsent?: string;
  // Reviews an agent waits for, which get no verdict.
  reviews: string[];
  discardAnnotations: boolean;
}

const UNSENT_NAME = { request: "A request you had not sent", note: "An edit to a saved note you had not saved" } as const;
const UNSENT_PHRASE = { request: "a request you had not sent", note: "an edit to a saved note you had not saved" } as const;

export function ErrorScreen({ error }: { error: unknown }) {
  const docs = useSyncExternalStore(documents.subscribe, documents.snapshot);
  // Unsaved when the window failed, or unsaved now. One that was saved here keeps its row, so the result stays beside its name.
  const [listed] = useState(() => documents.docs.filter(dirty).map((d) => d.path));
  const rows = docs.filter((d) => listed.includes(d.path) || dirty(d));
  const unsaved = docs.filter(dirty);
  // App is gone, so this cannot change any more.
  const [unsent] = useState(() => heldNow().unsent);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [unsentNote, setUnsentNote] = useState("");
  const [leaving, setLeaving] = useState<Leaving>();
  const [annotationFailure, setAnnotationFailure] = useState(false);
  const [going, setGoing] = useState(false);
  const [status, setStatus] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [dialog, setDialog] = useState(false);
  const dialogOpen = useRef(false);
  // A checkpoint that could not be written is not tried again: the person must never be kept here by it.
  const checkpointFailed = useRef(false);
  const note = (path: string, text: string) => setNotes((old) => ({ ...old, [path]: text }));
  const { name: errorName, message } = described(error);

  const busy = () => {
    if (dialogOpen.current) return "Finish the save dialog first.";
    if (documents.docs.some((d) => d.saving)) return "Wait for the save to finish.";
    if (verdicts.snapshot().some((r) => r.state === "sending")) return "Wait for the verdict to be sent.";
    return going ? "Wait a moment." : "";
  };
  // The final checkpoint, as App's Quit writes it: without the drafts the person discarded. Only after startup
  // finished, so a session that was never restored is not replaced.
  // What is unsaved is still what was asked about: checked when asked, and again after every await before leaving.
  const unchanged = (approved: Leaving["approved"], unsentId: string | undefined, reviews: string[]) => {
    const current = documents.docs.filter(dirty);
    const waiting = verdicts.waiting();
    return !dialogOpen.current && !documents.docs.some(d => d.saving) && !verdicts.snapshot().some(r => r.state === "sending")
      && current.length === approved.length && unsentId === heldNow().unsent?.id
      && waiting.length === reviews.length && waiting.every((r) => reviews.includes(r.id))
      && current.every((d) => approved.some((a) => a.path === d.path && a.revision === d.revision));
  };
  const go = async (kind: Leaving["kind"], approved: Leaving["approved"], unsentId: string | undefined, reviews: string[], discardAnnotations = false) => {
    setGoing(true);
    try {
      if (annotations.dirty() && !discardAnnotations) {
        try {
          annotations.retryFailed();
          await annotations.flush();
          setAnnotationFailure(false);
        } catch {
          setAnnotationFailure(true);
          setStatus("Reading annotations couldn’t be saved. Retry or explicitly discard them before leaving.");
          return;
        }
      }
      const place = heldNow();
      if (place.initialized && !checkpointFailed.current && (await api.recoveryStatus().then((s) => s.enabled, () => false))) {
        // The checkpoint leaves out what was approved for discarding, so it is written only while that still holds.
        if (!unchanged(approved, unsentId, reviews)) { setStatus("What is unsaved changed. Try again."); return; }
        try {
          await api.storeSession(sessionSnapshot(documents, place.workspace, place.active, approved.map((a) => ({ ...a, discard: true }))));
        } catch {
          checkpointFailed.current = true;
          setStatus(`Sidelit could not write the recovery checkpoint. Choose ${kind === "quit" ? "Quit" : "Reload Window"} again to go on without it.`);
          return;
        }
      }
      if (!unchanged(approved, unsentId, reviews)) { setStatus("What is unsaved changed. Try again."); return; }
      await verdicts.endAll(kind === "quit" ? "quit" : "closed");
      if (!unchanged(approved, unsentId, [])) { setStatus("What is unsaved changed. Try again."); return; }
      if (kind === "quit") await api.quit();
      else location.reload();
    } catch (e) {
      setStatus(explainError(e, "quit").text);
    } finally {
      setGoing(false);
    }
  };
  const leave = (kind: Leaving["kind"]) => {
    const wait = busy();
    if (wait) { setStatus(wait); return; }
    setStatus("");
    const current = documents.docs.filter(dirty);
    const approved = current.map((d) => ({ path: d.path, revision: d.revision }));
    const reviews = verdicts.waiting().map((r) => r.id);
    const discardAnnotations = annotationFailure && annotations.dirty();
    if (!current.length && !unsent && !reviews.length && !discardAnnotations) { void go(kind, [], undefined, []); return; }
    setLeaving({ kind, approved, unsent: unsent?.id, reviews, discardAnnotations });
  };
  // Discarding is approved for what was asked about. A save or a change since then asks again.
  const discard = () => {
    if (!leaving) return;
    const wait = busy();
    if (wait) { setStatus(wait); return; }
    const current = documents.docs.filter(dirty);
    const same = unchanged(leaving.approved, leaving.unsent, leaving.reviews);
    setLeaving(undefined);
    if (!same) { setStatus("What is unsaved changed. Try again."); return; }
    void go(leaving.kind, leaving.approved, leaving.unsent, leaving.reviews, leaving.discardAnnotations);
  };
  const copied = async () => {
    try { await copyDiagnostics(); setStatus("Diagnostics copied."); }
    catch (e) { setStatus(explainError(e, "copy the diagnostics").text); }
  };
  const copyUnsent = async () => {
    if (!unsent) return;
    try { await copyPlain(unsentText(unsent)); setUnsentNote("Copied."); }
    catch (e) { setUnsentNote(explainError(e, "copy the text").text); }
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
    if (!doc || dialogOpen.current) return;
    dialogOpen.current = true;
    setDialog(true);
    try {
      const file = await api.copy(doc.path, doc.text);
      if (file) note(path, `A copy was saved as ${name(file.path)}. The draft here is still unsaved.`);
    } catch (e) {
      const m = explainError(e, "save the copy");
      note(path, m.next ? `${m.text} ${m.next}` : m.text);
    } finally {
      dialogOpen.current = false;
      setDialog(false);
    }
  };
  const wait = dialog ? "Finish the save dialog first" : going ? "Wait a moment" : undefined;
  const parts = leaving ? [
    ...(leaving.approved.length ? [`unsaved changes to ${documentsWord(leaving.approved.length)}`] : []),
    ...(leaving.discardAnnotations ? ["unsaved reading annotations"] : []),
    ...(leaving.unsent && unsent ? [UNSENT_PHRASE[unsent.kind]] : []),
  ] : [];
  const then = leaving?.kind === "quit" ? "quit" : "reload the window";
  const agents = leaving?.reviews.length ? `give no verdict to ${leaving.reviews.length === 1 ? "the agent waiting for your review" : `the ${leaving.reviews.length} agents waiting for your review`}` : "";
  const asking = leaving && (parts.length
    ? `Discard ${parts.join(" and ")}${parts.length > 1 || agents ? "," : ""}${agents ? ` ${agents},` : ""} and ${then}?`
    : `${agents[0].toUpperCase()}${agents.slice(1)} and ${then}?`);
  // Said only when recovery keeps an older checkpoint: before startup finished, or when the final one failed.
  const stale = recovery && (!heldNow().initialized || checkpointFailed.current);

  return <main className="error-screen">
    <div className="error-screen-body">
      <h1>Sidelit ran into an error and cannot go on in this window.</h1>
      <p>{rows.length ? "Your unsaved changes are still here. Save each document, or save a copy, before you reload."
        : unsent ? "What you had not saved is still here. Copy it before you reload."
        : annotations.dirty() ? "Some reading annotations are still unsaved."
        : "Nothing was unsaved. Reload the window to go on."}</p>
      {annotationFailure && !leaving && <Btn className="standard" why={wait} onClick={() => {
        setGoing(true);
        annotations.retryFailed();
        void annotations.flush().then(() => {
          setAnnotationFailure(false);
          setStatus("Reading annotations saved.");
        }, () => setStatus("Reading annotations couldn’t be saved.")).finally(() => setGoing(false));
      }}>Retry saving annotations</Btn>}
      {(rows.length > 0 || unsent) && <ul className="error-screen-documents" aria-label="Unsaved work">
        {rows.map((d) => <li key={d.path}>
          <span className="error-screen-name" title={d.path}>{name(d.path)}</span>
          {dirty(d) && <span className="error-screen-actions">
            <Btn className="standard" why={wait ?? (d.saving ? "Saving" : undefined)} onClick={() => void save(d.path)}>Save</Btn>
            <Btn className="standard" why={wait} onClick={() => void saveCopy(d.path)}>Save a copy…</Btn>
          </span>}
          {notes[d.path] && <span className="error-screen-note" role="status">{notes[d.path]}</span>}
        </li>)}
        {unsent && <li className="error-screen-unsent">
          <span className="error-screen-name">{UNSENT_NAME[unsent.kind]}</span>
          <span className="error-screen-actions"><button className="standard" onClick={() => void copyUnsent()}>Copy its text</button></span>
          {unsentNote && <span className="error-screen-note" role="status">{unsentNote}</span>}
        </li>}
      </ul>}
      <details className="message-details"><summary>Details</summary><pre>{message ? `${errorName}: ${message}` : errorName}</pre></details>
      {asking ? <div className="error-screen-confirm" role="group" aria-label="Confirm">
        <p>{asking}{stale ? " Recovery may still offer its last checkpoint of them." : ""}</p>
        <div className="error-screen-row">
          <button className="standard" autoFocus onClick={() => setLeaving(undefined)}>Cancel</button>
          <button className="destructive" onClick={discard}>{leaving.kind === "quit" ? "Discard and Quit" : "Discard and Reload"}</button>
        </div>
      </div> : <div className="error-screen-row">
        <Btn className={unsaved.length || unsent || verdicts.waiting().length ? "standard" : "primary"} why={wait} onClick={() => leave("reload")}>Reload Window</Btn>
        <button className="quiet" onClick={() => void copied()}>Copy Diagnostics</button>
      </div>}
      {status && <p className="error-screen-status" role="status">{status}</p>}
    </div>
  </main>;
}
