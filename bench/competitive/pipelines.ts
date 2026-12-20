import { frontmatter } from "../../src/fidelity";

export async function pipeline(name: string) {
  if (name === "markdown-it") {
    const { default: MarkdownIt } = await import("markdown-it");
    const { default: footnote } = await import("markdown-it-footnote");
    const { default: math } = await import("@vscode/markdown-it-katex");
    // The plugins expose CommonJS declarations but the parser imports its ESM declarations.
    const md = new MarkdownIt();
    type Plugin = (parser: typeof md) => void;
    const katex = typeof math === "function" ? math : (math as { default: Plugin }).default;
    md.use(footnote as unknown as Plugin).use(katex as unknown as Plugin, { output: "html" });
    return (text: string) => md.render(frontmatter(text).body);
  }
  if (name !== "remark") throw Error("Unknown renderer");
  const { unified } = await import("unified");
  const { default: parse } = await import("remark-parse");
  const { default: gfm } = await import("remark-gfm");
  const { default: math } = await import("remark-math");
  const { default: rehype } = await import("remark-rehype");
  const { default: katex } = await import("rehype-katex");
  const { default: stringify } = await import("rehype-stringify");
  const md = unified().use(parse).use(gfm).use(math).use(rehype).use(katex, {output: "html"}).use(stringify).freeze();
  return (text: string) => String(md.processSync(frontmatter(text).body));
}
