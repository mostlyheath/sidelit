import assert from "node:assert/strict";

// Instrument a disposable build only. Split the work of patching rows and
// blocks without putting marks inside per-element loops.
export function profile() {
  return {
    name: "scorro-reader-patch-timing", enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/packages/engine/src/render-anchor.ts")) return;
      const from = code.indexOf("export function reindexBlocks(");
      const end = code.indexOf("\n}", from);
      assert(from >= 0 && end > from);
      let part = code.slice(from, end);
      for (const [key, marker] of [
        ["a", "const state = mounts.get(page);"],
        ["b", "const changed = previous.headings"],
        ["c", "for (let i = first; i < first + remove; i++) mounted.delete"],
        ["d", "if (changed) for (const { id, block }"],
        ["e", "mount.revision = {};"],
      ]) {
        assert(part.includes(marker), marker);
        part = part.replace(marker, "const " + key + " = performance.now();\n  " + marker);
      }
      return code.slice(0, from) + part.replace("return true;",
        "if (shift) globalThis.reindexes.push([blocks.length - first, b-a, c-b, d-c, e-d]); return true;") + code.slice(end);
    },
  };
}
