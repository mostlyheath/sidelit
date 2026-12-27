import { choose } from "./choose";
import "@sidelit/scorro/page.css";
import { createAnchor, findMatches, resolveAnchor, type ScorroAnchor } from "@sidelit/scorro";
import { createReader, matchRange } from "@sidelit/scorro/reader";
import vanilla from "../../examples/scorro/vanilla/main.js?raw";
import react from "../../examples/scorro/react/main.jsx?raw";
import node from "../../examples/scorro/node/main.mjs?raw";
import pdf from "../../examples/scorro/pdf/main.js?raw";

const el = (id: string) => document.getElementById(id)!;
const demo = createReader(el("paper"), { font: "sans", fontSize: 17, lineHeight: 1.55, label: "Live passage example" });
const quote = "We caught the same wave twice.";
const before = "The receiver woke every eighth of a second. Four numbers kept coming back.";
const insertion = "I checked the clock. It was still keeping perfect time.";
const after = "One signal ran at 2 Hz, the other at 10 Hz.";
let mark: ScorroAnchor | undefined;
const actions = ["move", "remove", "reset"].map(id => el(id) as HTMLButtonElement);
async function revise(version: number) {
  actions.forEach(b => b.disabled = true);
  const text = ["# A trick of timing", before, version > 1 && insertion, version < 3 && quote, after]
    .filter(Boolean).join("\n\n");
  const doc = await demo.update({ id: "wave", revision: String(version), text });
  mark ??= createAnchor(doc, findMatches(doc, quote).matches[0]);
  if (!mark) throw Error("Missing initial quote");
  const result = resolveAnchor(doc, mark);
  el("revision").textContent = "Revision " + version;
  if (result.status === "unchanged" || result.status === "moved") {
    const block = el("paper").querySelector(`[data-block="${result.match.block}"]`)!;
    const range = matchRange(doc, result.match, block);
    if (range && !block.querySelector("mark")) range.surroundContents(document.createElement("mark"));
    el("outcome").textContent = result.status === "moved" ?
      "Found the same sentence one paragraph down." : "A highlight is attached to the original sentence.";
  } else {
    el("outcome").textContent = "No exact match. Scorro leaves the highlight unattached.";
  }
  actions[0].disabled = version !== 1;
  actions[1].disabled = version === 3;
  actions[2].disabled = version === 1;
}
function show(version: number) {
  revise(version).catch(() => {
    el("outcome").textContent = "The example couldn’t load. Try resetting it.";
    actions[2].disabled = false;
  });
}
actions.forEach((b, i) => b.onclick = () => show([2, 3, 1][i]));
show(1);

choose("examples", "example", name => {
  const isPdf = name === "pdf";
  el("snippet").textContent = ({ vanilla, react, node, pdf })[name as "vanilla" | "react" | "node" | "pdf"].trim();
  el("install-line").textContent = "pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro" +
    (isPdf ? "-pdf" : "") + "-0.1.0.tgz";
  el("hint").textContent = isPdf ? "Use a file input and an empty <main>. You own the controls. Scorro PDF supplies the canvas and selectable text through PDF.js." :
    name === "node" ? "Run as an ES module in Node. The saved passage moves to the next paragraph." :
    name === "react" ? "Use an empty <main> in a React project. The reader stays mounted when the revision changes." :
    'Start with an empty <main style="height:100dvh"></main>. Use a new revision whenever the text changes.';
  const api = el("api") as HTMLAnchorElement;
  api.href = isPdf ? "/pdf-api/" : "/api/";
  api.textContent = isPdf ? "PDF API" : "Markdown API";
  el("copy").textContent = "Copy";
});
el("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(el("install-line").textContent!);
    el("copy").textContent = "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(el("install-line"));
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    el("copy").textContent = "Selected";
  }
};

// Capture a native range once. The demo reads the new offset from the
// reader after each edit without selecting the word again.
const stations = createReader(el("stations"), { font: "sans", fontSize: 16, label: "Station log" });
const select = el("select-station") as HTMLButtonElement;
const toggle = el("toggle-station") as HTMLButtonElement;
const status = el("station-result");
let revision = 1;
function stationInput(number: number) {
  const extra = number % 2 ? "" : "| Pier | 17 |\n";
  return { id: "stations", revision: String(number),
    text: "# Station log\n\n| Station | Depth (m) |\n| --- | ---: |\n| Inlet | 9 |\n" + extra + "| Harbour | 21 |" };
}
function describeStation() {
  const anchor = stations.selection();
  const range = anchor?.ranges[0];
  const valid = anchor?.quote === "Harbour" && range && anchor.revision === String(revision);
  status.textContent = valid ? "Harbour · source offset " + range.start : "Select Harbour to track its source offset.";
  toggle.disabled = !valid;
}
select.onclick = () => {
  const node = el("stations").querySelector("tbody tr:last-child td")!.firstChild!;
  document.getSelection()?.setBaseAndExtent(node, 0, node, "Harbour".length);
  describeStation();
};
toggle.onmousedown = event => event.preventDefault();
toggle.onclick = async () => {
  document.removeEventListener("selectionchange", describeStation);
  toggle.disabled = true;
  try {
    await stations.update(stationInput(revision + 1));
    revision++;
    el("station-revision").textContent = "Revision " + revision;
    toggle.textContent = revision % 2 ? "Insert row" : "Remove row";
    describeStation();
    document.addEventListener("selectionchange", describeStation);
  } catch {
    select.disabled = true;
    status.textContent = "The station log couldn’t update. Reload the page to try again.";
  }
};
stations.open(stationInput(revision)).then(() => {
  select.disabled = false;
  describeStation();
  document.addEventListener("selectionchange", describeStation);
}).catch(() => { status.textContent = "The station log couldn’t load."; });

// Manual steps keep the stream reproducible and allow time to read each revision.
const log = createReader(el("stream"), { font: "sans", fontSize: 17, label: "Streaming code example" });
const append = el("append") as HTMLButtonElement;
const restart = el("restart") as HTMLButtonElement;
const chunks = ['# Field log\n\n~~~js\nconst site = "Har', 'bour";\n', 'const tide = 17;\n', '~~~'];
let part = 0;
let logRevision = 0;
async function showLog(next: number) {
  append.disabled = restart.disabled = true;
  try {
    const input = { id: "log", revision: String(++logRevision), text: chunks.slice(0, next + 1).join("") };
    await log.update(input);
    part = next;
    const count = log.find("Harbour").matches.length;
    const closed = part === chunks.length - 1;
    el("stream-revision").textContent = "Revision " + input.revision;
    el("stream-result").textContent = (closed ? "Closed" : "Open") +
      " fence. “Harbour” has " + count + (count === 1 ? " match." : " matches.");
    append.disabled = closed;
    restart.disabled = part === 0;
  } catch {
    el("stream-result").textContent = "The stream couldn’t update. Choose Start over to retry.";
    restart.disabled = false;
  }
}
append.onclick = () => showLog(part + 1);
restart.onclick = () => showLog(0);
void showLog(0);
