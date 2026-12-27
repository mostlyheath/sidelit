export { SCORRO_LIMIT, SCORRO_QUERY_LIMIT, blockText, findMatches, matchTarget, plainText, validMatch, visitParagraph } from "./document";
export type { ScorroInput, ScorroDocument, ScorroHeading, ScorroMatch } from "./document";
export { parseDocument, updateDocument } from "./parse";
export { sourceRanges, matchSourceText, createAnchor, readAnchor, inspectAnchor, resolveAnchor, resolveAnchors } from "./anchors";
export type { ScorroAnchor, Resolution, SourceRange, AnchorReadResult, AnchorInspection, AnchorReason } from "./anchors";
