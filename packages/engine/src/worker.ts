import { packRich } from "./delivery";
import { compactRow } from "./table";
import { expandBlock, packBlocks, type ParsedBlock } from "./prose";
import type { ParseReply, ParseRequest } from "./loader";
import { reportBlocks, parseTree, ReadError, type RegionParser } from "./parse";

// An offline host may supply a parser for independent Markdown regions.
// Keep preview, section verification and delivery identical across hosts.
let region: RegionParser | undefined;
export function useRegionParser(parse: RegionParser) {
  region = parse;
}

const send = (message: ParseReply) => self.postMessage(message);

function preview(text: string) {
  // Parse a prefix independently, then withhold the final (possibly incomplete)
  // block. The authoritative parse verifies definitions across the complete
  // document. Never reuse provisional nodes in that result.
  for (const length of [1024, 16384]) {
    try {
      // The offline worker can reuse the parser instance for later sections.
      // Only the instance is shared. Preview nodes never enter the final tree.
      const root = parseTree(text.slice(0, length), true, region);
      root.children.pop();
      // A short prefix can end inside frontmatter or the first paragraph.
      if (length === 1024 && root.children.length < 2) continue;
      if (root.children.length) send({ type: "preview", root });
      return;
    } catch {
      // If even the longer prefix is incomplete, wait for the final tree.
    }
  }
}

// Small structured clones can still fill an entire frame if they queue up.
// Let the reader finish four batches before sending the next group. The
// handshake also works in hidden windows, where animation frames can stop.
function* deliver(text: string, version: 1 | 2 | undefined, richEnabled: boolean) {
  const packed = version === 1 || version === 2;
  function flush(blocks: ParsedBlock[]) {
    if (!packed) return send({ type: "blocks", children: blocks });
    const { children, prose } = packBlocks(blocks);
    // Nested lists and tables carry many more source points than blocks.
    // Keep small batches and unfamiliar node shapes on structured clone.
    const rich = richEnabled && region && children.length >= 32 && packRich(children);
    if (rich) {
      const transfer = [rich.words.buffer];
      if (prose) transfer.push(prose.buffer);
      self.postMessage({ type: "blocks", children: [], prose, rich } satisfies ParseReply, { transfer });
      return;
    }
    // Each packed batch owns a fresh buffer. Even a retry reparses the text.
    self.postMessage({ type: "blocks", children, prose } satisfies ParseReply, prose && { transfer: [prose.buffer] });
  }
  const parts = reportBlocks(text, region);
  let burst = 0;
  let batch: ParsedBlock[] = [];
  let start = 0;
  for (;;) {
    const part = parts.next();
    if (part.done) {
      if (batch.length) flush(batch);
      send({ type: "complete", root: part.value });
      return;
    }
    if (!part.value) {
      batch = [];
      send({ type: "reset" });
      continue;
    }
    // A section boundary needn't trigger a clone or a round trip. Fill
    // batches across adjacent short sections, retaining both size limits.
    for (let block of part.value) {
      // Older consumers only understand single lines and full references.
      if (version !== 2 && block.type === "prose") {
        const newline = text.indexOf("\n", block.offset);
        if ((newline >= 0 && newline < block.end) ||
            block.marks.some(mark => mark[0] === "linkReference" && mark[3] === mark[2] - 1)) {
          block = expandBlock(text, block);
        }
      }
      const end = block.type === "prose" ? block.end : block.position!.end.offset!;
      const largeTable = block.type === "table" && block.children.length > 1 && end - block.position!.start.offset! >= 8192;
      if (batch.length && (largeTable || batch.length >= 128 || end - start >= 32 * 1024)) {
        flush(batch);
        batch = [];
        if (++burst === 4) {
          burst = 0;
          yield;
        }
      }
      // A single GFM table can exceed the normal batch budget many times
      // over. Send complete rows ahead of the block to bound clone pauses.
      if (largeTable && block.type === "table") {
        let from = 0, cells = 0;
        const rows = block.children;
        for (let i = 0; i < rows.length - 1; i++) {
          cells += rows[i].children.length;
          if (cells < 384) continue;
          send({ type: "rows", rows: rows.slice(from, i + 1).map(compactRow) });
          from = i + 1;
          cells = 0;
          if (++burst >= 2) {
            burst = 0;
            yield;
          }
        }
        if (from) block = { ...block, children: rows.slice(from) };
      }
      if (!batch.length) start = block.type === "prose" ? block.offset : block.position!.start.offset!;
      batch.push(block);
    }
  }
}

let work: Generator<void> | undefined;
self.onmessage = ({ data }: MessageEvent<ParseRequest>) => {
  try {
    if ("text" in data) {
      // Tens of kilobytes of tables or nested lists can require hundreds
      // of milliseconds to parse. Give the opening prose a head start.
      if (data.preview && data.text.length > 32 * 1024) preview(data.text);
      work = deliver(data.text, data.proseVersion, data.richVersion === 1);
    }
    if (work && !work.next().done) send({ type: "pause" });
    else work = undefined;
  } catch (error) {
    send({ type: "error", reason: error instanceof ReadError ? error.message : "Scorro couldn't parse this document. Use Source to read it." });
  }
};
