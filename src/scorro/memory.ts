import type { ScorroAnchor } from "@sidelit/scorro";
import type { Place } from "./surface";

export interface Question {
  passage: ScorroAnchor;
  text: string;
  answer?: ScorroAnchor;
}

// One per open tab. Never pin a rendered document, DOM nodes or live ranges here.
export interface ReadingMemory {
  id: string;
  position?: { revision: string; place: Place; bookmarks: number[] };
  highlights?: ScorroAnchor[];
  questions?: Question[];
  draft?: Question;
}
