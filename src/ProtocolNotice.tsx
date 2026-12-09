import type { AgentTarget } from './api';
import { protocolWords } from './agent-targets';

/** Said where a request is sent from when the chosen session's extension speaks no protocol this app can use: which
 * one to update, and, when it is the extension, a way to Set Up Agents. Sending stays off until it is updated. */
export default function ProtocolNotice({ target, onSetUpAgents }: { target?: AgentTarget; onSetUpAgents?: () => void }) {
  if (!target?.connected || !target.protocolProblem) return null;
  const words = protocolWords(target.protocolProblem, target.machine);
  return <div className="feedback-notice" role="status">{words.text}. {words.next}
    {words.setUp && onSetUpAgents && <> <button onClick={onSetUpAgents}>Set Up Agents…</button></>}
  </div>;
}
