import assert from "node:assert/strict";
import { resolve } from "node:path";

// Benchmark-only injection. Preserve the normal preview, section boundary
// validation, compact prose transfers, and late definition checks.
const eager = process.env.VITE_WASM_SINGLE === "1";
export const split = !eager && process.env.VITE_WASM_SPLIT === "1";
export const lazy = !split && !eager;
const route = JSON.stringify(resolve("bench/wasm-parser/route.mjs"));

export function trial(useSplit = split) {
  const single = !useSplit;
  let active = single;
  const bridge = JSON.stringify(resolve("bench/wasm-parser/bridge.mjs"));
  return { name: "scorro-wasm-worker", enforce: "pre", transform(code, id) {
    if (id.endsWith("/bench/wasm-parser/technical.ts")) active = true;
    if (!active) return;
    if (id.endsWith("/bench/wasm-parser/bridge.mjs") && (useSplit || eager)) {
      // Retain the original static adapter in the two earlier comparisons.
      assert.ok(code.includes('import("../../packages/engine/wasm/model.mjs")'));
      return 'import * as adapterModule from "../../packages/engine/wasm/model.mjs";\n' +
        code.replace('import("../../packages/engine/wasm/model.mjs")', 'adapterModule');
    }
    if (id.endsWith("/packages/engine/src/parse.ts")) {
      const next = code.replace("function parseBody(body: string, labels?: Labels) {",
        "$&\n  const root = region(body, parseMarkdown); if (root) return root;");
      assert.notEqual(next, code);
      const limited = next.replace("Math.min(sectionSize, Math.max(probeSize", "Math.min(regionLimit(sectionSize), Math.max(probeSize");
      assert.notEqual(limited, next);
      return "import { region, regionLimit } from " + bridge + ";\n" + limited;
    }
    if (!id.endsWith("/packages/engine/src/worker.ts")) return;
    const next = code
      .replace("self.onmessage = (", "self.onmessage = async (")
      .replace("if (data.preview &&", single ? "const loading = eligible(data.text) ? prepare() : undefined; if (data.preview &&" :
        "const loading = prepare(); if (data.preview &&")
      .replace("work = deliver(data.text,", "if (loading) await loading; work = deliver(data.text,")
      .replace('type: "complete", root: part.value', '$&, counts');
    assert.ok(next.includes("await loading") && next.includes("const loading") && next.includes("part.value, counts"));
    const check = single ? "import { eligible } from " + route + ";\n" : "";
    return check + 'import { prepare, counts } from ' + bridge + ';\n' + next;
  } };
}

// Keep the ordinary worker byte-for-byte unchanged on the prose path. A
// prepared worker has received no input and can be discarded safely.
export function router(useSplit = split) {
  if (!useSplit) return;
  return { name: "scorro-wasm-router", enforce: "pre", transform(code, id) {
    if (!id.endsWith("/packages/engine/src/loader.ts")) return;
    const next = code.replace("function takeWorker() {", `function takeWorker(text: string) {
      if (eligible(text)) {
        if (pending) {
          clearTimeout(pending.timer);
          pending.worker.terminate();
          pending = undefined;
        }
        return new Worker(new URL("../../../bench/wasm-parser/technical.ts", import.meta.url), { type: "module" });
      }`).replace("const worker = takeWorker();", "const worker = takeWorker(input.text);");
    assert.ok(next.includes("eligible(text)") && next.includes("takeWorker(input.text)"));
    return "import { eligible } from " + route + ";\n" + next;
  } };
}

// Compare two otherwise identical Wasm builds. Keep the existing message
// order, pause/resume protocol and separate row and compact prose transfers.
export function delivery() {
  const codec = JSON.stringify(resolve("bench/wasm-parser/delivery.mjs"));
  return { name: "scorro-rich-delivery", enforce: "pre", transform(code, id) {
    if (id.endsWith("/packages/engine/src/worker.ts")) {
      const next = code.replace("const { children, prose } = packBlocks(blocks);", `$&
      const rich = counts.wasm && packRich(children);
      if (rich) {
        counts.packedNodes = (counts.packedNodes ?? 0) + rich.count;
        const transfer = [rich.words.buffer];
        if (prose) transfer.push(prose.buffer);
        self.postMessage({ type: "blocks", children: [], prose, rich }, { transfer });
        return;
      }`);
      assert.notEqual(next, code);
      return "import { packRich } from " + codec + ";\n" + next;
    }
    if (id.endsWith("/packages/engine/src/loader.ts")) {
      const next = code.replace("const batch = unpackBlocks(data);",
        "if (data.rich) data.children = unpackRich(data.rich); $&");
      assert.notEqual(next, code);
      return "import { unpackRich } from " + codec + ";\n" + next;
    }
  } };
}

