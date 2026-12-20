import type { ScorroAnchor } from "@sidelit/scorro";

export interface ReadingBookmark {
  passage: ScorroAnchor;
  offset: number;
}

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
  bookmarks?: ReadingBookmark[];
}

export interface LoadedAnnotations {
  id: string;
  token: string | null;
  data: unknown;
  newer?: number;
}

// Never pin a rendered document, DOM nodes or live ranges here. Automatic
// scroll history is separate so forgetting it never removes an explicit mark.
export interface ReadingMemory extends Annotations {
  id: string;
  bookmarks?: ReadingBookmark[];
  saveBookmarks?: (bookmarks: ReadingBookmark[]) => void;
  update?: (values: Annotations) => void;
}
