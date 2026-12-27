import type { ScorroInput } from "@sidelit/scorro";
import { prepareParser } from "@sidelit/scorro/loader";
import { createReader } from "@sidelit/scorro/reader";
import { createRenderer } from "@sidelit/scorro/render";
import "@sidelit/scorro/page.css";

const input: ScorroInput = {
  id: "example",
  revision: "1",
  text: "# Inputs &amp; outputs\n\nA needle and $x^2$.\n\nFirst report.\n\n~~~mermaid\nflowchart LR\nA --> B\n~~~",
};
const host = document.querySelector("main")!;
prepareParser();
const reader = createReader(host);
const ready = reader.open(input).then(async doc => {
  if (await reader.open(doc) !== doc) throw Error("Completed document was reparsed");
  if (doc.headings[0]?.title !== "Inputs & outputs") throw Error("Character reference mismatch");
  const paragraph = doc.root.children[1];
  if (paragraph.type !== "paragraph" || !paragraph.children.some(node => node.type === "inlineMath" && node.value === "x^2")) {
    throw Error("Missing inline math");
  }
  const heading = host.querySelector("h1")!;
  await reader.update({ ...input, revision: "2", text: input.text.replace("First report", "Revised report") });
  if (!heading.isConnected || !reader.find("Revised").matches.length) throw Error("Incremental update failed");
  await reader.update({ ...input, revision: "3", text: input.text.replace("First report.", "## Results\n\nRevised report.") });
  if (!heading.isConnected || reader.document?.headings[1]?.id !== "results") throw Error("Heading insertion failed");
  const [match] = reader.find("needle").matches;
  if (!match || !reader.reveal(match)) throw Error("Could not reveal a search result");
  if (!createRenderer(doc).renderBlock(match.block).textContent?.includes("needle")) {
    throw Error("Missing paragraph");
  }
});
Object.assign(window, { ready, reader });
