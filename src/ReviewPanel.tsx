import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, type AgentTarget } from './api';
import { selectionSummary, INTENT_LABEL, type FeedbackMessage } from './inspection';
import { batchMessage, MAX_REVIEW_NOTES, NOTES_LEFT_ALONE, type ReviewNotes } from './review';
import RequestChanges from './RequestChanges';
import { copyText, promptFor } from './prompt';
import Menu from './Menu';
import { Waiting } from './marks';
import { ErrorLine, ErrorText } from './MessageView';
import { explainError, sentence } from './messages';
import { notesHeading, notesSendLabel, noteStatus, sessionChoice, sessionLine, sessionName, showProjectHeadings, TURN_ENDED } from './request-view';
import { nextTarget, rememberTarget, rememberedTarget, targetBlocked, targetKey } from './agent-targets';
import ProtocolNotice from './ProtocolNotice';

export default function ReviewPanel({ store, open, onClose, onEdit, onReveal, isStale, confirm, onOpenChange, onExport, details = false, onSetUpAgents }: {
  store: ReviewNotes; open: boolean; onClose: () => void;
  onEdit: (note: FeedbackMessage) => void; onReveal: (note: FeedbackMessage) => void;
  isStale: (note: FeedbackMessage) => boolean;
  confirm: (title: string, detail: string) => Promise<boolean>;
  onOpenChange?: (id: string, path: string) => void;
  onExport?: (notes: FeedbackMessage[]) => void;
  // Request Details: a session's Rex id shows in its name.
  details?: boolean;
  // Tools → Set Up Agents…, offered when the session's extension is too old for this app.
  onSetUpAgents?: () => void;
}) {
  const { record, ready, busy, error, errorDetails, newer } = useSyncExternalStore(store.subscribe, store.snapshot);
  const [selected, setSelected] = useState<string[]>([]);
  const [targetId, setTargetId] = useState('');
  const chosenByPerson = useRef(false);
  const [targets, setTargets] = useState<AgentTarget[]>([]);
  const [loading, setLoading] = useState(false);
  const [targetError, setTargetError] = useState<unknown>('');
  const [refresh, setRefresh] = useState(0);
  const [acknowledged, setAcknowledged] = useState(false);
  const [asked, setAsked] = useState(false);
  // Refresh was chosen after a lookup error: it stays until that lookup ends, so the control is not pulled out from under focus.
  const [refreshing, setRefreshing] = useState(false);

  const picker = useRef<HTMLSelectElement>(null);
  const [copied, setCopied] = useState('');
  const [copyError, setCopyError] = useState<unknown>('');
  const heading = useRef<HTMLHeadingElement>(null);
  const { attempt } = record;
  const chosen = useMemo(() => record.notes.filter(note => (attempt ? attempt.message.notes.map(n => n.id) : selected).includes(note.id)), [record.notes, attempt, selected]);
  const prepared = useMemo(() => {
    if (attempt) return { message: attempt.message, error: '' };
    try { return { message: batchMessage(chosen, crypto.randomUUID()), error: '' }; }
    catch (error) { return { message: undefined, error: chosen.length ? sentence(explainError(error, 'prepare the notes')) : '' }; }
  }, [chosen, attempt]);
  // Notes sit under the project they belong to, so each row need not repeat it.
  const groups = useMemo(() => {
    const map = new Map<string, FeedbackMessage[]>();
    for (const note of record.notes) map.set(note.projectRoot ?? '', [...(map.get(note.projectRoot ?? '') ?? []), note]);
    return [...map];
  }, [record.notes]);
  const staleKey = chosen.map(note => note.id + ':' + isStale(note)).join(',');
  const stale = chosen.some(isStale);
  // The chosen notes' project, or the only one there is, so a session can be preselected before anything is ticked.
  const project = chosen[0]?.projectRoot ?? (groups.length === 1 && groups[0][0] ? groups[0][0] : undefined);
  const target = targets.find(t => t.id === (attempt?.target ?? targetId));
  const choice = sessionChoice(targets, targetId, loading, asked);
  useEffect(() => { if (asked) picker.current?.focus(); }, [asked]);
  useEffect(() => { if (!loading && !targetError) setRefreshing(false); }, [loading, targetError]);
  useEffect(() => { setAcknowledged(false); }, [staleKey]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement;
    heading.current?.focus();
    return () => { if (previous?.isConnected) previous.focus?.(); };
  }, [open]);
  // A destination the person chose stays for its project, across closing and reopening Notes and across
  // refreshes. Only a project they have not chosen for starts without one.
  const choices = useRef(new Map<string, string>());
  useEffect(() => {
    const kept = choices.current.get(project ?? '');
    chosenByPerson.current = kept !== undefined;
    setTargetId(kept ?? ''); setTargets([]);
  }, [project]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true); setTargetError('');
    void api.agentTargets(project).then(list => { if (!alive) return; setTargets(list); setTargetId(current => nextTarget(current, chosenByPerson.current, list, rememberedTarget(targetKey(project)), project)); })
      .catch(error => { if (alive) setTargetError(error); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, project, refresh]);
  useEffect(() => {
    if (!open || busy || !attempt?.ack || attempt.ack.status === 'settled') return;
    const timer = setTimeout(() => { void store.checkStatus().catch(() => {}); }, 1500);
    return () => clearTimeout(timer);
  }, [open, busy, attempt, store]);
  // Why Send to Pi is off, for its hover text.
  const sendBlocked = !ready ? 'Notes are still loading'
    : busy ? 'Wait for the current step to finish'
    : attempt?.ack ? 'This batch was delivered'
    : !prepared.message ? (prepared.error || 'Select at least one note first')
    : loading ? 'Looking for sessions'
    : targetBlocked(attempt?.target ?? targetId, target) ? targetBlocked(attempt?.target ?? targetId, target)
    : stale && !acknowledged ? 'Tick Send the captured versions first'
    : undefined;
  const send = () => {
    if (!prepared.message || !target?.connected || target.protocolProblem || loading || busy || (stale && !acknowledged)) return;
    void store.send(attempt?.target ?? targetId, prepared.message, () => acknowledged || !chosen.some(isStale)).catch(() => {});
  };
  const copyPrompt = async () => {
    if (!prepared.message) return;
    setCopyError('');
    try { await copyText(promptFor(prepared.message)); setCopied('Copied. Paste it into any agent. Sidelit cannot see whether it was sent.'); }
    catch (error) { setCopied(''); setCopyError(error); }
  };
  useEffect(() => { setCopied(''); setCopyError(''); }, [prepared.message]);
  const clearAttempt = async () => {
    if (await confirm('Remove attempted notes?', 'This removes these notes and their local delivery record. It does not cancel work already received by Pi. An uncertain delivery may already be queued.')) {
      await store.clearAttempt(); setSelected([]);
    }
  };
  const clear = async () => {
    if (await confirm('Delete all saved review notes?', 'This deletes the local notes and delivery record. It does not change documents or cancel work in Pi.')) {
      await store.clear(); setSelected([]);
    }
  };
  return <section className="review-panel" hidden={!open} aria-label="Notes" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
  }}>
    <div className="feedback-heading"><h2 ref={heading} tabIndex={-1}>Notes <span>{notesHeading(record.notes.length, MAX_REVIEW_NOTES)}</span></h2><button onClick={onClose}>Hide</button></div>
    <div className="feedback-body">
      {ready && record.notes.length > 0 && <details className="review-details"><summary>Details</summary>
        <p className="review-help">Notes are saved on this computer until removed, with private OS permissions but not encrypted. Nothing sends automatically; Send to Pi sends only the notes you tick.</p>
      </details>}
      {!ready && !error && <Waiting word="Loading saved notes…" />}
      {ready && !!newer && <p role="status">{NOTES_LEFT_ALONE}</p>}
      {ready && !newer && !record.notes.length && <p>Select text, then choose <strong>Save as note</strong> in the request to keep it here.</p>}
      {(() => { let n = 0; return groups.map(([root, notes]) => <div key={root} role="group" aria-label={root ? `Notes for ${root}` : 'Notes for live pages'}>
        {root && showProjectHeadings(groups) && <p className="review-project" title={root}><strong>{root.split('/').filter(Boolean).pop() ?? root}</strong><span>{root}</span></p>}
        <ol className="review-list">
          {notes.map(note => {
            const i = n++;
            const status = noteStatus(store.locked(note.id), attempt?.ack);
            return <li key={note.id}>
              <label className="review-note-choice"><input type="checkbox" aria-label={`Select note ${i + 1}`} checked={chosen.some(item => item.id === note.id)} disabled={busy || !!attempt} onChange={e => setSelected(ids => e.target.checked ? [...ids, note.id] : ids.filter(id => id !== note.id))} />
                <span><strong>{i + 1}. {INTENT_LABEL[note.intent ?? 'edit']} · {note.document.path?.split('/').pop() ?? note.document.url}<span className="review-location"> · {status}</span></strong><span>{selectionSummary(note.selection)}</span></span>
              </label>
              <p className="review-instruction">{note.instruction || (note.intent === 'edit' ? 'Needs a change instruction' : 'No additional instruction')}</p>
              {!root && note.document.url && <p className="review-location">{note.document.url}</p>}
              {(isStale(note) || note.document.unsaved || note.document.url) && <p className="review-note-notice"><span className="mark mark-hollow mark-sand" aria-hidden="true" />{isStale(note) ? 'Captured version needs review. ' : ''}{note.document.unsaved ? 'Captured from an unsaved draft. ' : ''}{note.document.url ? 'Live-page content may have changed.' : ''}</p>}
              <div className="review-note-actions">
                <button className="quiet" disabled={busy || store.locked(note.id)} title={store.locked(note.id) ? 'Locked while its delivery is recorded' : busy ? 'Wait for the current step to finish' : undefined} onClick={() => onEdit(note)}>Edit note</button>
                <button className="quiet" onClick={() => onReveal(note)}>{note.selection.type === 'document' ? 'Show document' : 'Reveal'}</button>
                <button className="quiet" disabled={busy || store.locked(note.id)} title={store.locked(note.id) ? 'Locked while its delivery is recorded' : busy ? 'Wait for the current step to finish' : undefined} onClick={() => void store.remove(note.id).catch(() => {})}>Remove</button>
              </div>
            </li>;
          })}
        </ol>
      </div>); })()}
      {prepared.error && <p className="feedback-notice" role="status">{prepared.error}</p>}
      {prepared.message && <details className="review-payload"><summary>Exact payload · {prepared.message.notes.length} notes</summary><pre>{JSON.stringify(prepared.message, null, 2)}</pre></details>}
      {stale && !attempt?.ack && <label className="feedback-notice review-stale"><input type="checkbox" disabled={busy} checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />Send the captured versions (restored, changed, or closed documents)</label>}
    </div>
    <div className="feedback-delivery">
      {attempt && <div className="feedback-target-row"><span className="feedback-session" tabIndex={0} title={target ? sessionLine(target, targets, details) : attempt.target + ' · disconnected'}>{target ? sessionLine(target, targets, details) : attempt.target + ' · disconnected'}</span>{(!attempt.ack || !!targetError || refreshing) && <button disabled={loading || busy} title={loading ? 'Looking for sessions' : 'Look again for the session this batch is addressed to. The target does not change.'} onClick={() => { setRefreshing(true); setRefresh(n => n + 1); }} aria-label="Refresh Pi sessions for notes">Refresh</button>}</div>}
      {!attempt && choice.kind === 'none' && !loading && <div className="feedback-target-row"><span /><button disabled={busy} onClick={() => setRefresh(n => n + 1)} aria-label="Refresh Pi sessions for notes">Refresh</button></div>}
      {!attempt && choice.kind === 'line' && <button className="quiet feedback-session-line" title="Choose another session" onClick={() => setAsked(true)}>{sessionLine(choice.target, targets, details)}</button>}
      {!attempt && choice.kind === 'picker' && <div className="feedback-target-row"><label className="feedback-target"><span>Pi</span><select ref={picker} className="field" aria-label="Pi session for notes" value={targetId} disabled={busy || loading} title={loading ? 'Looking for sessions' : busy ? 'Wait for the current step to finish' : undefined} onChange={e => { chosenByPerson.current = true; choices.current.set(project ?? '', e.target.value); setTargetId(e.target.value); if (project) rememberTarget(targetKey(project), e.target.value); }}>
        <option value="">{loading ? 'Finding sessions…' : 'Choose a session…'}</option>
        {targetId && !targets.some(item => item.id === targetId) && <option value={targetId}>The session you chose · no longer connected</option>}
        {targets.map(target => <option key={target.id} value={target.id} disabled={!target.connected}>{sessionName(target, targets, details)} · {target.projectRoot}{target.connected ? target.busy ? ' · busy' : '' : ' · setup needed'}</option>)}
      </select></label><button disabled={loading || busy} title={loading ? 'Looking for sessions' : busy ? 'Wait for the current step to finish' : undefined} onClick={() => setRefresh(n => n + 1)} aria-label="Refresh Pi sessions for notes">Refresh</button></div>}
      {!attempt?.ack && <ProtocolNotice target={target} onSetUpAgents={onSetUpAgents} />}
      <div className="feedback-footer">
        {attempt && <button className="destructive" disabled={busy} title={busy ? 'Wait for the current step to finish' : undefined} onClick={() => void clearAttempt().catch(() => {})}>Remove attempted notes</button>}
        <span className="toolbar-space" />
        <Menu items={[
          { label: 'Copy', onSelect: () => void copyPrompt(), why: prepared.message ? undefined : 'Select at least one note first', title: 'Copy the selected notes as one prompt for Claude Code, Codex, or another agent' },
          ...(onExport ? [{ label: 'Export', onSelect: () => onExport(chosen.length ? chosen : record.notes), why: !ready ? 'Notes are still loading' : !record.notes.length ? 'There are no notes to export' : undefined, title: chosen.length ? 'Save a Markdown copy of the selected notes as a new file' : 'Save a Markdown copy of all notes as a new file' }] : []),
          { label: 'Delete all', destructive: true, onSelect: () => void clear().catch(() => {}), why: busy ? 'Wait for the current step to finish' : ready && !record.notes.length ? 'There are no notes to delete' : undefined, title: 'Delete every saved note and its delivery record, after confirming' },
        ]} />
        <button className="primary" disabled={!ready || busy || loading || !prepared.message || !target?.connected || !!attempt?.ack || (stale && !acknowledged)} title={sendBlocked} onClick={send}>{notesSendLabel(chosen.length, { busy, attempted: !!attempt, delivered: !!attempt?.ack })}</button>
      </div>
      {attempt && <div className="feedback-status" role="status">{!attempt.ack ? 'Delivery unconfirmed. Check the receipt or retry the same fixed batch.' : attempt.ack.status === 'settled' ? TURN_ENDED + '.' : attempt.ack.status === 'received' ? 'Pi received the batch; waiting for acceptance.' : 'Pi accepted the batch. Acceptance does not mean the work is finished.'}{attempt.ack && ' Answers appear in Pi.'}
        {!attempt.ack && <button disabled={busy} title={busy ? 'Wait for the current step to finish' : undefined} onClick={() => void store.checkStatus().catch(() => {})}>Check receipt</button>}
        {attempt.ack?.status === 'settled' && <RequestChanges id={attempt.message.id} root={attempt.message.projectRoot} onOpen={path => onOpenChange?.(attempt.message.id, path)} />}
        {target?.blockId && <button onClick={() => void api.focusAgent(target.id).catch(e => setTargetError(e))}>Show in Rex</button>}
      </div>}
      {!!(error || targetError || copyError) && <div className="feedback-status error" role="alert">{error ? <ErrorLine text={error} details={errorDetails} /> : targetError ? <ErrorText error={targetError} doing="reach Pi" /> : <ErrorText error={copyError} doing="copy the prompt" />}</div>}
      {!loading && ready && !targets.some(target => target.connected) && <p className="feedback-status">No connected Pi session. Run <code>sidelit doctor --project .</code> for setup steps.</p>}
      {copied && <p className="feedback-status" role="status">{copied}</p>}
    </div>
  </section>;
}
