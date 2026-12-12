import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, type AgentTarget } from './api';
import { selectionSummary, INTENT_LABEL, type FeedbackMessage } from './inspection';
import { batchMessage, claudeNotesWhy, MAX_REVIEW_NOTES, NOTES_LEFT_ALONE, notesAgent, type ReviewNotes } from './review';
import RequestChanges from './RequestChanges';
import { copyText, promptFor } from './prompt';
import Menu from './Menu';
import { Waiting } from './marks';
import { ErrorLine, ErrorText } from './MessageView';
import { explainError, sentence } from './messages';
import { claudeNotesLine, NO_SESSION_FOR_NOTES, notesHeading, notesSendLabel, noteStatus, sessionChoice, sessionLine, sessionName, showProjectHeadings, TURN_ENDED } from './request-view';
import { nextTarget, paneWhy, rememberTarget, rememberedTarget, targetBlocked, targetKey } from './agent-targets';

// A Claude Code session reached through its Sidelit hook: whether it can take the notes now, as the composer says it.
const hookNote = (target: AgentTarget) => ' · Claude Code hook' + (target.busy ? ' · working' : target.why ? ' · not ready' : '');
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
  // Claude Code sessions whose folder holds the documents of the notes chosen (or, before any is ticked, of the
  // project's notes), listed by Rust only when a session of this feature runs or requests are on. A notice that is no
  // destination is said, never offered.
  const [hooked, setHooked] = useState<AgentTarget[]>([]);
  const [hookLoading, setHookLoading] = useState(false);
  const about = chosen.length ? chosen : record.notes.filter(note => (note.projectRoot ?? '') === (project ?? ''));
  const paths = [...new Set(about.flatMap(note => note.document.path ? [note.document.path] : []))];
  const pageRoot = about.some(note => !note.document.path) ? project : undefined;
  const placesKey = JSON.stringify([paths, pageRoot ?? null]);
  useEffect(() => {
    if (!open || (!paths.length && !pageRoot)) { setHooked([]); return; }
    let alive = true;
    setHookLoading(true);
    void api.claudeNoteTargets(paths, pageRoot).then(list => { if (alive) setHooked(list); }).catch(() => { if (alive) setHooked([]); })
      .finally(() => { if (alive) setHookLoading(false); });
    return () => { alive = false; setHookLoading(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, placesKey, refresh]);
  const listed = useMemo(() => [...targets, ...hooked.filter(t => t.connected)], [targets, hooked]);
  const hookNotices = hooked.filter(t => !t.connected && t.why);
  // Preselected only when one destination of all the lists matches: nothing is chosen for the person among several.
  useEffect(() => {
    if (!loading && !hookLoading && !chosenByPerson.current) setTargetId(nextTarget('', false, listed, rememberedTarget(targetKey(project)), project));
  }, [listed, loading, hookLoading, project]);
  const target = listed.find(t => t.id === (attempt?.target ?? targetId));
  const route = attempt ? attempt.route : target?.route === 'claude' ? 'claude' as const : undefined;
  const agent = notesAgent(route);
  // The button and the help name the destination chosen, and no agent while none is.
  const chosenAgent = attempt || target ? agent : undefined;
  // Said before anything is sent: Claude Code would read these as its own markers, or they are past its bound.
  const claudeWhy = !attempt && route === 'claude' && prepared.message ? claudeNotesWhy(prepared.message) : undefined;
  const lost = store.lost();
  const choice = sessionChoice(listed, targetId, loading, asked);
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
    void api.agentTargets(project).then(list => { if (alive) setTargets(list); })
      .catch(error => { if (alive) setTargetError(error); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, project, refresh]);
  // Followed in the same 1.5-second loop as a request: Pi's until its turn ended, Claude Code's until it is final.
  const following = store.following();
  useEffect(() => {
    if (!open || busy || !following) return;
    const timer = setTimeout(() => { void store.checkStatus().catch(() => {}); }, 1500);
    return () => clearTimeout(timer);
  }, [open, busy, attempt, store, following]);
  // A batch that may have reached Claude Code's hook is only checked, never sent again.
  const uncertainForClaude = !!attempt && !attempt.ack && attempt.route === 'claude';
  // Why Send is off, for its hover text.
  const sendBlocked = !ready ? 'Notes are still loading'
    : busy ? 'Wait for the current step to finish'
    : attempt?.ack ? 'This batch was delivered'
    : uncertainForClaude ? 'It may have reached Claude Code, so it is not sent again. Check the receipt'
    : !prepared.message ? (prepared.error || 'Select at least one note first')
    : loading ? 'Looking for sessions'
    : targetBlocked(attempt?.target ?? targetId, target) ? targetBlocked(attempt?.target ?? targetId, target)
    : claudeWhy ? claudeWhy
    : stale && !acknowledged ? 'Tick Send the captured versions first'
    : undefined;
  const send = () => {
    if (!prepared.message || !target?.connected || target.protocolProblem || loading || busy || (stale && !acknowledged) || uncertainForClaude || claudeWhy) return;
    if (target.route === 'claude' && target.why) return;
    void store.send(attempt?.target ?? targetId, prepared.message, () => acknowledged || !chosen.some(isStale), route).catch(() => {});
  };
  const copyPrompt = async () => {
    if (!prepared.message) return;
    setCopyError('');
    try { await copyText(promptFor(prepared.message)); setCopied('Copied. Paste it into any agent. Sidelit cannot see whether it was sent.'); }
    catch (error) { setCopied(''); setCopyError(error); }
  };
  useEffect(() => { setCopied(''); setCopyError(''); }, [prepared.message]);
  const clearAttempt = async () => {
    if (await confirm('Remove attempted notes?', `This removes these notes and their local delivery record. It does not cancel work already received by ${agent}. An uncertain delivery may already be ${route === 'claude' ? 'in Claude Code' : 'queued'}.`)) {
      await store.clearAttempt(); setSelected([]);
    }
  };
  const clear = async () => {
    if (await confirm('Delete all saved review notes?', 'This deletes the local notes and delivery record. It does not change documents or cancel work an agent already received.')) {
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
        <p className="review-help">Notes are saved on this computer until removed, with private OS permissions but not encrypted. Nothing sends automatically; {chosenAgent ? `Send to ${chosenAgent}` : 'Send'} sends only the notes you tick.</p>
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
      {attempt && <div className="feedback-target-row"><span className="feedback-session" tabIndex={0} title={target ? sessionLine(target, listed, details) : attempt.target + ' · disconnected'}>{target ? sessionLine(target, listed, details) : attempt.target + ' · disconnected'}</span>{(!attempt.ack || !!targetError || refreshing) && <button disabled={loading || busy} title={loading ? 'Looking for sessions' : 'Look again for the session this batch is addressed to. The target does not change.'} onClick={() => { setRefreshing(true); setRefresh(n => n + 1); }} aria-label="Refresh sessions for notes">Refresh</button>}</div>}
      {!attempt && choice.kind === 'none' && !loading && <div className="feedback-target-row"><span /><button disabled={busy} onClick={() => setRefresh(n => n + 1)} aria-label="Refresh sessions for notes">Refresh</button></div>}
      {!attempt && choice.kind === 'line' && <button className="quiet feedback-session-line" title="Choose another session" onClick={() => setAsked(true)}>{sessionLine(choice.target, listed, details)}{choice.target.route === 'claude' ? hookNote(choice.target) : ''}</button>}
      {!attempt && choice.kind === 'picker' && <div className="feedback-target-row"><label className="feedback-target"><span>To</span><select ref={picker} className="field" aria-label="Session for notes" value={targetId} disabled={busy || loading} title={loading ? 'Looking for sessions' : busy ? 'Wait for the current step to finish' : undefined} onChange={e => { chosenByPerson.current = true; choices.current.set(project ?? '', e.target.value); setTargetId(e.target.value); if (project) rememberTarget(targetKey(project), e.target.value); }}>
        <option value="">{loading ? 'Finding sessions…' : 'Choose a session…'}</option>
        {targetId && !listed.some(item => item.id === targetId) && <option value={targetId}>The session you chose · no longer connected</option>}
        {listed.map(target => target.route === 'claude'
          ? <option key={target.id} value={target.id} title={target.why ? paneWhy(target.why) : target.projectRoot}>{sessionName(target, listed, details)}{hookNote(target)}</option>
          : <option key={target.id} value={target.id} disabled={!target.connected}>{sessionName(target, listed, details)} · {target.projectRoot}{target.connected ? target.busy ? ' · busy' : '' : ' · setup needed'}</option>)}
      </select></label><button disabled={loading || busy} title={loading ? 'Looking for sessions' : busy ? 'Wait for the current step to finish' : undefined} onClick={() => setRefresh(n => n + 1)} aria-label="Refresh sessions for notes">Refresh</button></div>}
      {!attempt?.ack && <ProtocolNotice target={target} onSetUpAgents={onSetUpAgents} />}
      {!attempt && !target && hookNotices.map(t => <div key={t.id} className="feedback-status">{t.label}: {paneWhy(t.why!)}</div>)}
      {!attempt && target?.route === 'claude' && target.why && <div className="feedback-status">{target.label}: {paneWhy(target.why)}</div>}
      {!attempt && target?.route === 'claude' && !target.why && claudeWhy && <div className="feedback-status" role="status">{claudeWhy}.</div>}
      {!attempt && target?.route === 'claude' && !target.why && !claudeWhy && <div className="feedback-status">Sidelit hands the notes to the session's Sidelit hook as one request, which gives them to Claude Code while no turn runs there. Nothing is typed.</div>}
      <div className="feedback-footer">
        {attempt && <button className="destructive" disabled={busy} title={busy ? 'Wait for the current step to finish' : undefined} onClick={() => void clearAttempt().catch(() => {})}>Remove attempted notes</button>}
        <span className="toolbar-space" />
        <Menu items={[
          { label: 'Copy', onSelect: () => void copyPrompt(), why: prepared.message ? undefined : 'Select at least one note first', title: 'Copy the selected notes as one prompt for Claude Code, Codex, or another agent' },
          ...(onExport ? [{ label: 'Export', onSelect: () => onExport(chosen.length ? chosen : record.notes), why: !ready ? 'Notes are still loading' : !record.notes.length ? 'There are no notes to export' : undefined, title: chosen.length ? 'Save a Markdown copy of the selected notes as a new file' : 'Save a Markdown copy of all notes as a new file' }] : []),
          { label: 'Delete all', destructive: true, onSelect: () => void clear().catch(() => {}), why: busy ? 'Wait for the current step to finish' : ready && !record.notes.length ? 'There are no notes to delete' : undefined, title: 'Delete every saved note and its delivery record, after confirming' },
        ]} />
        <button className="primary" disabled={!ready || busy || loading || hookLoading || !prepared.message || !target?.connected || !!attempt?.ack || (stale && !acknowledged) || uncertainForClaude || !!claudeWhy || (target.route === 'claude' && !!target.why)} title={sendBlocked} onClick={send}>{notesSendLabel(chosen.length, { busy, attempted: !!attempt, delivered: !!attempt?.ack }, chosenAgent)}</button>
      </div>
      {attempt && <div className="feedback-status" role="status">{attempt.route === 'claude' ? claudeNotesLine(attempt.ack, lost) : <>{!attempt.ack ? 'Delivery unconfirmed. Check the receipt or retry the same fixed batch.' : attempt.ack.status === 'settled' ? TURN_ENDED + '.' : attempt.ack.status === 'received' ? 'Pi received the batch; waiting for acceptance.' : 'Pi accepted the batch. Acceptance does not mean the work is finished.'}{attempt.ack && ' Answers appear in Pi.'}</>}
        {!attempt.ack && !lost && <button disabled={busy} title={busy ? 'Wait for the current step to finish' : undefined} onClick={() => void store.checkStatus().catch(() => {})}>Check receipt</button>}
        {attempt.ack?.status === 'settled' && <RequestChanges key={attempt.ack.revision ?? ''} revision={attempt.route === 'claude' ? attempt.ack.revision : undefined} agent={agent} id={attempt.message.id} root={attempt.message.projectRoot} onOpen={path => onOpenChange?.(attempt.message.id, path)} />}
        {target?.blockId && <button onClick={() => void api.focusAgent(target.id).catch(e => setTargetError(e))}>Show in Rex</button>}
      </div>}
      {!!(error || targetError || copyError) && <div className="feedback-status error" role="alert">{error ? <ErrorLine text={error} details={errorDetails} /> : targetError ? <ErrorText error={targetError} doing="look for sessions" /> : <ErrorText error={copyError} doing="copy the prompt" />}</div>}
      {!loading && ready && !listed.some(target => target.connected) && <p className="feedback-status">{NO_SESSION_FOR_NOTES}{onSetUpAgents && <> <button onClick={onSetUpAgents}>Set Up Agents…</button></>}</p>}
      {copied && <p className="feedback-status" role="status">{copied}</p>}
    </div>
  </section>;
}
