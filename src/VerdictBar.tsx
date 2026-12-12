import { useEffect, useRef } from "react";
import type { Document } from "./documents";
import Btn from "./Btn";
import { barWords, MAX_NOTE_CHARS, MAX_NOTES, notesWord, open, sendBackWhy, UNVERIFIED, waiter, type Verdicts, type WaitingReview } from "./verdicts";

const DISMISS_HINT = "The agent gets no verdict and asks in its own terminal";

/** The bar for a review an agent is waiting for: who waits, and the one verdict. */
export function VerdictBar({ review, doc, store, notesOpen, onNotes }: {
  review: WaitingReview; doc: Document; store: Verdicts; notesOpen: boolean; onNotes: () => void;
}) {
  const answering = open(review);
  const written = review.notes.some(n => n.note.trim());
  const sending = review.state === "sending";
  const busy = sending ? "Sending" : undefined;
  return <section className="doc-bar verdict-bar" aria-label="Review bar">
    <div className="doc-bar-body" role="status"><span className="verdict-words">{barWords(review)}</span></div>
    <div className="doc-bar-actions">
      {answering || sending ? <>
        <button aria-pressed={notesOpen} onClick={onNotes}>{review.notes.length ? `Notes (${review.notes.length})` : "Notes"}</button>
        <Btn why={busy} title={DISMISS_HINT} onClick={() => void store.dismiss(review.id, "dismissed")}>Dismiss</Btn>
        <Btn className={written ? "primary" : undefined} why={busy ?? sendBackWhy(review)} onClick={() => void store.send(review.id, "changes")}>Send back with notes</Btn>
        <Btn className={written ? undefined : "primary"} why={busy ?? (review.machine ? UNVERIFIED : undefined)} title={written ? "Notes are not sent with an approval." : undefined}
          onClick={() => void store.send(review.id, "approved", doc)}>Approve</Btn>
      </> : <button onClick={() => store.forget(review.id)}>Done</button>}
    </div>
  </section>;
}

/** The notes on a review, in the panel slot: each with the passage it was written on, editable until the verdict goes. */
export function VerdictNotes({ review, store, open: shown, focus, onClose }: {
  review: WaitingReview; store: Verdicts; open: boolean; focus?: string; onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const editable = open(review);
  useEffect(() => { if (shown && !focus) heading.current?.focus(); }, [shown, focus]);
  useEffect(() => {
    if (shown && focus) list.current?.querySelector<HTMLTextAreaElement>(`textarea[data-note="${CSS.escape(focus)}"]`)?.focus();
  }, [shown, focus]);
  const why = sendBackWhy(review);
  return <section className="review-panel verdict-notes" hidden={!shown} aria-label="Review notes" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
    <h2 ref={heading} tabIndex={-1}>Review notes <span>{notesWord(review.notes.length)}</span></h2>
    <p className="review-help">For {waiter(review)}. Select a passage and choose Note, or add one on the whole document. Notes are kept only until the verdict is sent.</p>
    {review.notes.length > 0 && <ol ref={list} className="verdict-note-list">
      {review.notes.map((note, i) => <li key={note.id}>
        {note.quote ? <blockquote className="verdict-quote" title={note.quote}>{note.quote}</blockquote> : <p className="verdict-whole">On the whole document</p>}
        <textarea className="field" data-note={note.id} aria-label={`Note ${i + 1}`} value={note.note} rows={3} readOnly={!editable}
          maxLength={MAX_NOTE_CHARS} placeholder="What should change?"
          onChange={(e) => store.editNote(review.id, note.id, e.target.value)} />
        {editable && <button className="quiet compact" onClick={() => store.removeNote(review.id, note.id)}>Remove</button>}
      </li>)}
    </ol>}
    <div className="feedback-footer verdict-notes-footer">
      {editable && <Btn className="standard" why={review.notes.length >= MAX_NOTES ? `At most ${MAX_NOTES} notes` : undefined}
        onClick={() => { const id = store.addNote(review.id, ""); if (id) requestAnimationFrame(() => list.current?.querySelector<HTMLTextAreaElement>(`textarea[data-note="${id}"]`)?.focus()); }}>
        Note on the whole document</Btn>}
      <span className="verdict-notes-spacer" />
      <button className="standard" onClick={onClose}>Close</button>
      {editable && <Btn className="primary" why={why} onClick={() => void store.send(review.id, "changes")}>Send back with notes</Btn>}
    </div>
  </section>;
}
