import assert from "node:assert/strict";

// Opt-in benchmark build only. The standard embedder exposes numeric
// data-block attributes and must keep them up to date across revisions.
export function registry() {
  return {
    name: "scorro-reader-registry", enforce: "pre",
    transform(code, id) {
      if (!id.includes("/packages/engine/src/")) return;
      function change(from, to) {
        assert(code.includes(from), from);
        code = code.replace(from, to);
      }
      if (id.endsWith("/render-anchor.ts")) {
        change('el.setAttribute("data-block", String(i));', "if (!globalThis.useBlockRegistry) $&");
        return code + '\nexport function blockNumber(el: HTMLElement) { return (globalThis.useBlockRegistry ? mounted.get(el)?.block : undefined) ?? Number(el.dataset.block); }';
      }
      if (id.endsWith("/render.ts")) {
        change('el.setAttribute("data-block", String(index));',
          'if (globalThis.useBlockRegistry && registerBlock) el.setAttribute("data-scorro-block", ""); else $&');
        return code;
      }
      if (id.endsWith("/render-selection.ts")) {
        change("div:has(> [data-block])", "div:has(> [data-block], > [data-scorro-block])");
        return code;
      }
      if (id.endsWith("/surface.ts")) {
        change('Number(first.getAttribute("data-block"))', "blockNumber(first)");
        change("Number(node.dataset.block)", "blockNumber(node)");
        return 'import { blockNumber } from "./render-anchor";\n' + code;
      }
    },
  };
}
