import { useEffect, useState } from 'react';
import type { Requests, SentRequest } from './requests';
import { copyText } from './prompt';
import { ANSWER_CUT, ANSWER_NOTE, ANSWER_STOPPED, answerStatus } from './request-view';

/**
 * Pi's answer to an Explain or Review, under the request it answers. One reply to one request, read only: there is
 * nothing here to answer it with. The text is the agent's and untrusted, so it is drawn only as text, its line breaks
 * kept, never as markup. It lives with the request in memory and goes when Sidelit closes.
 */
export default function RequestAnswer({ request, store, onError }: { request: SentRequest; store: Requests; onError: (error: unknown) => void }) {
  const [copied, setCopied] = useState(false);
  const text = request.answer?.state === 'answered' ? request.answer.text ?? '' : undefined;
  useEffect(() => { setCopied(false); }, [text]);
  const status = answerStatus(request);
  if (text === undefined) {
    if (!status) return null;
    return <div className="request-answer-status" role="status">
      <span>{status.text}</span>
      {status.again && <button className="quiet" disabled={request.answering} title={request.answering ? 'Already asking' : 'Ask Pi for its answer again'} onClick={() => void store.answer(request.context.id)}>Ask again</button>}
    </div>;
  }
  return <section className="request-answer" aria-label="Pi’s answer">
    <div className="request-answer-heading">
      <h3>Pi’s answer</h3>
      <button className="quiet" data-copied={copied || undefined} onClick={() => void copyText(text).then(() => setCopied(true), onError)}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
    <div className="request-answer-text" tabIndex={0}>{text}</div>
    {request.answer?.stopped && <p className="request-answer-note">{ANSWER_STOPPED}</p>}
    {request.answer?.cut && <p className="request-answer-note">{ANSWER_CUT}</p>}
    <p className="request-answer-note">{ANSWER_NOTE}</p>
  </section>;
}
