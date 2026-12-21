import "@sidelit/scorro/page.css";
import "./site.css";
import { createAnchor, findMatches, resolveAnchor, type ScorroAnchor } from "@sidelit/scorro";
import { createReader, matchRange } from "@sidelit/scorro/reader";
import samples from "../../bench/competitive/results/scorro-0.1.0.json";
import vanilla from "../../examples/scorro/vanilla/main.js?raw";
import react from "../../examples/scorro/react/main.jsx?raw";
import node from "../../examples/scorro/node/main.mjs?raw";
import pdf from "../../examples/scorro/pdf/main.js?raw";

const el = (id: string) => document.getElementById(id)!;
const demo = createReader(el("paper"), { fontSize: 17, lineHeight: 1.55, label: "Live passage example" });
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
  const doc = await demo.open({ id: "wave", revision: String(version), text });
  mark ??= createAnchor(doc, findMatches(doc, quote).matches[0]);
  if (!mark) throw Error("Missing initial quote");
  const result = resolveAnchor(doc, mark);
  el("revision").textContent = "Revision " + version;
  if (result.status === "unchanged" || result.status === "moved") {
    const block = el("paper").querySelector(`[data-block="${result.match.block}"]`)!;
    const range = matchRange(doc, result.match, block);
    if (range) range.surroundContents(document.createElement("mark"));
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

function choose(id: string, attr: string, update: (key: string) => void) {
  const buttons = el(id).querySelectorAll("button");
  for (const button of buttons) {
    const select = () => {
      buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
      update(button.dataset[attr]!);
    };
    button.onclick = select;
    if (button.getAttribute("aria-pressed") === "true") select();
  }
}
choose("examples", "example", name => {
  const isPdf = name === "pdf";
  el("snippet").textContent = ({ vanilla, react, node, pdf })[name as "vanilla" | "react" | "node" | "pdf"].trim();
  el("install-line").textContent = "pnpm add https://mostlyheath.github.io/sidelit/scorro/downloads/sidelit-scorro" +
    (isPdf ? "-pdf" : "") + "-0.1.0.tgz";
  el("hint").textContent = isPdf ? "Use a file input and an empty <main>. You own the controls. Scorro PDF supplies the canvas and selectable text through PDF.js." :
    name === "node" ? "Run as an ES module in Node. The saved passage moves to the next paragraph." :
    name === "react" ? "Use an empty <main> in a React project. The reader stays mounted when the revision changes." :
    'Start with an empty <main style="height:100dvh"></main>. Use a new revision whenever the text changes.';
  (el("api") as HTMLAnchorElement).href = "https://github.com/mostlyheath/sidelit/tree/main/packages/" + (isPdf ? "pdf" : "engine");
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

choose("sizes", "size", chapters => {
  const rows = samples.samples.filter(s => s.chapters === Number(chapters) && s.open === 1);
  const chart = el("metrics");
  chart.replaceChildren();
  for (const [metric, label] of [["first", "First paragraph"], ["complete", "Complete DOM"], ["find", "Browser Find"]] as const) {
    const panel = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = label;
    panel.append(title);
    const names = ["Scorro", "markdown-it"];
    const times = names.map(name => {
      const values = rows.filter(s => s.name === name.toLowerCase()).map(s => s[metric]).sort((a,b) => a-b);
      return Math.round((values[1] + values[2]) / 2);
    });
    times.forEach((ms, i) => {
      const row = document.createElement("div");
      const value = document.createElement("strong");
      value.textContent = ms.toLocaleString("en-US") + " ms";
      row.append(names[i], value);
      const line = document.createElement("div");
      line.className = "line";
      line.style.width = 100 * ms / Math.max(...times) + "%";
      panel.append(row, line);
    });
    chart.append(panel);
  }
});
