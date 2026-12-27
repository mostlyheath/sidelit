import { unpackRich, type RichBatch } from "./delivery";
import { expandRow, type ParsedRow } from "./table";
import { isolatedProse, prosePreview, unpackBlocks, type ParsedBlock } from "./prose";
import type { Root, TableRow } from "mdast";
import { assemble, collectBlocks, freezeTree, snapshot, type ScorroDocument, type ScorroInput } from "./document";

/** Try a complete, bounded prose snapshot without starting a worker.
 * A single uncertain block sends the whole input to the ordinary loader. */
export function proseDocument(source: ScorroInput): ScorroDocument | undefined {
  if (!source.text.length || source.text.length > 128 * 1024) return;
  const input = snapshot(source);
  const run = isolatedProse(input.text, 3072);
  if (!run) return;
  // Heading outlines and inline marks cost more than compact text.
  let headings = 0, marks = 0;
  for (const line of run.children) {
    marks += line.marks.length;
    if (marks > 2048 || (line.depth && ++headings > 128)) return;
  }
  const blocks = collectBlocks(input);
  blocks.append(run.children);
  return blocks.finish({ type: "root", position: run.position, children: [] });
}

/** A bounded, provisional first screen. Never use it for navigation or selection. */
export function previewDocument(source: ScorroInput): ScorroDocument | undefined {
  if (source.text.length <= 32768) return;
  const input = snapshot(source);
  const root = prosePreview(input.text);
  if (!root) return;
  freezeTree(root);
  return assemble(input, root, true);
}

export type ParseRequest = { text: string; preview: boolean; proseVersion?: 1 | 2; richVersion?: 1 } | { type: "resume" };
export type ParseReply =
  | { type: "pause" }
  | { type: "reset" }
  | { type: "preview"; root: Root }
  | { type: "rows"; rows: ParsedRow[] }
  | { type: "blocks"; children: ParsedBlock[]; prose?: Uint32Array; rich?: RichBatch }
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
  const blocks = collectBlocks(input);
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
            blocks.reset();
            rows.length = 0;
            break;
          case "rows":
            for (const source of data.rows) {
              const row = expandRow(input.text, source);
              freezeTree(row);
              rows.push(row);
            }
            break;
          case "blocks": {
            if (data.rich) data.children = unpackRich(data.rich);
            const batch = unpackBlocks(data);
            if (rows.length) {
              const table = batch[0];
              if (table?.type !== "table") return fail();
              table.children = rows.concat(table.children);
              rows = [];
            }
            blocks.append(batch);
            break;
          }
          case "pause":
            worker.postMessage({ type: "resume" } satisfies ParseRequest);
            break;
          case "complete":
            if (rows.length) return fail();
            resolve(blocks.finish(data.root));
            break;
        }
      } catch (error) {
        reject(error);
      }
    };
    worker.postMessage({ text: input.text, preview: !!onPreview, proseVersion: 2,
      ...(input.text.length >= 32768 && { richVersion: 1 }) } satisfies ParseRequest);
  }).finally(() => {
    signal.removeEventListener("abort", cancel);
    worker.terminate();
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
  });
}
