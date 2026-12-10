import { useMemo, type ReactNode } from 'react';
import { parser } from './fidelity';

/**
 * An agent's answer, drawn as the Markdown it is written in. The text is the agent's and untrusted: it is read by the
 * bundled Markdown parser and built from the elements named here and nothing else, with no attribute taken from the
 * text but a list's first number. A link is its words and, in brackets, where it points, never a link; an image, raw
 * HTML, and every node this file does not name are drawn as their own source text. Nothing is ever set as HTML.
 */
type Node = {
  type: string;
  value?: string;
  children?: Node[];
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  url?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
};

/** Lists and quotes nested deeper than this are drawn as their source. */
export const ANSWER_DEPTH = 8;
/** The elements an answer can be drawn with. A test holds the drawing to this list. */
export const ANSWER_ELEMENTS = ['p', 'h4', 'strong', 'em', 'del', 'code', 'pre', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'div'] as const;

const source = (node: Node, text: string) => {
  const from = node.position?.start.offset;
  const to = node.position?.end.offset;
  return from === undefined || to === undefined ? node.value ?? '' : text.slice(from, to);
};
const words = (node: Node): string => node.value ?? (node.children ?? []).map(words).join('');

function inline(node: Node, text: string, key: number): ReactNode {
  const inside = () => (node.children ?? []).map((child, at) => inline(child, text, at));
  switch (node.type) {
    case 'text': return node.value ?? '';
    case 'strong': return <strong key={key}>{inside()}</strong>;
    case 'emphasis': return <em key={key}>{inside()}</em>;
    case 'delete': return <del key={key}>{inside()}</del>;
    case 'inlineCode': return <code key={key}>{node.value ?? ''}</code>;
    case 'break': return <br key={key} />;
    case 'link': {
      const url = node.url ?? '';
      const shown = words(node);
      const same = !url || url === shown || url === `mailto:${shown}` || url === `http://${shown}`;
      return <span key={key}>{inside()}{!same && <span className="answer-url"> ({url})</span>}</span>;
    }
    default: return source(node, text);
  }
}

function block(node: Node, text: string, key: number, depth: number): ReactNode {
  const inside = () => (node.children ?? []).map((child, at) => inline(child, text, at));
  const blocks = () => (node.children ?? []).map((child, at) => block(child, text, at, depth + 1));
  const asWritten = () => <p key={key}>{source(node, text)}</p>;
  switch (node.type) {
    case 'paragraph': return <p key={key}>{inside()}</p>;
    case 'heading': return <h4 key={key}>{inside()}</h4>;
    case 'code': return <pre key={key}><code>{node.value ?? ''}</code></pre>;
    case 'thematicBreak': return <hr key={key} />;
    case 'blockquote': return depth >= ANSWER_DEPTH ? asWritten() : <blockquote key={key}>{blocks()}</blockquote>;
    case 'list': {
      if (depth >= ANSWER_DEPTH) return asWritten();
      const items = (node.children ?? []).map((item, at) => <li key={at}>
        {typeof item.checked === 'boolean' && <span className="answer-task">{item.checked ? '[x] ' : '[ ] '}</span>}
        {(item.children ?? []).map((child, inner) => block(child, text, inner, depth + 1))}
      </li>);
      return node.ordered ? <ol key={key} start={Number.isSafeInteger(node.start) ? node.start! : 1}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
    case 'table': {
      const [head, ...rows] = node.children ?? [];
      const cells = (row: Node, Cell: 'th' | 'td') => (row.children ?? []).map((cell, at) => <Cell key={at}>{(cell.children ?? []).map((child, inner) => inline(child, text, inner))}</Cell>);
      return <div key={key} className="answer-table"><table>
        {head && <thead><tr>{cells(head, 'th')}</tr></thead>}
        <tbody>{rows.map((row, at) => <tr key={at}>{cells(row, 'td')}</tr>)}</tbody>
      </table></div>;
    }
    default: return asWritten();
  }
}

/** The answer's blocks, or nothing when it cannot be read as Markdown, in which case it is drawn as plain text. */
export function drawAnswer(text: string): ReactNode[] | undefined {
  try {
    const tree = parser.parse(text) as Node;
    return (tree.children ?? []).map((child, at) => block(child, text, at, 0));
  } catch {
    return undefined;
  }
}

export default function AnswerText({ text }: { text: string }) {
  const drawn = useMemo(() => drawAnswer(text), [text]);
  return <div className={drawn ? 'request-answer-text' : 'request-answer-text is-plain'} tabIndex={0}>{drawn ?? text}</div>;
}
