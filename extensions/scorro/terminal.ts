import { parseDocument, blockText, findMatches, type ScorroDocument } from "@sidelit/scorro";

let document: ScorroDocument;
export function open(text: string) {
  document = parseDocument({ id: "terminal", revision: "1", text });
  return JSON.stringify(document.root.children.map((node, i) => [node.type, blockText(document, i)]));
}

export function find(query: string) {
  return JSON.stringify(findMatches(document, query));
}
