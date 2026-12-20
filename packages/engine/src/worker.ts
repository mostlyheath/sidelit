import type { Root } from "mdast";
import type { ParseReply, ParseRequest } from "./loader";
import { parseReport, parseTree, ReadError } from "./parse";

const send = (message: ParseReply) => self.postMessage(message);
const PREVIEW_LENGTH = 16 * 1024;

function preview(text: string) {
  // Parse a prefix independently, then withhold the final (possibly incomplete)
  // block. The authoritative parse verifies definitions across the complete
  // document. Never reuse provisional nodes in that result.
  try {
    const root = parseTree(text.slice(0, PREVIEW_LENGTH));
    root.children.pop();
    if (root.children.length) send({ type: "preview", root });
  } catch {
    // A prefix can end inside frontmatter. Wait for the authoritative result.
  }
}

// Small structured clones can still fill an entire frame if they queue up.
// Let the reader finish four batches before sending the next group. The
// handshake also works in hidden windows, where animation frames can stop.
function* deliver(root: Root) {
  const blocks = root.children;
  let start = 0;
  let burst = 0;
  while (start < blocks.length) {
    const offset = blocks[start].position!.start.offset!;
    let end = start + 1;
    while (end < blocks.length && end - start < 128 && blocks[end].position!.end.offset! - offset < 32 * 1024) end++;
    send({ type: "blocks", children: blocks.slice(start, end) });
    start = end;
    if (++burst === 4 && start < blocks.length) {
      burst = 0;
      yield;
    }
  }
  send({ type: "complete", root: { ...root, children: [] } });
}

let work: Generator<void> | undefined;
self.onmessage = ({ data }: MessageEvent<ParseRequest>) => {
  try {
    if ("text" in data) {
      if (data.preview && data.text.length > 128 * 1024) preview(data.text);
      work = deliver(parseReport(data.text));
    }
    if (work && !work.next().done) send({ type: "pause" });
    else work = undefined;
  } catch (error) {
    send({ type: "error", reason: error instanceof ReadError ? error.message : "Scorro couldn't parse this document. Use Source to read it." });
  }
};
