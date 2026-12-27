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
    ["tasks", "- [x] **ab** 😀\n  - [ ] ab\n- [X] 東京 ab"],
    ["loose tasks", "1. [ ] ab\n\n2. [x] *ab* text"],
    ["setext", "Title *ab*\n==="],
    ["heading in item", "- # Foo\n- Bar\n  ---\n  ab"],
    ["inline links", "[**ab**](/ab \"ab\") and [ab](<folder/a b>)"],
    ["autolinks", "<ab@example.org> and <https://example.org/ab>"],
    ["quoted links", "> Visit [ab](https://example.org/ab 'ab')"],
    ["table link", "| ab | [ab](#notes) | **ab** | c |"],
    ["escape", "Use \\*ab\\* and \\_ab\\_."],
    ["entities", "東京 😀 &amp; ab &lt;ab&gt; &quot;ab&quot; &apos;"],
    ["table code", "| `a\\|ab` | ~~ab~~ | ab | 東京 😀 |"],
    ["table text", "| ab\\|ab | \\|ab | a\\| | ab |"],
    ["table empty", "| ab || **ab** | |"],
    ["table entities", "| a &amp; ab | ~~ab~~ | `ab` | *ab* |"],
    ["fenced", "~~~rust title=demo\nab[1]\n  ab  \n~~~~"],
    ["long fence", "````ts\nab\n```\n````"],
    ["inline ticks", "Use `` a`ab `` then ` ab `."],
    ["inline lines", "Run ``\nab\nab\n`` now."],
    ["inline CRLF", "Try ` ab\r\nab `."],
    ["inline html", "See <b>ab</b> and <br/> here."],
    ["list html", "- <span>ab</span>\n- more ab"],
    ["html comment", "<!-- 東京\n\nab -->"],
    ["html block", "<div>\r\nab 😀\r\n</div>"],
    ["html inert", '<script>ab</script>\n\n<img src="ab" onerror="ab"/>'],
    ["empty fence", "```\n```"],
    ["quoted code", "> ~~~js\n> ab\n>   ab\n> ~~~"],
    ["indent", "    ab\n      ab"],
    ["tab indent", "\tab\n\tab"],
    ["spaces", "ab  \n   ab  "],
    ["hard break", "> ab\\\n> **ab**"],
    ["gaps", "ab\n# Second\n\n\nab"],
    ["nested quote", "- ab\n  - > ab\n    > ab"],
    ["empty item", "- ab  \n  ab\n-\n- ab"],
    ["nested code", "1. ab\n\n   ```txt\n   ab\n   ab\n   ```"],
    ["nested indent", "- **ab**\n\n      ab\n      ab"],
    ["windows", "> ~~~js\r\n> ab\r\n>   ab\r\n> ~~~"],
  ];
  const passed = [];
  const links = [];
  const reader = createReader(document.querySelector("main"), { onLink: link => links.push(link) });
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const failures = [];
  for (const [name, after] of cases) {
    const table = name.startsWith("table");
    const before = table ? row(1) : "Change me.";
    const gap = name === "windows" ? "\r\n\r\n" : "\n\n";
    const prefix = "# Notes" + gap + (table ? header + "\n" + row(0) + "\n" : "");
    const suffix = (table ? "\n" + row(2) : "") + gap + "Last ab.";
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
        if (!rev && name === "html inert") {
          const host = document.querySelector("main");
          check(!host.querySelector("script,img") && host.textContent.includes(to.split("\n")[0]), "inert markup");
        }
        if (!rev && name === "tasks") {
          const tasks = [...document.querySelectorAll("input.scorro-task")];
          check(tasks.length === 3 && tasks.every((el, i) => el.disabled && el.checked === (i !== 1)), "task state");
          const leaf = document.querySelector("li strong").firstChild;
          document.getSelection().setBaseAndExtent(leaf, 0, leaf, 2);
          const selected = reader.selection();
          check(selected?.quote === "ab" && selected.ranges[0].start === doc.input.text.indexOf("ab"), "task selection");
        }
        if (!rev && name === "table link") {
          document.querySelector("td a").click();
          check(links.at(-1)?.block === 0 && links.at(-1).revision === "1", "table navigation");
        }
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
  for (const [prior, insert] of [["- One", "    ab"], ["    first", "    ab"], ["# Notes", "~~~~\nab\n~~~"],
    ["# Notes", "<!-- ab"], ["# Notes", "<script>ab</div>"]]) {
    const prefix = prior + "\n\n";
    const text = prefix + "Before\n\nLast ab.";
    await reader.open({ text, revision: "0", id: "boundary" });
    const session = await attach(reader, index);
    try {
      const doc = await session.apply({ from: prefix.length, to: prefix.length + 6, insert }, 0);
      const fresh = parseDocument(doc.input);
      check(session.fallback === 1 && canonical(doc.root) === canonical(fresh.root), "code boundary fallback");
      check(canonical(reader.find("ab").matches.map(({ block, start, end }) => ({ block, start, end }))) ===
        canonical(findMatches(fresh, "ab").matches), "code boundary search");
    } finally {
      session.close();
      reader.close();
    }
  }
  for (const [before, after] of [["[ref]: /old", "[ref]: /new"], ["[ref]: /old", "ab"], ["ab", "[ref]: /new"]]) {
    const prefix = "# Notes\n\n[ab][ref]\n\n";
    // A full Rust session cannot open an unresolved reference.
    if (!index && before === "ab") continue;
    await reader.open({ text: prefix + before, revision: "0", id: "global" });
    const session = await attach(reader, index);
    try {
      const doc = await session.apply({ from: prefix.length, to: prefix.length + before.length, insert: after }, 0);
      check(session.fallback === 1 && canonical(doc.root) === canonical(parseDocument(doc.input).root), "definition fallback");
      const link = document.querySelector("article a");
      if (after === "ab") check(!link, "removed definition");
      else {
        link.click();
        check(links.at(-1)?.href === "/new" && links.at(-1).revision === "1", "definition navigation");
      }
      check(canonical(reader.find("ab").matches.map(({ block, start, end }) => ({ block, start, end }))) ===
        canonical(findMatches(parseDocument(doc.input), "ab").matches), "definition search");
    } finally {
      session.close();
      reader.close();
    }
  }
  reader.dispose();
  if (failures.length) throw Error(JSON.stringify(failures));
  return passed;
}
