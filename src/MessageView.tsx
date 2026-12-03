import { useEffect, useRef, useState } from "react";
import Btn from "./Btn";
import { explainError, type Message, type Queued } from "./messages";

// An error says what happened and what to do, and keeps the system's text one disclosure away.
export function MessageText({ message }: { message: Pick<Message, "text" | "next" | "details"> }) {
  return <>
    <span className="message-sentence">{message.text}{message.next ? ` ${message.next}` : ""}</span>
    {message.details && <details className="message-details"><summary>Details</summary><pre>{message.details}</pre></details>}
  </>;
}

/** A failure shown in place, such as in a dialog: the sentence, what to do, and Details. */
export function ErrorText({ error, doing }: { error: unknown; doing?: string }) {
  return <MessageText message={explainError(error, doing)} />;
}

/** A sentence already worded by Sidelit with the system's text beside it, such as a delivery that may not have arrived. */
export function ErrorLine({ text, details }: { text: string; details?: string }) {
  return <MessageText message={{ text, details }} />;
}

// The mark of each tone is one that exists: a coral diamond for an error, a frost hollow ring for a notice.
const MARK = { error: "mark mark-diamond mark-coral", notice: "mark mark-hollow mark-frost" } as const;

/** Messages that wait. One shows at a time; with more, the bar says how many and steps through them. */
export default function MessageBar({ messages, onDismiss, onDismissAll }: {
  messages: Queued[]; onDismiss: (id: number) => void; onDismissAll: () => void;
}) {
  const [at, setAt] = useState(0);
  const count = useRef(0);
  // A message that arrives is the one to read.
  useEffect(() => { if (messages.length > count.current) setAt(messages.length - 1); count.current = messages.length; }, [messages.length]);
  if (!messages.length) return null;
  const shown = Math.min(at, messages.length - 1);
  const message = messages[shown];
  const many = messages.length > 1;
  const kind = message.tone;
  return <section className={`messages ${kind === "error" ? "error-banner" : "notice-banner"}`} role={kind === "error" ? "alert" : "status"}
    aria-label={many ? `Message ${shown + 1} of ${messages.length}` : kind === "error" ? "Error" : "Notice"}>
    <span className={MARK[kind]} aria-hidden="true" />
    <div className="message-body"><MessageText message={message} /></div>
    <div className="message-actions">
      {many && <>
        <span className="message-count">{shown + 1} of {messages.length}</span>
        <Btn why={shown === 0 ? "This is the first message" : undefined} aria-label="Previous message" onClick={() => setAt(shown - 1)}>Previous</Btn>
        <Btn why={shown === messages.length - 1 ? "This is the last message" : undefined} aria-label="Next message" onClick={() => setAt(shown + 1)}>Next</Btn>
      </>}
      <button aria-label={kind === "error" ? "Dismiss error" : "Dismiss notice"} onClick={() => onDismiss(message.id)}>Dismiss</button>
      {many && <button onClick={onDismissAll}>Dismiss all</button>}
    </div>
  </section>;
}
