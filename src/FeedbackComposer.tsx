import { uncoverPassage } from './uncover';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type AgentTarget } from './api';
import { selectionSummary, INTENT_LABEL, type FeedbackMessage, type SelectionRect } from './inspection';

import { intentInstruction } from './review';
import { LOOK_AT_THE_PANE, Requests, agentName, requestKind } from './requests';
import { TypeAgain } from './RequestsPanel';
import { MAX_DRAFT_BYTES } from './changes';
import RequestChanges from './RequestChanges';
import RequestAnswer from './RequestAnswer';
import { copyText, promptFor } from './prompt';
import Menu from './Menu';
import { CLAUDE_MARKERS_IN_CHANGES, CLAUDE_MARKERS_WHY, hasClaudeMarkers, paneWhy, targetBlocked } from './agent-targets';
import { ErrorLine, ErrorText } from './MessageView';
import { Problem } from './messages';
import ProtocolNotice from './ProtocolNotice';
import { Mark } from './marks';
import { answerLine, contextLines, sentLine, sessionChoice, sessionLine, sessionName } from './request-view';
import { cannotAsk, claudeHostOld, claudeThere, machineOf, noPiOn, remotePath } from './remote-id';

/** A whole-document request is titled with the document's name. */
export const documentName = (context: Pick<FeedbackMessage, 'document'>) => context.document.path?.split('/').pop() ?? context.document.url ?? 'Document';

// Save as note's hover text and accessible description in the More menu; the menu also shows a short note under it.
const NOTE_HINT = 'Save as note keeps this on this computer until you remove it. It does not send to Pi.';

/** A pane's state beside its name in the picker. */
// A Claude Code session reached through its Sidelit hook, in any terminal: whether it can take a request now.
const hookNote = (target: AgentTarget) => (target.machine ? ` on ${target.machine}` : '') + ' · Claude Code hook' + (target.busy ? ' · working' : target.why ? ' · not ready' : '');
const paneNote = (target: AgentTarget) => (target.machine ? ` on ${target.machine}` : '') + ' · Rex pane'
  + (target.agent === 'other' ? ' · cannot type here' : target.busy ? ' · working' : target.why ? ' · not ready' : '');

