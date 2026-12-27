// The opaque frame cannot import chunks by URL. Each classic script is
// pinned by the frame's CSP. Keep parser creation and math layout synchronous.
type Parts = {
  ScorroSyntax: typeof import("../../packages/engine/src/syntax-tokens");
  ScorroParser: typeof import("./bb-parser");
  ScorroMath: typeof import("./bb-math");
  ScorroDiagrams: typeof import("./bb-diagrams");
};
type Name = keyof Parts;
const { components } = document.getElementById("reader") as HTMLElement & { components: MessagePort };
const pending = new Map<Name, Promise<void>>();
const buffers = new Map<Name, ArrayBuffer>();

function part<K extends keyof Parts>(name: K): Parts[K] {
  const globals: Partial<Parts> = window as Window & Partial<Parts>;
  const source = buffers.get(name);
  if (source) {
    buffers.delete(name);
    const script = document.createElement("script");
    script.textContent = new TextDecoder().decode(source);
    document.head.append(script);
    script.remove();
  }
  const api = globals[name];
  if (!api) throw Error("Unavailable reader component");
  return api;
}

// Requests carry a fixed component name only. Concurrent fences and
// superseding edits share a request, never a worker or document.
function request(name: Name): Promise<void> {
  const known = pending.get(name);
  if (known) return known;
  const result = new Promise<void>((resolve, reject) => {
    const receive = ({ data }: MessageEvent) => {
      if (data?.name !== name) return;
      components.removeEventListener("message", receive);
      clearTimeout(timer);
      buffers.set(name, data.buffer);
      resolve();
    };
    const timer = setTimeout(() => {
      components.removeEventListener("message", receive);
      reject(Error("Component unavailable"));
    }, 15000);
    components.addEventListener("message", receive);
    components.start();
    components.postMessage(name);
  });
  pending.set(name, result);
  return result;
}

export async function tokenizer(label: string) {
  await request("ScorroSyntax");
  return part("ScorroSyntax").tokenizer(label);
}

export async function loadDiagram() {
  await request("ScorroDiagrams");
  return part("ScorroDiagrams");
}

// Only the worker path accepts math. Fetch the bytes alongside the parser
// for possible dollar delimiters, then compile only on an actual math node.
export async function prepareParts(text: string) {
  const parser = request("ScorroParser");
  if (text.includes("$")) await Promise.all([parser, request("ScorroMath").catch(() => {})]);
  else await parser;
}

export function createParser() {
  return part("ScorroParser").create();
}

const renderToString: Parts["ScorroMath"]["renderToString"] = (...args) => part("ScorroMath").renderToString(...args);
export default { renderToString };
