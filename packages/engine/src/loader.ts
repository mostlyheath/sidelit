import { expandRow, type ParsedRow } from "./table";
import { expandBlock, prosePreview, unpackBlocks, type ParsedBlock } from "./prose";
import type { Root, TableRow } from "mdast";
import { assemble, compactParagraph, freezeTree, snapshot, type ScorroDocument, type ScorroInput } from "./document";

/** A bounded, provisional first screen. Never use it for navigation or selection. */
export function previewDocument(source: ScorroInput): ScorroDocument | undefined {
  if (source.text.length <= 32768) return;
  const input = snapshot(source);
  const root = prosePreview(input.text);
  if (!root) return;
  freezeTree(root);
  return assemble(input, root, true);
}

export type ParseRequest = { text: string; preview: boolean; proseVersion?: 1 } | { type: "resume" };
export type ParseReply =
  | { type: "pause" }
  | { type: "reset" }
  | { type: "preview"; root: Root }
  | { type: "rows"; rows: ParsedRow[] }
  | { type: "blocks"; children: ParsedBlock[]; prose?: Uint32Array }
  | { type: "complete"; root: Root }
  | { type: "error"; reason: string };

function createWorker() {
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
}

let pending: { worker: Worker; timer: ReturnType<typeof setTimeout> } | undefined;

/** Overlap module startup with opening the reader or choosing a file.
 * An unused worker receives no input and expires if the user cancels. */
export function prepareParser() {
  if (pending) return;
  let worker: Worker;
  try { worker = createWorker(); }
  catch { return; } // A normal open will retry and report any error.
  function discard() {
    if (pending?.worker !== worker) return;
    clearTimeout(pending.timer);
    pending = undefined;
    worker.terminate();
  }
  pending = { worker, timer: setTimeout(discard, 15_000) };
  worker.onerror = event => { event.preventDefault(); discard(); };
}

function takeWorker() {
  if (!pending) return createWorker();
  const { worker, timer } = pending;
  pending = undefined;
  clearTimeout(timer);
  return worker;
}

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
  const worker = takeWorker();
  const children: Root["children"] = [];
  const prose: number[] = [];
  let rows: TableRow[] = [];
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
            children.length = rows.length = prose.length = 0;
            break;
          case "rows":
            for (const source of data.rows) {
              const row = expandRow(input.text, source);
              freezeTree(row);
              rows.push(row);
            }
            break;
          case "blocks": {
            // Keep compact prose runs within a worker batch. A common word
            // in one batch needn't trigger flattening later chapters.
            const first = children.length;
            for (const block of unpackBlocks(data)) {
              if (block.type === "prose") {
                if (children.length > first && prose.at(-1) === children.length) prose[prose.length - 1]++;
                else prose.push(children.length, children.length + 1);
                if (!block.depth && !rows.length) {
                  children.push(compactParagraph(input.text, block));
                  continue;
                }
              }
              const node = expandBlock(input.text, block);
              if (rows.length) {
                if (node.type !== "table") return fail();
                node.children = rows.concat(node.children);
                rows = [];
              }
              freezeTree(node);
              children.push(node);
            }
            break;
          }
          case "pause":
            worker.postMessage({ type: "resume" } satisfies ParseRequest);
            break;
          case "complete":
            if (rows.length) return fail();
            freezeTree(data.root);
            resolve(assemble(input, { ...data.root, children }, false, prose));
            break;
        }
      } catch (error) {
        reject(error);
      }
    };
    worker.postMessage({ text: input.text, preview: !!onPreview, proseVersion: 1 } satisfies ParseRequest);
  }).finally(() => {
    signal.removeEventListener("abort", cancel);
    worker.terminate();
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
  });
}
