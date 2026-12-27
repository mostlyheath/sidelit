import { parseDocument, sourceRanges, findMatches } from "@sidelit/scorro";
import { createReader } from "@sidelit/scorro/reader";
import { attach, replace } from "./adapter.mjs";

const frame = () => new Promise(requestAnimationFrame);
const row = i => "| Key " + i + " | " + (i * 10) + " | active | ready |";
const header = "| Key | Reading | Status | Notes |\n| --- | ---: | :---: | --- |";
const check = (ok, reason) => { if (!ok) throw Error(reason); };

function* operations(text, rows, count) {
  for (let step = 0; step < count / 2; step++) {
    const i = 1 + (step * 7) % (rows - 1);
    const at = text.indexOf(row(i) + "\n");
    const status = text.indexOf("active", at);
    const [kind, from, removed, insert] = [
      ["cell", status, "active", "ab value"],
      ["insert", at, "", "| Added | 12 | ab | fresh |\n"],
      ["row", at, row(i), "| Updated | 7 | ab | changed |"],
      ["mark", status, "active", "**ab**"],
      ["type", status + 6, "", "ab"],
    ][step % 5];
    check(at >= 0 && status >= 0 && text.slice(from, from + removed.length) === removed, "bad operation");
    yield { kind, from, to: from + removed.length, insert };
    yield { kind: kind === "insert" ? "remove" : kind, from, to: from + insert.length, insert: removed };
  }
}

export async function tables({ count, rust, index, rows }) {
  const text = ["# Readings", "", header, ...Array.from({ length: rows }, (_, i) => row(i)),
    "", "Last reference."].join("\n");
  const reader = createReader(document.querySelector("main"));
  await reader.open({ text, revision: "0", id: "readings" });
  const session = rust ? await attach(reader, index) : undefined;
  const grid = document.querySelector("table");
  const marker = grid.tBodies[0].rows[0].cells[0].firstChild;
  const selection = document.getSelection();
  selection.setBaseAndExtent(marker, 0, marker, 5);
  await document.fonts.ready;
  await frame();
  const times = [];
  let revision = 0, work = 0;
  try {
    for (const op of operations(text, rows, count)) {
      const start = performance.now();
      const doc = session ? await session.apply(op, revision)
        : await reader.update(replace(reader.document.input, op, revision + 1));
      const hits = reader.find("ab").matches;
      const elapsed = performance.now() - start;
      work += elapsed;
      times.push([op.kind, elapsed]);
      revision++;
      check(grid.isConnected && marker.isConnected && doc.input.revision === String(revision), "lost table or revision");
      check(hits.length === revision % 2, "wrong live search count");
      if (hits.length) {
        const [range] = sourceRanges(doc, hits[0]);
        check(doc.input.text.slice(range.start, range.end) === "ab" && grid.textContent.includes("ab"), "bad match");
      }
      if (revision % 10 === 0) {
        const anchor = reader.selection();
        check(anchor?.revision === String(revision) && anchor.quote === "Key 0" &&
          anchor.ranges[0].start === text.indexOf("Key 0"), "stale selection");
        check(doc.input.text === text && grid.rows.length === rows + 1, "round trip");
        await frame();
      }
    }
    check(!session || (session.patches === count && session.searches === count), "fell back");
    const fresh = parseDocument(reader.document.input);
    check(fresh.root.children[1].position.end.offset === reader.document.root.children[1].position.end.offset, "end");
    return { times, work, patches: session?.patches };
  } finally {
    session?.close();
    reader.dispose();
  }
}

// Compare each changed revision with a full parse before undoing the edit.
// A successful full reopen would otherwise hide a rejected incremental edit.
export async function compatibility(index) {
  const cases = [
    ["delete", "Keep ~~ab~~ and **東京**."],
    ["quoted", "> A **quote** with ab."],
    ["quote groups", "> First ab.\n>\n> Second ~~ab~~."],
    ["quote wrap", "> Before ab\n> after."],
    ["rule", "***"],
    ["nested", "- **ab** and ~~old~~\n- Next ab"],
    ["numbered", "1. ~~ab~~\n2. Second **ab**"],
    ["escape", "Use \\*ab\\* and \\_ab\\_."],
    ["entities", "東京 😀 &amp; ab &lt;ab&gt; &quot;ab&quot; &apos;"],
    ["table code", "| `a\\|ab` | ~~ab~~ | ab | 東京 😀 |"],
    ["table text", "| ab\\|ab | \\|ab | a\\| | ab |"],
    ["table empty", "| ab || **ab** | |"],
    ["table entities", "| a &amp; ab | ~~ab~~ | `ab` | *ab* |"],
  ];
  const passed = [];
  const reader = createReader(document.querySelector("main"));
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const failures = [];
  for (const [name, after] of cases) {
    const table = name.startsWith("table");
    const before = table ? row(1) : "Change me.";
    const prefix = "# Notes\n\n" + (table ? header + "\n" + row(0) + "\n" : "");
    const suffix = (table ? "\n" + row(2) : "") + "\n\nLast ab.";
    const text = prefix + before + suffix;
    const first = await reader.open({ text, revision: "0", id: name });
    const title = document.querySelector("h1"), grid = document.querySelector("table");
    const session = await attach(reader, index);
    try {
      for (const [rev, from, to] of [[0, before, after], [1, after, before]]) {
        const doc = await session.apply({ from: prefix.length, to: prefix.length + from.length, insert: to }, rev);
        const expected = parseDocument({ text: prefix + to + suffix, revision: String(rev + 1), id: name });
        check(session.patches === rev + 1 && title.isConnected && (!grid || grid.isConnected), "remount or fallback");
        check(canonical(doc.root) === canonical(expected.root) &&
          canonical(doc.headings) === canonical(expected.headings), "tree");
        const hits = reader.find("ab").matches;
        const oracle = findMatches(expected, "ab").matches;
        check(hits.length === oracle.length && hits.every(({ block, start, end }, i) =>
          block === oracle[i].block && start === oracle[i].start && end === oracle[i].end), "visible hits");
        for (const hit of hits) {
          const ranges = sourceRanges(doc, hit);
          check(ranges?.length === 1 && doc.input.text.slice(ranges[0].start, ranges[0].end) === "ab", "offset");
        }
        check(first.input.text === text && doc.input.text === expected.input.text, "source");
      }
      passed.push(name);
    } catch (error) {
      failures.push([name, error.message]);
    } finally {
      session.close();
      reader.close();
    }
  }
  reader.dispose();
  if (failures.length) throw Error(JSON.stringify(failures));
  return passed;
}
