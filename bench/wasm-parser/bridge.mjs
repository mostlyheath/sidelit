import url from "../../packages/engine/wasm/target/wasm32-unknown-unknown/release/scorro_parser.wasm?url";

// One worker per revision. Keep the preview synchronous, then reuse a single
// instance across the section parser's independently verified regions.
let parse, recoverRow;
export const counts = { wasm: 0, js: 0, repairedRows: 0, wasmUnits: 0, jsUnits: 0, declined: 0, maxDeclined: 0 };

export async function prepare() {
  // A stalled optional module must never prevent reading the document.
  // Only the winner of the race can install a parser for this revision.
  if (typeof globalThis.WebAssembly?.instantiateStreaming !== "function") return;
  const request = new AbortController();
  let timer;
  try {
    const result = await Promise.race([
      // Start both requests together, without delaying the ordinary preview.
      Promise.all([
        WebAssembly.instantiateStreaming(fetch(url, { signal: request.signal })),
        import("../../packages/engine/wasm/model.mjs"),
      ]),
      new Promise(resolve => { timer = setTimeout(resolve, 250); }),
    ]);
    if (!result) return request.abort();
    const [wasm, adapter] = result;
    parse = adapter.createParser(wasm.instance);
    recoverRow = adapter.recoverRow;
  } catch {
    // A blocked request, unsupported CSP or compilation failure leaves JS active.
    request.abort();
  } finally {
    clearTimeout(timer);
  }
}

export function regionLimit(jsLimit) {
  return parse ? 4096 : jsLimit;
}

export function region(body, parseMarkdown) {
  // Definitions and references need Scorro's document-wide label tables.
  // Avoid a second pass over HTML and inline math. Allow display fences.
  // Section boundaries can be far apart. Bound the cost of a late decline.
  if (parse && body.length <= 65536 && !/<\/[a-zA-Z][^<>\n]*>|\]\[|\[\^|\]:|\$(?!\$)[^\n$]+\$/.test(body)) {
    try {
      const root = parse(body, (raw, position) => {
        const row = recoverRow(raw, position, parseMarkdown);
        if (row) counts.repairedRows++;
        return row;
      });
      if (root) {
        counts.wasm++;
        counts.wasmUnits += body.length;
        return root;
      }
      counts.declined++;
      counts.maxDeclined = Math.max(counts.maxDeclined, body.length);
    } catch {
      // Discard a trapped instance for the rest of the document.
      parse = undefined;
    }
  }
  if (parse) {
    counts.js++;
    counts.jsUnits += body.length;
  }
}
