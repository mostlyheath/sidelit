// Mermaid sources of a chosen size, made the same way every time, for timing the diagram limit. Each kind is one
// that took long to draw for its size when measured; `count` is the number of statements, mostly edges. Pele keeps
// the widths of text it has measured, so a timing that should not reuse them gives each run its own `name` prefix.

const lines = (head: string, count: number, line: (i: number) => string) =>
  head + "\n" + Array.from({ length: count }, (_, i) => line(i)).join("\n");

export const DIAGRAMS: Record<string, (count: number, name?: string) => string> = {
  // One long path.
  chain: (count, n = "A") => lines("flowchart LR", count, (i) => `${n}${i} --> ${n}${i + 1}`),
  // Many crossing edges among a few dozen nodes, which layout works hardest to untangle.
  tangle: (count, n = "N") => lines("flowchart TD", count, (i) => `${n}${i % 60} --> ${n}${(i * 7 + 3) % 60}`),
  // One node with many children.
  fan: (count, n = "L") => lines("flowchart TD", count, (i) => `${n}root --> ${n}${i}`),
  // Edges that skip layers.
  layers: (count, n = "n") => lines("flowchart LR", count, (i) => `${n}${i} --> ${n}${i + 10 + ((i * 13) % 7)}`),
  // States in nested composites, with edges between them.
  states: (count, n = "X") => lines("stateDiagram-v2", count, (i) => i % 10 === 0
    ? `state ${n}${i} {\n ${n}a${i} --> ${n}b${i}\n}`
    : `${n}${i - (i % 10)} --> ${n}${((i * 7) % count) - (((i * 7) % count) % 10)}`),
  // Relationships among classes.
  classes: (count, n = "C") => lines("classDiagram", count, (i) => `${n}${i % 80} --> ${n}${(i * 11 + 3) % 80}`),
  // Entities and relations.
  entities: (count, n = "E") => lines("erDiagram", count, (i) => `${n}${i % 60} ||--o{ ${n}${(i * 7 + 1) % 60} : r${i}`),
  // Messages between participants.
  sequence: (count, n = "P") => lines("sequenceDiagram", count, (i) => `${n}${i % 10}->>${n}${(i + 3) % 10}: m${i}`),
};

/** Subgraphs nested `depth` deep, each holding an edge, and `edges` more between them: the slowest kind measured. */
export function nestedGroups(depth: number, edges: number, n = "G") {
  const open = Array.from({ length: depth }, (_, g) => `subgraph ${n}${g}\n ${n}x${g} --> ${n}y${g}`).join("\n");
  const between = Array.from({ length: edges }, (_, i) => `${n}x${i % depth} --> ${n}y${(i * 7) % depth}`).join("\n");
  return `flowchart TD\n${open}\n${"end\n".repeat(depth)}${between}`;
}

/** Composite states nested `depth` deep, each holding a transition, and `edges` more between them. */
export function nestedStates(depth: number, edges: number, n = "S") {
  const open = Array.from({ length: depth }, (_, g) => `state ${n}${g} {\n ${n}x${g} --> ${n}y${g}`).join("\n");
  const between = Array.from({ length: edges }, (_, i) => `${n}x${i % depth} --> ${n}y${(i * 7) % depth}`).join("\n");
  return `stateDiagram-v2\n${open}\n${"}\n".repeat(depth)}${between}`;
}
