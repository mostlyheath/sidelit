// The preview bridge's messages, between the window and `sidelit.js` in a page, carry their format in `v`, both ways.
// A message with no `v` is from 0.12's sidelit.js, format 1, which a project may have copied and kept. Fields a reader
// does not know are passed over. A message in a format this app does not read is not acted on, and the preview says
// which to update: Sidelit, when the page's copy is newer, or the copy, when it is older than this app reads.
export const BRIDGE_FORMAT = 1;
export const OLDEST_BRIDGE_FORMAT = 1;

export type BridgeProblem = "newer" | "older";

/** Whether a message from a page's bridge is in a format this app reads. */
export function bridgeProblem(data: unknown): BridgeProblem | undefined {
  const v = data && typeof data === "object" && "v" in data ? (data as { v: unknown }).v : 1;
  if (typeof v !== "number" || !Number.isInteger(v)) return "newer";
  return v > BRIDGE_FORMAT ? "newer" : v < OLDEST_BRIDGE_FORMAT ? "older" : undefined;
}

export const BRIDGE_WORDS: Record<BridgeProblem, string> = {
  newer: "The page's sidelit.js is from a newer Sidelit, so this preview does not use it. Update Sidelit with Sidelit → Check for Updates….",
  older: "The page's sidelit.js is out of date, so this preview does not use it. Copy the current extensions/preview-bridge/sidelit.js into the project.",
};
