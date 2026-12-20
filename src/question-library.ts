import { useEffect, useLayoutEffect, useState } from "react";
import { annotations } from "./annotations";
import { api } from "./api";
import type { ReadingQuestions } from "./scorro/memory";

// Only the visible library or a reader with a selection/linked note needs
// summaries. The index is disposable and never contains document bodies.
export function useQuestionIndex(enabled: boolean, key: string, flush?: () => unknown) {
  const [index, setIndex] = useState<ReadingQuestions>();
  useLayoutEffect(() => index && annotations.redact(index), [index]);
  useEffect(() => {
    if (!enabled) { setIndex(undefined); return; }
    let request = 0;
    const refresh = async () => {
      const current = ++request;
      try {
        await flush?.();
        const result = await api.readingQuestions();
        if (request === current) setIndex(result);
      } catch {
        if (request === current) setIndex({ documents: [], truncated: true });
      }
    };
    void refresh();
    const unsubscribe = annotations.watchQuestions(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      ++request;
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, key]);
  return index;
}
