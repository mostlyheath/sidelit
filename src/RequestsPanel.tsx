import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api';
import type { FeedbackMessage } from './inspection';
import RequestChanges from './RequestChanges';
import { Mark } from './marks';
import { ErrorLine } from './MessageView';
import { Requests, requestKind } from './requests';
import { INTENT_LABEL } from './inspection';
import { sessionName } from './request-view';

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
    {introduce && <p className="request-history-note">Requests sent in this app session, for this document. Answers stay in Pi.</p>}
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
          <span className="request-history-status"><Mark kind={requestKind(request)} word /></span>
        </summary>
        <div className="request-history-detail">
          <p className="request-history-note">{sessionName(target, history.map(item => item.target), details)}</p>
          {/* The row already says the instruction, or failing that the quote; open, it shows that text in full. */}
          {context.instruction && context.selection.text && <blockquote>{context.selection.text}</blockquote>}
          {context.document.unsaved && <p>Captured from an unsaved draft.</p>}
          {request.message.document.unsavedChanges && <p>Unsaved changes were included.</p>}
          {context.selection.type !== 'document' && <button className="quiet" onClick={() => onReveal(context)}>Reveal selection</button>}
          {request.error && <div className="error" role="status"><ErrorLine text={request.error} details={request.errorDetails} /></div>}
          {ack?.status === 'settled'
            ? <RequestChanges id={context.id} root={context.projectRoot} machine={target.machine} report={request.report} onOpen={path => onOpenChange(context.id, path)} />
            : <div className="request-history-actions">
              <button className="quiet" disabled={request.sending || request.checking} title={request.sending ? 'Wait for delivery to finish' : request.checking ? 'Already checking' : undefined} onClick={() => void store.check(context.id)}>{request.checking ? 'Checking…' : 'Check receipt'}</button>
              {!ack && <button className="quiet" disabled={request.sending || request.checking} title={request.sending ? 'Wait for delivery to finish' : request.checking ? 'Checking the receipt' : undefined} onClick={() => void store.send(context, target, request.message).catch(onError)}>Retry delivery</button>}
            </div>}
          {target.blockId && <button className="quiet" onClick={() => void api.focusAgent(target.id).catch(onError)}>Show in Rex</button>}
        </div>
      </details></li>;
    })}</ul>
  </section>;
}
