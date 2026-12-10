import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api';
import type { FeedbackMessage } from './inspection';
import RequestChanges from './RequestChanges';
import RequestAnswer from './RequestAnswer';
import { Mark } from './marks';
import { ErrorLine } from './MessageView';
import { Requests, agentName, requestKind } from './requests';
import { INTENT_LABEL } from './inspection';
import { ANSWERS_IN_PANE, answerLine, sentLine, sessionName } from './request-view';
import { LOOK_AT_THE_PANE } from './requests';
import { cannotAsk } from './remote-id';

/** Typing a request again into a pane where it may already be needs the person's word that they looked. */
export function TypeAgain({ onType, busy }: { onType: () => void; busy: boolean }) {
  const [sure, setSure] = useState(false);
  return <span className="type-again">
    <label><input type="checkbox" checked={sure} onChange={event => setSure(event.target.checked)} />I looked at the pane; it is not there</label>
    <button className="quiet" disabled={!sure || busy} title={!sure ? 'Look at the pane first, then tick the box' : undefined} onClick={() => { setSure(false); onType(); }}>Type it again</button>
  </span>;
}

export default function RequestsPanel({ store, path, url, onReveal, onOpenChange, onInspect, onError, note = false, onNoted, details = false }: {
  store: Requests; path?: string; url?: string;
  onReveal: (message: FeedbackMessage) => void;
  onOpenChange: (id: string, path: string) => void;
  onInspect: () => void;
  onError: (error: unknown) => void;
  // The note about this session shows the first time the tab opens; `onNoted` says it has.
  note?: boolean; onNoted?: () => void;
  // Request Details: a session's Rex id shows in its name.
  details?: boolean;
}) {
  const [introduce] = useState(note);
  useEffect(() => { if (introduce) onNoted?.(); }, [introduce, onNoted]);
  const history = useSyncExternalStore(store.subscribe, store.snapshot);
  // Entries left open count as read when Pi finishes while they are open.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    for (const item of history) if (opened.has(item.context.id)) store.markSeen(item.context.id);
  }, [history, opened, store]);
  const requests = history.filter(item => url ? item.context.document.url === url : path && item.context.document.path === path);
  return <section className="request-history" aria-label="Requests for current document">
    {introduce && <p className="request-history-note">Requests sent in this app session, for this document. Pi’s answer to an Explain or Review shows under it when Pi’s turn ends, until Sidelit closes; other answers stay with the agent.</p>}
    {!requests.length && <p className="tree-empty">{path || url ? 'No requests sent for this document yet.' : 'Open a document to see its requests.'}</p>}
    <ul>{requests.map(request => {
      const { context, target, ack } = request;
      const intent = context.intent ?? 'edit';
      return <li key={context.id}><details onToggle={event => {
        const open = event.currentTarget.open;
        setOpened(old => { if (old.has(context.id) === open) return old; const next = new Set(old); if (open) next.add(context.id); else next.delete(context.id); return next; });
        if (open) { onInspect(); store.markSeen(context.id); }
      }}>
        <summary>
          <span className="request-history-heading"><strong>{INTENT_LABEL[intent]}</strong><time dateTime={new Date(request.sentAt).toISOString()} title={new Date(request.sentAt).toLocaleString()}>{new Date(request.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></span>
          <span className="request-history-excerpt">{context.instruction || context.selection.text || 'Document request'}</span>
          <span className="request-history-status"><Mark kind={requestKind(request)} word text={target.route === 'pane' || target.route === 'claude' ? sentLine(request).text : undefined} /></span>
        </summary>
        <div className="request-history-detail">
          <p className="request-history-note">{sessionName(target, history.map(item => item.target), details)}</p>
          {/* The row already says the instruction, or failing that the quote; open, it shows that text in full. */}
          {context.instruction && context.selection.text && <blockquote>{context.selection.text}</blockquote>}
          {context.document.unsaved && <p>Captured from an unsaved draft.</p>}
          {request.message.document.unsavedChanges && <p>Unsaved changes were included.</p>}
          {context.selection.type !== 'document' && <button className="quiet" onClick={() => onReveal(context)}>Reveal selection</button>}
          {request.error && <div className="error" role="status"><ErrorLine text={request.error} details={request.errorDetails} /></div>}
          {request.lost && <p className="request-history-note">Sidelit can no longer follow this {target.route === 'claude' ? 'session' : 'pane'}: {request.lost}</p>}
          {request.away && target.machine && !request.lost && <p className="request-history-note">{cannotAsk(target.machine)}</p>}
          {answerLine(request) && <p className="request-answer-where">{target.route === 'pane' ? ANSWERS_IN_PANE : answerLine(request)}</p>}
          <RequestAnswer request={request} store={store} onError={onError} />
          {ack?.status === 'settled'
            ? <RequestChanges agent={agentName(target)} id={context.id} root={context.projectRoot} machine={target.machine} report={request.report} onOpen={path => onOpenChange(context.id, path)} />
            : <div className="request-history-actions">
              {/* A pane has no receipt: only a request typed for certain has a turn to look for, until the pane changes. */}
              {(target.route !== 'pane' || (ack && !request.lost)) && <button className="quiet" disabled={request.sending || request.checking} title={request.sending ? 'Wait for delivery to finish' : request.checking ? 'Already checking' : undefined} onClick={() => void store.check(context.id)}>{request.checking ? 'Checking…' : target.route === 'pane' ? 'Check the pane' : 'Check receipt'}</button>}
              {/* A request Claude Code's hook may have taken is never sent again; only one that nothing reached. */}
              {!ack && target.route !== 'pane' && (target.route !== 'claude' || requestKind(request) === 'failed') && <button className="quiet" disabled={request.sending || request.checking} title={request.sending ? 'Wait for delivery to finish' : request.checking ? 'Checking the receipt' : undefined} onClick={() => void store.send(context, target, request.message).catch(onError)}>Retry delivery</button>}
              {!ack && target.route === 'pane' && request.error && request.error === LOOK_AT_THE_PANE && <TypeAgain onType={() => void store.send(context, target, request.message, true).catch(onError)} busy={request.sending || request.checking} />}
              {!ack && target.route === 'pane' && requestKind(request) === 'failed' && <button className="quiet" disabled={request.sending} onClick={() => void store.send(context, target, request.message).catch(onError)}>Retry delivery</button>}
            </div>}
          {target.blockId && <button className="quiet" onClick={() => void (target.route === 'pane' ? api.paneFocus(target.id) : api.focusAgent(target.id)).catch(onError)}>Show in Rex</button>}
        </div>
      </details></li>;
    })}</ul>
  </section>;
}
