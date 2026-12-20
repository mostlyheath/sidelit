import { readFileSync } from "node:fs";
import { LAST_REFERENCE, scorroReport } from "../scorro-report";

export interface ReadingCase {
  id: string;
  text: string;
  opening: string;
  target: string;
  // Require real rendered structures, including syntax after the preview.
  minimum: Record<string, number>;
}

const rows = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i + 1));
const read = (file: string) => readFileSync(file, "utf8");
const target = "Final observation from the north ridge";

function generated(id: string, opening: string, body: string, minimum: ReadingCase["minimum"]): ReadingCase {
  return { id, opening, target, minimum, text: ["# Field measurements", opening, body, target].join("\n\n") + "\n" };
}

// This list is intentionally closed. CI never discovers inputs on the host.
export function corpus(): ReadingCase[] {
  return [
    {
      id: "protocol", text: read("docs/host-protocol.md"), opening: "Overview",
      target: "Deliberately absent", minimum: { h3: 12, pre: 10, table: 1 },
    },
    {
      id: "notes", opening: "This skill covers firmware", target, minimum: {
        table: 2, ".scorro-reference": 3, ".scorro-task": 2, ".scorro-source": 1, ".scorro-image": 1,
      },
      // Handwritten material with frontmatter, alerts, raw HTML, images,
      // references and checked items. The mixed line endings are deliberate.
      text: ["Skill", "Lists", "Readme", "Notes", "Welcome"].map((name, i) => {
        const text = read("samples/" + name + ".md");
        return i % 2 ? text.replace(/\r?\n/g, "\r\n") : text;
      }).concat("Café — 望遠鏡 🔭 &amp; déjà vu.", target).join("\n\n"),
    },
    generated("equations", "Each station reports an independently normalized estimate.",
      rows(80, i => [
        "## Experiment " + i,
        "Estimate $x_{" + i + "}$ using $n=" + (i + 41) + "$ observations with independent errors.",
        "$$\n\\hat{x}_{" + i + "} = \\frac{1}{" + i + "} \\sum_{j=1}^{" + i + "} y_j^2\n$$",
      ].join("\n\n")).join("\n\n"), { ".katex": 240, ".scorro-display": 80 }),
    generated("code", "Install the station client before running these examples.",
      rows(210, i => [
        "## Example " + i,
        "Import the `station` module and save the normalized result as `sample-" + i + ".json`.",
        "````ts\n// Station " + i + "\n" +
          rows(10, j => "const reading" + j + " = station.read({ id: " + i + ", channel: " + j + " });").join("\n") +
          "\n\n# Inside the fence\n```\n````",
      ].join("\n\n")).join("\n\n"), { "pre code[data-language=ts]": 210, h2: 210 }),
    generated("table", "Measurements in station order, one row per sensor.",
      ["| Station | Date | Time | Temp | Wind | Height | Pressure | Status |",
        "|---|---|---|---:|---:|---:|---:|---|",
        ...rows(1200, i => "| Site " + i + " | 2026-11-" + (10 + i % 20) + " | 12:00 | " +
          (i % 32) + " °C | " + (i % 10) + " m/s | 3 m | " + (950 + i % 45) + " | **ready** |"),
      ].join("\n"), { "tbody tr": 1200, td: 9600 }),
    generated("lists", "Work through each inspection in order.",
      rows(120, i => "## Route " + i + "\n\n" + rows(9, depth =>
        "  ".repeat(depth - 1) + "- [" + (depth % 2 ? "x" : " ") + "] Check valve " + i + "." + depth +
        " before advancing to the next stage.").join("\n")).join("\n\n"),
      { ".scorro-task": 1080, ["ul ".repeat(8) + "ul"]: 120 }),
    {
      id: "prose", opening: "At marker 1 ", target, minimum: { p: 2 },
      // No short lead to make the first frame look fast.
      text: rows(2100, i => "At marker " + i + " the crew stopped to measure the water at the nearest bend, " +
        "then walked on along the riverbank.").join(" ") + "\n\n" + target + "\n",
    },
    {
      id: "meridian", text: scorroReport(80), opening: "The observatory", target: LAST_REFERENCE,
      minimum: { h2: 80, table: 4, ".katex": 4, '[role="link"]': 480 },
    },
  ];
}
