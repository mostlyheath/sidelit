import { prepareFonts, prepareReader } from "@sidelit/scorro/reader";

export { blocksOf, matchRange, scrollToMatch, mountPage, observePosition, place, prepareDestination, prepareReflow, reveal,
  type Place, type ReadingState, type Stage } from "@sidelit/scorro/reader";

// Only pay for the parser and local fonts when the reader module loads.
if (import.meta.env.SIDELIT_PLATFORM === "embedded") prepareFonts();
else prepareReader();
