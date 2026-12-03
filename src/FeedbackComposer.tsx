import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type AgentTarget } from './api';
import { selectionSummary, INTENT_LABEL, type FeedbackMessage, type SelectionRect } from './inspection';

import { intentInstruction } from './review';
import { Requests } from './requests';
import { MAX_DRAFT_BYTES } from './changes';
import RequestChanges from './RequestChanges';
import { copyText, promptFor } from './prompt';
import Menu from './Menu';
import { targetBlocked } from './agent-targets';
import { ErrorLine, ErrorText } from './MessageView';
import { Problem } from './messages';

/** A whole-document request is titled with the document's name. */
export const documentName = (context: Pick<FeedbackMessage, 'document'>) => context.document.path?.split('/').pop() ?? context.document.url ?? 'Document';

// Shown beside Save as note while it is hovered or focused, and as its hover text.
const NOTE_HINT = 'Save as note keeps this on this computer until you remove it. It does not send to Pi.';

export default function FeedbackComposer({ column = false, context, open, targets, targetId, onTarget, onChange, requests, onClose, onDiscard, loading, targetError, onRefreshTargets, stale, candidate, onReplace, onReveal, anchor, onCollect, savedNote = false, collectionBusy = false, draft, onOpenChange }: {
  column?: boolean; context: FeedbackMessage; open: boolean; targets: AgentTarget[]; targetId: string;
  onTarget: (id: string) => void; onChange: (change: Partial<FeedbackMessage>) => void;
  requests: Requests; onClose: () => void; onDiscard: () => void;
  loading: boolean; targetError: unknown; onRefreshTargets: () => void; stale: boolean;
  candidate: FeedbackMessage | null; onReplace: () => void; onReveal: () => void; anchor?: SelectionRect;
  onCollect?: (includeDraft: boolean) => Promise<void>; savedNote?: boolean; collectionBusy?: boolean;
  draft?: { text: string; bytes: number }; onOpenChange?: (id: string, path: string) => void;
}) {
  const history = useSyncExternalStore(requests.subscribe, requests.snapshot);
  const attempt = history.find(item => item.context.id === context.id);
  const sending = !!attempt?.sending;
  const ack = attempt?.ack;
  const [collecting, setCollecting] = useState(false);
  const [noteHint, setNoteHint] = useState(false);
  const [error, setError] = useState<unknown>('');
  const [acknowledgedStale, setAcknowledgedStale] = useState(false);
  const [includeDraft, setIncludeDraft] = useState(true);
  const [copied, setCopied] = useState(false);
  const draftFits = !!draft && draft.bytes <= MAX_DRAFT_BYTES;
  const input = useRef<HTMLTextAreaElement>(null);
  const targetSelect = useRef<HTMLSelectElement>(null);
  const panel = useRef<HTMLElement>(null);
  const intent = context.intent ?? 'edit';
  // The session as the last list found it. An attempt's own copy is what it was when delivery began.
  const live = targets.find(t => t.id === (attempt?.target.id ?? targetId));
  const target = attempt?.target ?? live;
  const unreachable = loading || !live?.connected;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement;
    input.current?.focus();
    return () => { if (previous?.isConnected) previous.focus?.(); };
  }, [open]);
  useEffect(() => { setAcknowledgedStale(false); }, [stale, context.document.revision]);
  useEffect(() => {
    if (!open || !panel.current) return;
    const place = () => {
      const el = panel.current!;
      el.style.removeProperty('top'); el.style.removeProperty('bottom'); el.style.removeProperty('left');
      if (column || innerWidth < 1000 || !anchor) return;
      const h = el.offsetHeight, below = anchor.y + anchor.height + 12;
      const top = below + h < innerHeight - 38 ? below : anchor.y - h - 12;
      if (top < 110) return;
      el.style.top = top + 'px'; el.style.bottom = 'auto';
      el.style.left = Math.max(12, Math.min(innerWidth - el.offsetWidth - 16, anchor.x)) + 'px';
    };
    place(); addEventListener('resize', place);
    const observer = new ResizeObserver(place); observer.observe(panel.current);
    return () => { observer.disconnect(); removeEventListener('resize', place); };
  }, [open, anchor, column]);
  // The same message Send to Pi would deliver, for any other agent.
  const outgoing = () => ({ ...context, document: { ...context.document, unsavedChanges: includeDraft && draftFits ? draft!.text : undefined }, instruction: `${intentInstruction(intent)}\n\n${context.instruction.trim()}`.trim() });
  const copyPrompt = async () => {
    if (intent === 'edit' && !context.instruction.trim()) { setError(new Problem('Add a change instruction before copying.')); return; }
    setError('');
    try { await copyText(promptFor(outgoing())); setCopied(true); }
    catch (error) { setError(error); }
  };
  useEffect(() => { setCopied(false); }, [context.instruction, context.intent, includeDraft]);
  const send = async () => {
    if (savedNote || collecting || sending || attempt?.checking || ack || unreachable || !live || (intent === 'edit' && !context.instruction.trim()) || (!attempt && stale && !acknowledgedStale)) return;
    if (new TextEncoder().encode(context.instruction).length > 7400) { setError(new Problem('The instruction is too long. Shorten it before sending.')); return; }
    setError('');
    try {
      await requests.send(context, live, outgoing());
    } catch (error) { setError(error); }
  };
  // Why Send to Pi is off, for its hover text.
  const sendBlocked = sending ? 'Wait for delivery to finish'
    : ack ? 'This request was delivered. Use New request to ask again'
    : attempt?.checking ? 'Checking the receipt'
    : collecting ? 'Saving the note'
    : intent === 'edit' && !context.instruction.trim() ? 'Add a change instruction first'
    : loading ? 'Looking for sessions'
    : targetBlocked(attempt?.target.id ?? targetId, live) ? targetBlocked(attempt?.target.id ?? targetId, live)
    : !attempt && stale && !acknowledgedStale ? 'Tick Send the captured version first'
    : undefined;
  const collect = async () => {
    if (!onCollect || collecting || collectionBusy || sending || attempt) return;
    setCollecting(true); setError('');
    try { await onCollect(includeDraft && draftFits); } catch (error) { setError(error); }
    finally { setCollecting(false); }
  };
  return <section ref={panel} className="feedback-panel" hidden={!open} aria-label="Sidelit request" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 't') { event.preventDefault(); targetSelect.current?.focus(); }
  }}>
    <div className="feedback-heading"><div role="group" aria-label="Request intent">
      {(['explain', 'review', 'edit'] as const).map(value => <button key={value} aria-pressed={intent === value} disabled={!!attempt || collecting} title={attempt ? 'The intent is fixed once delivery starts' : collecting ? 'Saving the note' : undefined} onClick={() => onChange({ intent: value })}>{INTENT_LABEL[value]}</button>)}
    </div><button title="Hide" onClick={onClose}>Hide</button></div>
    <div className="feedback-body"><div className="feedback-context">
      <strong>{context.selection.type === 'element' ? `${context.selection.tag ?? 'Element'}${context.selection.id ? '#' + context.selection.id : ''}` : context.selection.type === 'document' ? documentName(context) : selectionSummary(context.selection)}</strong>
      <span className="feedback-document" title={context.document.path ?? context.document.url}>{context.selection.type === 'document' ? 'Whole document' : documentName(context)}</span>
      <details><summary>Attached context{context.selection.truncated ? ' · excerpt shortened' : ''}</summary>
        <p className="feedback-excerpt">{context.selection.text || 'The current document'}</p>
        <p>{context.document.path ?? context.document.url}</p>
        {context.selection.selector && <code>{context.selection.selector}</code>}
        {context.selection.sourceLine && <p>Possible source line {context.selection.sourceLine} · inferred text match</p>}
        {context.document.capturedAt && <p>Captured {new Date(context.document.capturedAt).toLocaleTimeString()}</p>}
        {context.selection.styles && <pre>{JSON.stringify(context.selection.styles, null, 2)}</pre>}
      </details>
      {context.selection.type !== 'document' && <button className="reveal-selection" onClick={onReveal}>Reveal selection</button>}
    </div>
    {context.document.unsaved && !draft && <p className="feedback-notice">Captured from an unsaved draft that has since been saved or discarded.</p>}
    {draft && !attempt && (draftFits
      ? <label className="feedback-notice feedback-draft"><input type="checkbox" checked={includeDraft} disabled={collecting} onChange={event => setIncludeDraft(event.target.checked)} />Include my unsaved changes, so Pi can see them. They are not on disk, so an edit from Pi can conflict with your draft.</label>
      : <p className="feedback-notice">Your unsaved changes are over 12 KiB, too large to attach. Pi will only see the file on disk. Save first if Pi needs them.</p>)}
    {attempt?.message.document.unsavedChanges && <p className="feedback-notice">Your unsaved changes were sent with this request.</p>}
    {context.document.url && <p className="feedback-notice">Captured from a live page. Its content may have changed since selection.</p>}
    {stale && <div className="feedback-notice" role="status">This capture may no longer match the open document. This request keeps the earlier context.
      {!attempt && !savedNote && <label><input type="checkbox" checked={acknowledgedStale} onChange={e => setAcknowledgedStale(e.target.checked)} />Send the captured version</label>}
    </div>}
    {candidate && !attempt && !collecting && <div className="feedback-notice">New selection: {selectionSummary(candidate.selection)} <button onClick={onReplace}>Use new selection</button></div>}
    {onCollect && !attempt && savedNote && <p className="feedback-status">Save note keeps these changes locally. Send it from Notes.</p>}
    <textarea ref={input} className="field" value={context.instruction} readOnly={!!attempt || collecting} maxLength={6500} onChange={event => onChange({ instruction: event.target.value })} placeholder={intent === 'edit' ? 'What should change?' : intent === 'explain' ? 'What would you like to understand? (optional)' : 'What should Pi look for? (optional)'} aria-label="Request instruction" rows={3} />
    </div><div className="feedback-delivery">{!savedNote && <div className="feedback-target-row"><label className="feedback-target"><span>Pi</span><select ref={targetSelect} className="field" value={attempt?.target.id ?? targetId} disabled={loading || !!attempt} title={attempt ? 'The target is fixed once delivery starts' : loading ? 'Looking for sessions' : undefined} onChange={event => onTarget(event.target.value)}>
      <option value="">{loading ? 'Finding sessions…' : 'Choose a session…'}</option>
      {attempt && !targets.some(item => item.id === attempt.target.id) && <option value={attempt.target.id}>{attempt.target.label}</option>}
      {!attempt && targetId && !targets.some(item => item.id === targetId) && <option value={targetId}>The session you chose · no longer connected</option>}
      {targets.map(target => <option key={target.id} value={target.id} title={target.projectRoot} disabled={!target.connected}>{target.label}{target.blockId ? ' · Rex ' + target.blockId.slice(-8) : ''}{target.connected ? target.busy ? ' · busy' : '' : ' · setup needed'}</option>)}
    </select></label><button disabled={loading} title={loading ? 'Looking for sessions' : attempt ? 'Look again for the session this request is addressed to. The target does not change.' : undefined} onClick={onRefreshTargets} aria-label="Refresh Pi sessions">Refresh</button></div>}
    <div className="feedback-footer"><button className={!savedNote && !attempt ? 'destructive' : undefined} disabled={sending || collecting} title={sending ? 'Wait for delivery to finish' : collecting ? 'Saving the note' : undefined} onClick={onDiscard}>{savedNote ? 'Cancel changes' : attempt ? 'New request' : 'Discard'}</button><span className="toolbar-space" />
      {!savedNote && !attempt && <Menu items={[{ label: 'Copy as prompt', onSelect: () => void copyPrompt(), why: collecting ? 'Saving the note' : intent === 'edit' && !context.instruction.trim() ? 'Add a change instruction first' : undefined, title: 'Copy this request as a prompt for Claude Code, Codex, or another agent' }]} />}
      {onCollect && !attempt && <button className={savedNote ? 'primary' : ''} disabled={sending || collecting || collectionBusy} title={sending ? 'Wait for delivery to finish' : collecting ? 'Saving the note' : collectionBusy ? 'Notes are still loading or saving' : savedNote ? undefined : NOTE_HINT} onMouseEnter={() => setNoteHint(true)} onMouseLeave={() => setNoteHint(false)} onFocus={() => setNoteHint(true)} onBlur={() => setNoteHint(false)} onClick={() => void collect()}>{collecting ? 'Saving…' : savedNote ? 'Save note' : 'Save as note'}</button>}
      {!savedNote && <button className="primary" disabled={(intent === 'edit' && !context.instruction.trim()) || unreachable || sending || !!attempt?.checking || collecting || !!ack || (!attempt && stale && !acknowledgedStale)} title={sendBlocked} onClick={() => void send()}>{sending ? 'Sending…' : ack ? 'Sent' : attempt ? 'Retry delivery' : 'Send to Pi'}</button>}
    </div>
    {noteHint && onCollect && !attempt && !savedNote && <p className="feedback-status" role="status">{NOTE_HINT}</p>}
    {copied && !attempt && <div className="feedback-status" role="status">Copied. Paste it into any agent. Sidelit cannot see whether it was sent or tie changes to it.</div>}
    {ack && <div className="feedback-status" role="status">{ack.status === 'settled'
      ? 'Pi finished its turn, which does not mean the request succeeded. Answers are in Pi.'
      : `${ack.status === 'received' ? (ack.delivery === 'queued' ? 'Queued for Pi’s next turn' : 'Received · awaiting Pi acceptance') : 'Pi is working on the request'}. Answers appear in Pi.`}
      {ack.status === 'settled' && <RequestChanges id={context.id} root={context.projectRoot} report={attempt?.report} onOpen={path => onOpenChange?.(context.id, path)} />}
      {target?.blockId && <button onClick={() => void api.focusAgent(target.id).catch(error => setError(error))}>Show in Rex</button>}
    </div>}
    {attempt && !ack && <button disabled={sending || attempt.checking} title={sending ? 'Wait for delivery to finish' : attempt.checking ? 'Already checking' : undefined} onClick={() => void requests.check(context.id)}>{attempt.checking ? 'Checking…' : 'Check receipt'}</button>}
    {!!(error || attempt?.error || targetError) && <div className="feedback-status error" role="alert">{error ? <ErrorText error={error} doing="finish that" /> : attempt?.error ? <ErrorLine text={attempt.error} details={attempt.errorDetails} /> : <ErrorText error={targetError} doing="look for Pi sessions" />}</div>}
    {!savedNote && !loading && !targets.some(t => t.connected) && !targetError && <div className="feedback-status">No connected Pi session. Run <code>sidelit doctor --project .</code> in Rex for setup steps.</div>}
    {!savedNote && !loading && targets.filter(t => t.connected).length > 1 && !targetId && <div className="feedback-status">Choose the intended session; several targets match.</div>}
    </div>
  </section>;
}
