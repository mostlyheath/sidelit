import { useEffect, useState } from 'react';
import type { Requests, SentRequest } from './requests';
import { copyText } from './prompt';
import { agentName } from './requests';
import { answerNotes, answerStatus } from './request-view';
import AnswerText from './AnswerText';

/**
 * Pi's or Claude Code's answer to an Explain or Review, under the request it answers. One reply to one request, read only: there is
 * nothing here to answer it with. The text is the agent's and untrusted: `AnswerText` draws it from its Markdown with a
 * fixed list of elements, its line breaks kept, and never sets it as markup. It is kept with the request on this Mac
 * until the history is cleared (`history.rs`), and never anywhere else.
 */
export default function RequestAnswer({ request, store, onError }: { request: SentRequest; store: Requests; onError: (error: unknown) => void }) {
  const [copied, setCopied] = useState(false);
  const text = request.answer?.state === 'answered' ? request.answer.text ?? '' : undefined;
  useEffect(() => { setCopied(false); }, [text]);
  const status = answerStatus(request);
  const name = agentName(request.target);
  const notes = answerNotes(request.target);
  if (text === undefined) {
    if (!status) return null;
    return <div className="request-answer-status" role="status">
      <span>{status.text}</span>
      {status.again && <button className="quiet" disabled={request.answering} title={request.answering ? 'Already asking' : `Ask ${name} for its answer again`} onClick={() => void store.answer(request.context.id)}>Ask again</button>}
    </div>;
  }
  return <section className="request-answer" aria-label={`${name}’s answer`}>
    <div className="request-answer-heading">
      <h3>{name}’s answer</h3>
      <button className="quiet" data-copied={copied || undefined} onClick={() => void copyText(text).then(() => setCopied(true), onError)}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
    <AnswerText text={text} />
    {request.answer?.stopped && <p className="request-answer-note">{notes.stopped}</p>}
    {request.answer?.cut && <p className="request-answer-note">{notes.cut}</p>}
    <p className="request-answer-note">{notes.note}</p>
  </section>;
}
