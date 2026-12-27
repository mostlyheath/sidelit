// The opaque bb frame cannot import chunks by URL. Decode the bundled
// grammar script once, on the first request from a visible code block.
type Syntax = typeof import("../../packages/engine/src/syntax-tokens");
let loading: Promise<Syntax | undefined> | undefined;

async function load() {
  const host = document.getElementById("reader") as HTMLElement & { syntax: Blob };
  const script = document.createElement("script");
  script.textContent = await host.syntax.text();
  document.head.append(script);
  script.remove();
  return (window as Window & { ScorroSyntax?: Syntax }).ScorroSyntax;
}

export async function tokenizer(label: string) {
  const syntax = await (loading ??= load());
  return syntax?.tokenizer(label);
}
