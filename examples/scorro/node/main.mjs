import { createAnchor, findMatches, parseDocument, resolveAnchor } from "@sidelit/scorro";

const text = "At dusk, we counted **four** lights.";
const first = parseDocument({ id: "field-notes", revision: "1", text });
const [match] = findMatches(first, "four").matches;
const mark = createAnchor(first, match);
const second = parseDocument({ id: first.input.id, revision: "2", text: "Cloud cover cleared.\n\n" + text });
const result = resolveAnchor(second, mark);
console.log(result.status, result.match);
