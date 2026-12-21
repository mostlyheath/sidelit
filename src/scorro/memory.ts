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
  linkedAnswer?: ScorroAnchor;
}

export interface Annotations {
  highlights: ScorroAnchor[];
  notes: ReadingNote[];
  draft?: ReadingNote;
}

export interface AnnotationData extends Annotations {
  version: 1 | 2;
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
  temporary?: boolean;
  bookmarks?: ReadingBookmark[];
  saveBookmarks?: (bookmarks: ReadingBookmark[]) => void;
  update?: (values: Annotations) => void;
}

export interface ReadingOrigin {
  path: string;
  revision: string;
  place: import("./resume").ReturnPlace;
}

export interface ReadingTarget {
  search?: { text: string; line: number; from?: ReadingOrigin };
  restore?: ReadingOrigin;
  noteId?: string;
  passage?: ScorroAnchor;
  back?: { path: string; noteId: string };
}

export interface ReadingQuestions {
  documents: {
    path: string;
    token?: string;
    id: string;
    questions: { id: string; text: string; answered: boolean; linkedId?: string }[];
  }[];
  truncated: boolean;
}

export interface QuestionLibrary {
  prepare: () => void;
  target?: ReadingTarget;
  questions: { path: string; id: string; text: string }[];
  link: (path: string, id: string, evidence: ScorroAnchor) => Promise<false | (() => Promise<boolean>)>;
  visit: (passage: ScorroAnchor, noteId: string) => void;
}
