import { readAnchor, type ScorroAnchor } from "@sidelit/scorro";
import type { AnnotationData, ReadingNote } from "./memory";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Validate before exposing any of the file. Retain the original objects so a
// later save keeps unknown fields, including fields inside a range or match.
export function decodeAnnotations(id: string, data: unknown): AnnotationData | "newer" | "invalid" {
  if (!record(data)) return "invalid";
  if (typeof data.version === "number" && data.version > 1) return "newer";
  const { highlights, notes, draft } = data;
  if (data.version !== 1 || !Array.isArray(highlights) || !Array.isArray(notes) ||
      highlights.length + notes.length + Number(draft !== undefined) > 512) return "invalid";
  let newer = false;
  function anchor(value: unknown): value is ScorroAnchor {
    const result = readAnchor(value);
    if (result.status === "unsupported") newer = true;
    return result.status === "ok" && result.anchor.id === id;
  }
  const ids = new Set<string>();
  function note(value: unknown, editing = false): value is ReadingNote {
    if (!record(value) || (value.kind !== "question" && value.kind !== "thought") ||
        typeof value.id !== "string" || !value.id.trim() || value.id.length > 128 ||
        ids.has(value.id) || typeof value.text !== "string" || value.text.length > 2048 ||
        (!editing && !value.text.trim()) || !anchor(value.passage)) return false;
    ids.add(value.id);
    return value.answer === undefined || (value.kind === "question" && !editing && anchor(value.answer));
  }
  if (!highlights.every(anchor) || !notes.every(q => note(q)) ||
      (draft !== undefined && !note(draft, true))) return newer ? "newer" : "invalid";
  return data as unknown as AnnotationData;
}
