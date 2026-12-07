// A large Markdown document for the benchmarks and the scaling tests, made the same way every time. It holds
// what Crepe opens without the fidelity gate sending it to Source: headings, paragraphs with inline marks and
// links, lists, tables, and fenced code.

export const KIB = 1024;

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ("the plan review draft change passage reader writer folder file outline heading list table code block " +
  "paragraph link anchor note request agent session window editor source preview budget measure number frame key " +
  "press paint open close save mark step revert attach search name content tree node edge diagram limit time").split(" ");

/** A list of top-level blocks, each one Markdown passage. Join them with a blank line. */
export function markdownBlocks(bytes: number, seed = 1): string[] {
  const next = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)];
  const words = (count: number) => Array.from({ length: count }, () => pick(WORDS)).join(" ");
  const sentence = () => {
    const text = words(6 + Math.floor(next() * 10));
    return text[0].toUpperCase() + text.slice(1) + ".";
  };
  const blocks: string[] = [];
  let size = 0, section = 0, anchor = "top";
  const push = (block: string) => { blocks.push(block); size += block.length + 2; };
  while (size < bytes) {
    const roll = next();
    if (blocks.length % 12 === 0) {
      section++;
      const title = words(3);
      anchor = `section-${section}-${title.replaceAll(" ", "-")}`;
      push(`${section % 4 === 1 ? "##" : "###"} Section ${section}: ${title}`);
    } else if (roll < 0.5) {
      const parts = Array.from({ length: 2 + Math.floor(next() * 4) }, sentence);
      if (next() < 0.3) parts.push(`See [this section](#${anchor}), [a missing one](#gone-${section}), or [the guide](docs/guide.md#use).`);
      if (next() < 0.3) parts[0] = parts[0].replace(/ (\w+) /, " **$1** ");
      if (next() < 0.3) parts[parts.length - 1] = parts[parts.length - 1].replace(/ (\w+) /, " *$1* ");
      push(parts.join(" "));
    } else if (roll < 0.7) {
      const ordered = next() < 0.3;
      push(Array.from({ length: 3 + Math.floor(next() * 5) }, (_, i) => `${ordered ? `${i + 1}.` : "*"} ${sentence()}`).join("\n"));
    } else if (roll < 0.85) {
      const rows = Array.from({ length: 3 + Math.floor(next() * 6) }, () => `| ${pick(WORDS)} | ${words(3)} | ${Math.floor(next() * 1000)} |`);
      push(["| Name | Detail | Count |", "| --- | --- | --- |", ...rows].join("\n"));
    } else {
      const lines = Array.from({ length: 4 + Math.floor(next() * 8) }, (_, i) => `${"  ".repeat(i % 3)}const ${pick(WORDS)}${i} = "${words(3)}";`);
      push(["```ts", ...lines, "```"].join("\n"));
    }
  }
  return blocks;
}

/** About `bytes` of Markdown, at most `bytes` long, so 256 KiB stays within the rich editor's own limit. */
export function markdownDocument(bytes = 256 * KIB, seed = 1): string {
  const blocks = markdownBlocks(bytes, seed);
  let text = blocks.join("\n\n") + "\n";
  while (text.length > bytes) { blocks.pop(); text = blocks.join("\n\n") + "\n"; }
  return text;
}

const isParagraph = (block: string) => /^[A-Z]/.test(block);

/** The document with one word changed in one paragraph near the middle. */
export function oneLineEdit(text: string): string {
  const blocks = text.trimEnd().split("\n\n");
  let at = Math.floor(blocks.length / 2);
  while (!isParagraph(blocks[at])) at++;
  blocks[at] = blocks[at].replace(/^(\w+)/, "Edited");
  return blocks.join("\n\n") + "\n";
}

/** The document with `count` paragraphs, spread through it, each given a new first word. */
export function spreadEdits(text: string, count: number): string {
  const blocks = text.trimEnd().split("\n\n");
  const paragraphs = blocks.flatMap((block, at) => isParagraph(block) ? [at] : []);
  const step = paragraphs.length / count;
  for (let i = 0; i < count; i++) {
    const at = paragraphs[Math.floor(i * step)];
    blocks[at] = blocks[at].replace(/^(\w+)/, `Changed${i}`);
  }
  return blocks.join("\n\n") + "\n";
}

/** Most of the document rewritten: every other block edited, every fifth removed, and new blocks added. */
export function heavyRewrite(text: string, seed = 2): string {
  const fresh = markdownBlocks(text.length / 4, seed);
  const blocks = text.trimEnd().split("\n\n");
  const out: string[] = [];
  blocks.forEach((block, at) => {
    if (at % 5 === 4) return;
    out.push(at % 2 ? block.replace(/\b(\w)(\w*)\b/, (_, a: string, b: string) => a.toUpperCase() + b + "x") : block);
    if (at % 7 === 3 && fresh.length) out.push(fresh.pop()!);
  });
  return out.join("\n\n") + "\n";
}

/** HTML with `count` headings, each followed by a paragraph of about `words` words over several lines. */
export function htmlDocument(count: number, words = 4): string {
  const paragraph = (i: number) => Array.from({ length: words }, (_, at) => WORDS[(i + at) % WORDS.length] + (at % 12 === 11 ? "\n" : "")).join(" ");
  return Array.from({ length: count }, (_, i) => `<h${1 + (i % 3)}>Heading ${i}</h${1 + (i % 3)}>\n<p>${paragraph(i)}\n</p>`).join("\n");
}