export default function FeedbackComposer({ column = false, context, open, targets, targetId, onTarget, onChange, requests, onClose, onDiscard, loading, targetError, onRefreshTargets, stale, candidate, onReplace, onReveal, anchor, onCollect, savedNote = false, collectionBusy = false, draft, currentDraft, onOpenChange, details = false, here = false, pathInStatus = false, onSetUpAgents, claudeHostOlder = false }: {
  column?: boolean; context: FeedbackMessage; open: boolean; targets: AgentTarget[]; targetId: string;
  onTarget: (id: string) => void; onChange: (change: Partial<FeedbackMessage>) => void;
  requests: Requests; onClose: () => void; onDiscard: () => void;
  loading: boolean; targetError: unknown; onRefreshTargets: () => void; stale: boolean;
  candidate: FeedbackMessage | null; onReplace: () => void; onReveal: () => void; anchor?: SelectionRect;
  onCollect?: (includeDraft: boolean) => Promise<void>; savedNote?: boolean; collectionBusy?: boolean;
  draft?: { text: string; bytes: number }; onOpenChange?: (id: string, path: string) => void;
  // The unsaved changes as they are now; `draft` is what was last shown and may be behind while the person types.
  currentDraft?: () => { text: string; bytes: number } | undefined;
  // Request Details: the technical lines about the selection stand in view.
  details?: boolean;
  // The request's document is the one on screen, so a passage's file name is not said again.
  here?: boolean;
  // The status bar already shows the open document's path, so this panel does not say it again.
  pathInStatus?: boolean;
  // Tools → Set Up Agents…, offered when the session's extension is too old for this app.
  onSetUpAgents?: () => void;
  // The host on the document's machine is from before requests to Claude Code: it knows no setup --claude-requests.
  claudeHostOlder?: boolean;
}) {
  const history = useSyncExternalStore(requests.subscribe, requests.snapshot);
  const attempt = history.find(item => item.context.id === context.id);
  const sending = !!attempt?.sending;
  const ack = attempt?.ack;
  const [collecting, setCollecting] = useState(false);
  // The person asked for the picker while one session was shown as a line.
  const [asked, setAsked] = useState(false);
  // Refresh was chosen after a lookup error: it stays until that lookup ends, so the control is not pulled out from under focus.
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => { if (!loading && !targetError) setRefreshing(false); }, [loading, targetError]);
  // The text box's and the foot section's heights when the request was sent, so the sent view keeps the room they
  // had and sending changes nothing around it. Taken once; a retry does not take them again.
  const [boxHeight, setBoxHeight] = useState<number>();
  const [deliveryHeight, setDeliveryHeight] = useState<number>();
  const delivery = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<unknown>('');
  const [acknowledgedStale, setAcknowledgedStale] = useState(false);
  const [includeDraft, setIncludeDraft] = useState(true);
  const [copied, setCopied] = useState(false);
  const draftFits = !!draft && draft.bytes <= MAX_DRAFT_BYTES;
  const input = useRef<HTMLTextAreaElement>(null);
  const targetSelect = useRef<HTMLSelectElement>(null);
  const sentState = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const intent = context.intent ?? 'edit';
  // A request about a document on another machine goes only to a Pi session there.
  const machine = machineOf(context.document.path);
  // The session as the last list found it. An attempt's own copy is what it was when delivery began.
  const live = targets.find(t => t.id === (attempt?.target.id ?? targetId));
  // The prompt as it will be sent: a document there is named by its path there.
  const sentPrompt = (message: FeedbackMessage) => promptFor(machine && message.document.path ? { ...message, document: { ...message.document, path: remotePath(message.document.path) } } : message);
  const target = attempt?.target ?? live;
  // A session whose extension speaks no protocol this app can use is reached but not sent to.
  const unreachable = loading || !live?.connected || !!live?.protocolProblem || ((live?.route === 'pane' || live?.route === 'claude') && !!live.why);
  // An agent in a Rex pane is typed into; its name is on the button.
  const pane = (attempt?.target ?? live)?.route === 'pane';
  const sendLabel = live?.route === 'pane' ? `Send to ${live.label}` : live?.route === 'claude' ? 'Send to Claude Code' : 'Send to Pi';
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement;
    (input.current ?? sentState.current)?.focus();
    return () => { if (previous?.isConnected) previous.focus?.(); };
  }, [open]);
  // Sending replaces the text box and its buttons, so focus goes to the state instead of the page.
  const sentOnce = !!attempt;
  useEffect(() => {
    if (sentOnce && open && (document.activeElement === document.body || panel.current?.contains(document.activeElement))) sentState.current?.focus({ preventScroll: true });
  }, [sentOnce]);
  // Refresh disables itself while it looks, and the row may turn into the session line when it finds one. If focus
  // was lost to the page meanwhile, it goes to the session line or picker, or failing that to the state.
  const refreshed = useRef(false);
  const refresh = () => { refreshed.current = true; onRefreshTargets(); };
  useEffect(() => {
    if (loading || !refreshed.current) return;
    refreshed.current = false;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at && at !== document.body && at.isConnected) return;
      panel.current?.querySelector<HTMLElement>('.feedback-session-line, .feedback-target select, .feedback-target-row button, .feedback-footer button[aria-label="Refresh Pi sessions"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [loading]);
  const pickTarget = () => { if (targetSelect.current) targetSelect.current.focus(); else setAsked(true); };
  useEffect(() => { if (asked) targetSelect.current?.focus(); }, [asked]);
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
  // Floating over the document, the panel can sit on the passage it is about. Opening it scrolls that passage
  // clear, once per request and only when it is covered.
  const uncovered = useRef('');
  useEffect(() => {
    if (!open || column || !anchor || !panel.current || uncovered.current === context.id) return;
    uncovered.current = context.id;
    uncoverPassage(anchor, panel.current.getBoundingClientRect());
  }, [open, column, anchor, context.id]);
  // The same message Send to Pi would deliver, for any other agent.
  // Attached only if the person was offered them, and as they are when the request leaves.
  const attached = () => {
    // When the current changes are given, they stand, even as none: the draft may be back at the saved text.
    const now = !machine && includeDraft && draftFits ? (currentDraft ? currentDraft() : draft) : undefined;
    return now && now.bytes <= MAX_DRAFT_BYTES ? now.text : undefined;
  };
  const outgoing = () => ({ ...context, document: { ...context.document, unsavedChanges: attached() }, instruction: `${intentInstruction(intent)}\n\n${context.instruction.trim()}`.trim() });
  // Claude Code would read these as its own markers, so the request is not sent to it (Rust refuses it too).
  const marked = live?.route === 'claude' && hasClaudeMarkers(sentPrompt({ ...context, document: { ...context.document, unsavedChanges: !machine && includeDraft && draftFits ? draft?.text : undefined } }));
  // Only in the unsaved changes attached: unticking them is the way.
  const markedWhy = marked && !hasClaudeMarkers(sentPrompt({ ...context, document: { ...context.document, unsavedChanges: undefined } })) ? CLAUDE_MARKERS_IN_CHANGES : CLAUDE_MARKERS_WHY;
  const copyPrompt = async () => {
    if (intent === 'edit' && !context.instruction.trim()) { setError(new Problem('Add a change instruction before copying.')); return; }
    setError('');
    try { await copyText(promptFor(outgoing())); setCopied(true); }
    catch (error) { setError(error); }
  };
  useEffect(() => { setCopied(false); }, [context.instruction, context.intent, includeDraft]);
  const send = async (again = false) => {
    if (savedNote || collecting || sending || attempt?.checking || ack || unreachable || !live || (intent === 'edit' && !context.instruction.trim()) || (!attempt && stale && !acknowledgedStale)) return;
    if (new TextEncoder().encode(context.instruction).length > 7400) { setError(new Problem('The instruction is too long. Shorten it before sending.')); return; }
    if (live.route === 'claude' && hasClaudeMarkers(sentPrompt(outgoing()))) { setError(new Problem(`${hasClaudeMarkers(sentPrompt({ ...outgoing(), document: { ...context.document, unsavedChanges: undefined } })) ? CLAUDE_MARKERS_WHY : CLAUDE_MARKERS_IN_CHANGES}.`)); return; }
    setError('');
    if (input.current) { setBoxHeight(input.current.offsetHeight); setDeliveryHeight(delivery.current?.offsetHeight); }
    try {
      await requests.send(context, live, outgoing(), again);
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
    : marked ? markedWhy
    : !attempt && stale && !acknowledgedStale ? 'Tick Send the captured version first'
    : undefined;
  const choice = sessionChoice(targets, targetId, loading, asked);
  const lines = contextLines(context);
  const state = attempt ? sentLine(attempt) : undefined;
  const mayBeThere = pane && !ack && attempt?.error === LOOK_AT_THE_PANE;
  const collect = async () => {
    if (!onCollect || collecting || collectionBusy || sending || attempt) return;
    setCollecting(true); setError('');
    try { await onCollect(includeDraft && draftFits); } catch (error) { setError(error); }
    finally { setCollecting(false); }
  };
  return <section ref={panel} className="feedback-panel" hidden={!open} aria-label="Sidelit request" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 't') { event.preventDefault(); pickTarget(); }
  }}>
    <div className="feedback-heading">{attempt
      ? <span className="feedback-kind">{INTENT_LABEL[intent]}</span>
      : <div role="group" aria-label="Request intent">
        {(['explain', 'review', 'edit'] as const).map(value => <button key={value} aria-pressed={intent === value} disabled={collecting} title={collecting ? 'Saving the note' : undefined} onClick={() => onChange({ intent: value })}>{INTENT_LABEL[value]}</button>)}
      </div>}<button title="Hide" onClick={onClose}>Hide</button></div>
    <div className="feedback-body"><div className="feedback-context">
      <strong>{context.selection.type === 'element' ? `${context.selection.tag ?? 'Element'}${context.selection.id ? '#' + context.selection.id : ''}` : context.selection.type === 'document' ? documentName(context) : selectionSummary(context.selection)}</strong>
      {context.selection.type === 'document' && <span>Whole document</span>}
      {context.selection.type !== 'document' && !here && <span className="feedback-document" title={context.document.path ?? context.document.url}>{documentName(context)}</span>}
      {details && lines.some(line => !(line.key === 'path' && here && pathInStatus)) && <div className="feedback-lines">{lines.filter(line => !(line.key === 'path' && here && pathInStatus)).map(line => <span key={line.key}>{line.text}</span>)}</div>}
      <details><summary>Attached context{context.selection.truncated ? ' · excerpt shortened' : ''}</summary>
        <p className="feedback-excerpt">{context.selection.text || 'The current document'}</p>
        {!details && lines.map(line => line.key === 'selector' ? <code key={line.key}>{line.text}</code> : <p key={line.key}>{line.text}</p>)}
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
    {attempt
      ? <p className="feedback-sent-instruction" tabIndex={0} style={boxHeight ? { height: boxHeight } : undefined}>{context.instruction || 'No additional instruction'}</p>
      : <textarea ref={input} className="field" value={context.instruction} readOnly={collecting} maxLength={6500} onChange={event => onChange({ instruction: event.target.value })} placeholder={intent === 'edit' ? 'What should change?' : intent === 'explain' ? 'What would you like to understand? (optional)' : 'What should Pi look for? (optional)'} aria-label="Request instruction" rows={3} />}
    </div><div ref={delivery} className="feedback-delivery" style={attempt && deliveryHeight ? { minHeight: deliveryHeight } : undefined}>
    {attempt && state && <div className="feedback-sent">
      <span className="feedback-session" tabIndex={0} title={attempt.target.projectRoot}>{sessionLine(attempt.target, targets, details)}</span>
      <div ref={sentState} tabIndex={-1} role="status" className="feedback-state"><Mark kind={state.kind} word text={state.text} />{answerLine(attempt) && <span>{answerLine(attempt)}</span>}</div>
      {attempt.lost && <p className="feedback-notice">Sidelit can no longer follow this {attempt.target.route === 'claude' ? 'session' : 'pane'}: {attempt.lost}</p>}
      {attempt.away && attempt.target.machine && !attempt.lost && <p className="feedback-notice">{cannotAsk(attempt.target.machine)}</p>}
      <RequestAnswer request={attempt} store={requests} onError={setError} />
      {ack?.status === 'settled' && <RequestChanges agent={agentName(attempt.target)} id={context.id} root={context.projectRoot} machine={attempt.target.machine} report={attempt.report} onOpen={path => onOpenChange?.(context.id, path)} />}
    </div>}
    {!savedNote && !attempt && choice.kind === 'line' && <button className="quiet feedback-session-line" title="Choose another session" onClick={() => setAsked(true)}>{sessionLine(choice.target, targets, details)}</button>}
    {!savedNote && !attempt && choice.kind === 'picker' && <div className="feedback-target-row"><label className="feedback-target"><span>{targets.some(t => t.route === 'pane' || t.route === 'claude') ? 'To' : 'Pi'}</span><select ref={targetSelect} className="field" value={targetId} disabled={loading} title={loading ? 'Looking for sessions' : undefined} onChange={event => onTarget(event.target.value)}>
      <option value="">{loading ? 'Finding sessions…' : 'Choose a session…'}</option>
      {targetId && !targets.some(item => item.id === targetId) && <option value={targetId}>The session you chose · no longer connected</option>}
      {targets.map(target => <option key={target.id} value={target.id} title={(target.route === 'pane' || target.route === 'claude') && target.why ? paneWhy(target.why) : target.projectRoot} disabled={!target.connected}>{sessionName(target, targets, details)}{target.route === 'pane' ? paneNote(target) : target.route === 'claude' ? hookNote(target) : target.connected ? target.busy ? ' · busy' : '' : ' · setup needed'}</option>)}
    </select></label><button disabled={loading} title={loading ? 'Looking for sessions' : undefined} onClick={refresh} aria-label="Refresh Pi sessions">Refresh</button></div>}
    {!!(error || attempt?.error || targetError) && <div className="feedback-status error" role="alert">{error ? <ErrorText error={error} doing="finish that" /> : attempt?.error ? <ErrorLine text={attempt.error} details={attempt.errorDetails} /> : <ErrorText error={targetError} doing="look for Pi sessions" />}</div>}
    {copied && !attempt && <div className="feedback-status" role="status">Copied. Paste it into any agent. Sidelit cannot see whether it was sent or tie changes to it.</div>}
    {!savedNote && !loading && !targets.some(t => t.connected) && !targetError && (machine
      ? <div className="feedback-status">{noPiOn(machine)} Claude Code or Codex in a Rex pane on {machine} whose folder holds it can take it too. {claudeHostOlder ? claudeHostOld(machine) : claudeThere(machine)}</div>
      : <div className="feedback-status">No connected Pi session, and no Claude Code or Codex in a Rex pane whose folder holds this document. Run <code>sidelit doctor --project .</code> for Pi's setup steps.</div>)}
    {!savedNote && !attempt && !live && targets.filter(t => t.route === 'claude' && !t.connected && t.why).map(t => <div key={t.id} className="feedback-status">{t.label}: {paneWhy(t.why!)}</div>)}
    {!savedNote && !attempt && live?.route === 'pane' && live.why && <div className="feedback-status">{live.label}: {paneWhy(live.why)}</div>}
    {!savedNote && !attempt && live?.route === 'claude' && live.why && <div className="feedback-status">{live.label}: {paneWhy(live.why)}</div>}
    {!savedNote && !attempt && live?.route === 'claude' && !live.why && marked && <div className="feedback-status">{markedWhy}.</div>}
    {!savedNote && !attempt && live?.route === 'claude' && !live.why && !marked && <div className="feedback-status">Sidelit hands the request to the session's Sidelit hook{live.machine ? ` on ${live.machine}` : ''}, which gives it to Claude Code while no turn runs there. Nothing is typed.</div>}
    {!savedNote && !attempt && live?.route === 'pane' && !live.why && <div className="feedback-status">Sidelit pastes the request into the {live.label} pane{live.machine ? ` on ${live.machine}` : ''} and presses Enter, only while it is idle with nothing typed.</div>}
    {!savedNote && !attempt && !loading && choice.kind === 'none' && <div className="feedback-target-row"><span /><button onClick={refresh} aria-label="Refresh Pi sessions">Refresh</button></div>}
    {!savedNote && !loading && targets.filter(t => t.connected).length > 1 && !targetId && <div className="feedback-status">Choose the intended session; several targets match.</div>}
    {!savedNote && !ack && <ProtocolNotice target={live} onSetUpAgents={onSetUpAgents} />}
    <div className="feedback-footer"><button className={!savedNote && !attempt ? 'quiet' : undefined} disabled={sending || collecting} title={sending ? 'Wait for delivery to finish' : collecting ? 'Saving the note' : undefined} onClick={onDiscard}>{savedNote ? 'Cancel changes' : attempt ? 'New request' : 'Discard'}</button><span className="toolbar-space" />
      {!savedNote && !attempt && <Menu items={[
        { label: 'Copy as prompt', onSelect: () => void copyPrompt(), why: collecting ? 'Saving the note' : intent === 'edit' && !context.instruction.trim() ? 'Add a change instruction first' : undefined, title: 'Copy this request as a prompt for Claude Code, Codex, or another agent' },
        ...(onCollect ? [{ label: 'Save as note', onSelect: () => void collect(), why: sending ? 'Wait for delivery to finish' : collecting ? 'Saving the note' : collectionBusy ? 'Notes are still loading or saving' : undefined, title: NOTE_HINT, note: 'Kept on this computer. Not sent to Pi.' }] : []),
      ]} />}
      {onCollect && savedNote && <button className="primary" disabled={sending || collecting || collectionBusy} title={sending ? 'Wait for delivery to finish' : collecting ? 'Saving the note' : collectionBusy ? 'Notes are still loading or saving' : undefined} onClick={() => void collect()}>{collecting ? 'Saving…' : 'Save note'}</button>}
      {attempt && !ack && <button disabled={loading} title={loading ? 'Looking for sessions' : 'Look again for the session this request is addressed to. The target does not change.'} onClick={refresh} aria-label="Refresh Pi sessions">Refresh</button>}
      {attempt && !ack && !pane && <button disabled={sending || attempt.checking} title={sending ? 'Wait for delivery to finish' : attempt.checking ? 'Already checking' : undefined} onClick={() => void requests.check(context.id)}>{attempt.checking ? 'Checking…' : 'Check receipt'}</button>}
      {attempt && ack && (!!targetError || refreshing) && <button disabled={loading} onClick={() => { setRefreshing(true); refresh(); }} aria-label="Refresh Pi sessions" title="Look again for Pi sessions">Refresh</button>}
      {attempt && ack && target?.blockId && <button onClick={() => void (target.route === 'pane' ? api.paneFocus(target.id) : api.focusAgent(target.id)).catch(error => setError(error))}>Show in Rex</button>}
      {!savedNote && !attempt && <button className="primary" disabled={(intent === 'edit' && !context.instruction.trim()) || unreachable || marked || sending || collecting || (stale && !acknowledgedStale)} title={sendBlocked} onClick={() => void send()}>{sendLabel}</button>}
      {attempt && !ack && !mayBeThere && (attempt.target.route !== 'claude' || requestKind(attempt) === 'failed') && <button className="primary" disabled={unreachable || sending || attempt.checking || collecting} title={sendBlocked} onClick={() => void send()}>{sending ? 'Sending…' : 'Retry delivery'}</button>}
      {mayBeThere && <TypeAgain busy={sending || !!attempt?.checking || unreachable} onType={() => void send(true)} />}
    </div>
    </div>
  </section>;
}
