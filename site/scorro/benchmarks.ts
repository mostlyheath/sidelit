import { choose } from "./choose";
import main from "../../bench/competitive/results/scorro-7c40476.json";
import release from "../../bench/competitive/results/scorro-0.1.0.json";

const chart = document.getElementById("metrics")!;
const ms = (n: number) => Math.round(n).toLocaleString("en-US") + " ms";
let run = main;
let chapters: number;

function render() {
  const rows = run.samples.filter(s => s.chapters === chapters && s.open === 1);
  const caption = document.createElement("p");
  caption.className = "run";
  const date = new Date(run.started).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
  caption.textContent = (run === main ? "Main · 7c40476" : "Release · 0.1.0") + " · " + date;
  chart.replaceChildren(caption);
  for (const [metric, label] of [["first", "First paragraph"], ["complete", "Complete DOM"], ["find", "Browser Find"]] as const) {
    const panel = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = label;
    panel.append(title);
    const results = ["Scorro", "markdown-it"].map(name => {
      const values = rows.filter(s => s.name === name.toLowerCase()).map(s => s[metric]).sort((a,b) => a-b);
      if (values.length !== 4) throw Error("Incomplete benchmark run");
      return { name, median: (values[1] + values[2]) / 2, min: values[0], max: values[3] };
    });
    const scale = Math.max(...results.map(r => r.median));
    for (const { name, median, min, max } of results) {
      const row = document.createElement("div");
      row.className = "timing";
      const range = document.createElement("small");
      range.textContent = Math.round(min).toLocaleString("en-US") + "–" + ms(max);
      const value = document.createElement("strong");
      value.textContent = ms(median);
      row.append(name, range, value);
      const line = document.createElement("div");
      line.className = "line";
      line.style.width = 100 * median / scale + "%";
      panel.append(row, line);
    }
    chart.append(panel);
  }
}

choose("sizes", "size", size => {
  chapters = Number(size);
  render();
});
choose("builds", "build", build => {
  const next = build === "main" ? main : release;
  if (run === next) return;
  run = next;
  render();
});
