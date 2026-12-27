import type { findMatches, ScorroInput } from "@sidelit/scorro";
import { prepareParser } from "@sidelit/scorro/loader";
import { createReader, createSectionView } from "@sidelit/scorro/reader";
import { createRenderer } from "@sidelit/scorro/render";
import "@sidelit/scorro/page.css";

const input: ScorroInput = {
  id: "example",
  revision: "1",
  text: "# Inputs &amp; outputs\n\nA needle and $x^2$.\n\nFirst report.\n\n~~~ts\nconst count: number = 42;\n~~~\n\n~~~mermaid\nflowchart LR\nA --> B\n~~~",
};
const host = document.querySelector("main")!;
prepareParser();
const reader = createReader(host);
const ready = reader.open(input).then(async doc => {
  const preview = document.createElement("aside");
  document.body.append(preview);
  const section = createSectionView(preview, doc);
  const jump = section.find("First report").matches[0];
  if (!jump || !section.reveal(jump) || section.range.start !== 0) throw Error("Section navigation failed");
  section.dispose();
  if (preview.childNodes.length) throw Error("Section disposal failed");
  preview.remove();
  if (await reader.open(doc) !== doc) throw Error("Completed document was reparsed");
  if (doc.headings[0]?.title !== "Inputs & outputs") throw Error("Character reference mismatch");
  const paragraph = doc.root.children[1];
  if (paragraph.type !== "paragraph" || !paragraph.children.some(node => node.type === "inlineMath" && node.value === "x^2")) {
    throw Error("Missing inline math");
  }
  const heading = host.querySelector("h1")!;
  if (reader.find("Revised").matches.length) throw Error("Unexpected initial hit");
  await reader.update({ ...input, revision: "2", text: input.text.replace("First report", "Revised report") });
  const { matches, tooLong }: ReturnType<typeof findMatches> = reader.find("Revised");
  if (!heading.isConnected || tooLong || matches.length !== 1) throw Error("Incremental update failed");
  await reader.update({ ...input, revision: "3", text: input.text.replace("First report.", "## Results\n\nRevised report.") });
  if (!heading.isConnected || reader.document?.headings[1]?.id !== "results") throw Error("Heading insertion failed");
  const [moved] = reader.find("Revised").matches;
  if (moved?.block !== matches[0].block + 1 || moved.revision !== "3") throw Error("Stale search hit");
  const [match] = reader.find("needle").matches;
  if (!match || !reader.reveal(match)) throw Error("Could not reveal a search result");
  if (!createRenderer(doc).renderBlock(match.block).textContent?.includes("needle")) {
    throw Error("Missing paragraph");
  }
});
Object.assign(window, { ready, reader });
