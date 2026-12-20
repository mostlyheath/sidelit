import { expandBlock, type ParsedBlock } from "./prose";
import type { Root } from "mdast";
import { assemble, freezeTree, snapshot, type ScorroDocument, type ScorroInput } from "./document";

export type ParseRequest = { text: string; preview: boolean } | { type: "resume" };
export type ParseReply =
  | { type: "pause" }
  | { type: "reset" }
  | { type: "preview"; root: Root }
  | { type: "blocks"; children: ParsedBlock[] }
  | { type: "complete"; root: Root }
  | { type: "error"; reason: string };

/**
 * One worker per revision. Terminating it also cancels a synchronous parse inside
 * remark. No file identity leaves this closure, and no worker survives disposal.
 */
export async function loadDocument(
  source: ScorroInput,
  signal: AbortSignal,
  onPreview?: (doc: ScorroDocument) => void,
): Promise<ScorroDocument> {
  const abort = () => new DOMException("Reading was canceled.", "AbortError");
  if (signal.aborted) throw abort();
  const input = snapshot(source);
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const children: Root["children"] = [];
  let cancel: () => void;
  return new Promise<ScorroDocument>((resolve, reject) => {
    cancel = () => reject(abort());
    const fail = () => reject(new Error("Scorro couldn't load this document. Use Source to read it."));
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = event => { event.preventDefault(); fail(); };
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<ParseReply>) => {
      if (signal.aborted) return;
      try {
        switch (data.type) {
          case "error":
            reject(new Error(data.reason));
            break;
          case "preview":
            freezeTree(data.root);
            onPreview?.(assemble(input, data.root, true));
            break;
          case "reset":
            children.length = 0;
            break;
          case "blocks":
            for (const block of data.children) {
              const node = expandBlock(input.text, block);
              freezeTree(node);
              children.push(node);
            }
            break;
          case "pause":
            worker.postMessage({ type: "resume" } satisfies ParseRequest);
            break;
          case "complete":
            freezeTree(data.root);
            resolve(assemble(input, { ...data.root, children }));
            break;
        }
      } catch (error) {
        reject(error);
      }
    };
    worker.postMessage({ text: input.text, preview: !!onPreview } satisfies ParseRequest);
  }).finally(() => {
    signal.removeEventListener("abort", cancel);
    worker.terminate();
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
  });
}