// Measure first content independently of the transfer format.
export function opening() {
  if (process.env.VITE_WASM_OPENING !== "1") return;
  const source = JSON.stringify(resolve("bench/wasm-parser/opening.ts"));
  return { name: "scorro-prose-opening", enforce: "pre", transform(code, id) {
    if (!id.endsWith("/packages/engine/src/surface.ts")) return;
    const next = code.replace("? prosePreview(input.text) : undefined;", "? prosePreview(input.text) ?? opening(input.text) : undefined;");
    assert.notEqual(next, code);
    return "import { opening } from " + source + ";\n" + next;
  } };
}

// Verify which parser actually served each manual, outside the timing loop.
export function recordRoute(property) {
  return { name: "scorro-record-route", enforce: "pre", transform(code, id) {
    if (!id.endsWith("/packages/engine/src/loader.ts")) return;
    const next = code.replace('case "complete":', '$& globalThis.' + property + ' = data.counts;');
    assert.notEqual(next, code);
    return next;
  } };
}

// One extra outstanding burst hides the resume round trip. Every subsequent
// resume still buys exactly one burst. No revision shares a worker.
export function overlap() {
  const mode = process.env.VITE_WASM_OVERLAP;
  if (!mode) return;
  assert.ok(["ahead", "stage"].includes(mode) && lazy && process.env.VITE_WASM_PACK === "1");
  const source = JSON.stringify(resolve("bench/wasm-parser/stage.ts"));
  return { name: "scorro-overlap", enforce: "pre", transform(code, id) {
    if (!id.includes("/packages/engine/src/")) return;
    function replace(pattern, replacement) {
      assert.ok(code.includes(pattern), pattern);
      code = code.replace(pattern, replacement);
    }
    if (id.endsWith("/worker.ts")) {
      replace('if (work && !work.next().done) send({ type: "pause" });', `if (work && !work.next().done) {
        send({ type: "pause", technical: !!counts.wasm });
        if ("text" in data && counts.wasm) {
          counts.ahead = true;
          if (work.next().done) work = undefined;
          else send({ type: "pause", technical: true });
        }
      }`);
      return code;
    }
    if (mode !== "stage") return;
    if (id.endsWith("/document.ts")) {
      replace("children.length = prose.length = 0;", "$&\n    },\n    pending() { return children;");
    } else if (id.endsWith("/loader.ts")) {
      replace("  onPreview?: (doc: ScorroDocument) => void,", "$&\n  stage?,");
      replace("const blocks = collectBlocks(input);", "$& let resets = 0;");
      replace("blocks.reset();", "$& resets++; stage?.reset();");
      replace('worker.postMessage({ type: "resume" } satisfies ParseRequest);', "$& if (data.technical) stage?.prepare(blocks.pending());");
      replace("resolve(blocks.finish(data.root));", "if (stage) Object.assign(data.counts, { staged: stage.count, resets }); $&");
    } else if (id.endsWith("/surface.ts")) {
      code = 'import { staging } from ' + source + ';\n' + code;
      replace("const session = new AbortController();", `$&
        const stage = !prepared && input.text.length >= 32768 && input.text.length <= SCORRO_LIMIT
          ? staging(input, session.signal) : undefined;`);
      replace("loadDocument(source, session.signal)", "loadDocument(source, session.signal, undefined, stage)");
      replace("loadDocument(input, session.signal, show)", "loadDocument(input, session.signal, show, stage)");
      replace("const renderer = createRenderer(doc, {", "$&\n      staged: stage?.take(doc),");
    } else if (id.endsWith("/render.ts")) {
      replace("const drawn = block.type", `const staged = options.staged?.get(block);
      if (staged) options.staged.delete(block);
      const drawn = staged ?? (block.type`);
      replace("table(block, deferRows) : draw(block);", "table(block, deferRows) : draw(block));");
      replace('el.setAttribute("data-block", String(index));', 'if (!staged) $&');
    }
    return code;
  } };
}
