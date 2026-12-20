import type { ScorroAnchor } from "@sidelit/scorro";
import type { Place } from "./surface";

export interface ReadingNote {
  kind: "question" | "thought";
  id: string;
  passage: ScorroAnchor;
  text: string;
  answer?: ScorroAnchor;
}

export interface Annotations {
  highlights: ScorroAnchor[];
  notes: ReadingNote[];
  draft?: ReadingNote;
}

export interface AnnotationData extends Annotations {
  version: 1;
}

export interface LoadedAnnotations {
  id: string;
  token: string | null;
  data: unknown;
  newer?: number;
}

// Only annotations cross the native bridge. Position and bookmarks belong to
// the open tab. Never pin a rendered document, DOM nodes or live ranges here.
export interface ReadingMemory extends Annotations {
  id: string;
  position?: { revision: string; place: Place; bookmarks: number[] };
  update?: (values: Annotations) => void;
}
