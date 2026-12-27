import "@sidelit/scorro/page.css";
import { createReader, blocksOf } from "@sidelit/scorro/reader";
import { parseDocument, sourceRanges, createAnchor, resolveAnchor, findMatches } from "@sidelit/scorro";
import { LAST_REFERENCE as target } from "../../scorro-report.ts";
import { attach, replace } from "./adapter.mjs";

const frame = () => new Promise(requestAnimationFrame);
const reader = createReader(document.querySelector("main"));
const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
let session, anchor, heading, ops, revision = 0, retained;
function check(ok, message) {
  if (!ok) throw Error("Revision " + revision + " " + message);
}
function verifyTree(doc) {
  const fresh = parseDocument(doc.input);
  check(canonical(doc.headings) === canonical(fresh.headings), "outline mismatch");
  check(canonical(doc.root) === canonical(fresh.root), "tree mismatch");
}

window.start = async ({ text, edits, rust, index }) => {
  ops = edits;
  const start = performance.now();
  const doc = await reader.open({ text, id: "manual", revision: "0" });
  const opened = performance.now();
  if (rust) session = await attach(reader, index);
  const ready = performance.now();
  heading = document.querySelector("article h1");
  anchor = createAnchor(doc, reader.find(target).matches[0]);
  check(anchor && heading, "missing reference");
  await document.fonts.ready;
  await frame();
  await frame();
  return { open: opened - start, attach: ready - opened, blocks: doc.root.children.length };
};

window.probe = async () => {
  reader.goTo(0);
  const selection = document.getSelection();
  selection.collapse(heading.firstChild, 0);
  await frame();
  await frame();
  const start = performance.now();
  const found = window.find(target, true, false, false);
  const elapsed = performance.now() - start;
  const hit = reader.selection();
  check(found && hit?.quote === target && hit.revision === String(revision) &&
    hit.ranges[0].start === reader.document.input.text.indexOf(target), "native selection mismatch");
  selection.removeAllRanges();
  reader.goTo(0);
  await frame();
  await frame();
  return elapsed;
};

window.batch = async ({ count, audit, shiftFind }) => {
  const edits = [], searches = [], frames = [];
  const shifted = [];
  let saved;
  let hits = 0, checksum = 0, work = 0;
  let tick = await frame();
  for (let i = 0; i < count; i++) {
    const op = ops[revision];
    if (audit && revision === 98) {
      const match = reader.find("Station 640").matches[0];
      check(reader.goTo(match.block), "bad jump");
      await frame();
      await frame();
      const node = blocksOf(document.querySelector("article"))[match.block];
      saved = { node, match, place: reader.location(), top: node.getBoundingClientRect().top };
    }
    const expectedSource = audit && replace(reader.document.input, op, revision + 1).text;
    const start = performance.now();
    const doc = session ? await session.apply(op, revision)
      : await reader.update(replace(reader.document.input, op, revision + 1));
    const updated = performance.now();
    const { matches, truncated } = reader.find("ab");
    const end = performance.now();
    revision++;
    work += end - start;
    edits.push([op.kind, updated - start]);
    searches.push(end - updated);
    const step = (revision - 1) % 100 + 1;
    const typed = step <= 46 ? step : Math.max(2, 92 - step);
    const expected = Math.floor((revision - 1) / 100) + Number(typed >= 2) + Number(typed >= 28);
    check(heading.isConnected && doc.input.revision === String(revision), "reopened or stale document");
    check(!truncated && matches.length === expected, "hit count");
    hits += matches.length;
    for (const m of matches) {
      check(m.revision === doc.input.revision && m.id === doc.input.id, "stale hit");
      checksum = (checksum * 31 + m.block * 7 + m.start * 3 + m.end) >>> 0;
      if (audit || step === 100) {
        const range = sourceRanges(doc, m)?.[0];
        check(range && doc.input.text.slice(range.start, range.end) === "ab", "source span");
      }
    }
    if (revision === 2) retained = { doc, match: matches[0], text: doc.input.text };
    if (audit && session) {
      const oracle = findMatches(doc, "ab").matches;
      check(oracle.length === matches.length && oracle.every(({ block, start, end }, j) =>
        matches[j].block === block && matches[j].start === start && matches[j].end === end), "search disagreement");
      check(expectedSource === doc.input.text && (!session.source || session.source() === expectedSource), "source disagreement");
    }
    if (audit && (revision === 1 || step > 90)) verifyTree(doc);
    if (audit && revision === 99) {
      await frame();
      await frame();
      const moved = reader.find("Station 640").matches[0];
      check(saved.node.isConnected && moved.block === saved.match.block + 2 &&
        blocksOf(document.querySelector("article"))[moved.block] === saved.node &&
        reader.location().block === saved.place.block + 2 &&
        Math.abs(saved.node.getBoundingClientRect().top - saved.top) < 3 &&
        !reader.reveal(saved.match), "lost reading place after section insertion");
      reader.goTo(0);
    }
    // Probe while the section still displaces all later block positions,
    // then again after the deletion. Exclude these runs from frame metrics.
    if (shiftFind && step >= 99) shifted.push(await window.probe());
    if (step === 100) {
      const result = resolveAnchor(doc, anchor);
      check(["moved", "unchanged"].includes(result.status) &&
        sourceRanges(doc, result.match)?.[0].start === doc.input.text.indexOf(target), "lost anchor");
    }
    if (revision % 10 === 0) {
      const next = await frame();
      frames.push(next - tick);
      tick = next;
    }
  }
  return { edits, searches, frames, work, hits, checksum, shifted };
};

window.verify = expected => {
  const doc = reader.document;
  check(doc.input.text === expected && (!session?.source || session.source() === expected), "source mismatch");
  check(blocksOf(document.querySelector("article")).length === doc.root.children.length, "mounted count");
  for (const [i, el] of Array.from(blocksOf(document.querySelector("article"))).entries()) {
    check(window.useBlockRegistry ? el.hasAttribute("data-scorro-block") && !el.hasAttribute("data-block") :
      el.dataset.block === String(i), "incorrect block marker");
  }
  verifyTree(doc);
  check(retained.doc.input.text === retained.text && !reader.reveal(retained.match), "stale match accepted");
  const old = sourceRanges(retained.doc, retained.match)?.[0];
  check(old && retained.text.slice(old.start, old.end) === "ab", "old revision damaged");
  if (session) check(session.patches === revision && session.searches === revision, "unexpected fallback");
  return { patches: session?.patches, searches: session?.searches, linear: session?.linear() ?? 0 };
};

window.finish = () => {
  session?.close();
  reader.dispose();
  retained = anchor = ops = heading = session = undefined;
};

// A short isolated pane tests range preservation and the handoff to JS.
// Never mix intentional declines into the throughput numbers.
window.guards = async index => {
  const original = "# Manual\n\n東京 😀 ab stable.\n\n| Key | State |\n| --- | --- |\n| a | ready |\n\nTail.";
  const input = { id: "guards", revision: "0", text: original };
  const old = await reader.open(input);
  const trial = await attach(reader, index);
  const select = (selector, value) => {
    const text = document.querySelector(selector).firstChild;
    const start = text.data.indexOf(value);
    document.getSelection().setBaseAndExtent(text, start, text, start + value.length);
    check(reader.selection()?.quote === value, "missing selection");
  };
  const change = async (from, insert, rev) => {
    const next = await trial.apply({ from, to: from, insert }, rev);
    check(next.input.revision === String(rev + 1), "revision after change");
    verifyTree(next);
    return next;
  };
  try {
    const hit = reader.find("ab").matches[0];
    select("article p", "stable");
    const at = original.indexOf("ab");
    const typed = await change(at, "more ", 0);
    const selection = reader.selection();
    check(selection?.revision === "1" && selection.quote === "stable" &&
      selection.ranges[0].start === typed.input.text.indexOf("stable"), "text range moved");
    check(!reader.reveal(hit) && old.input.text === original, "stale revision");
    for (const [from, rev, message] of [[at, 0, "stale session"], [-1, 1, "invalid edit"]]) {
      let reason;
      try { await change(from, "x", rev); } catch (error) { reason = error.message; }
      check(reason === message && reader.document === typed, "accepted invalid edit");
    }
    select("article td:last-child", "ready");
    const row = await change(typed.input.text.indexOf("ready |") + 7, "\n| b | ab |", 1);
    const cell = reader.selection();
    check(cell?.revision === "2" && cell.quote === "ready" &&
      cell.ranges[0].start === row.input.text.indexOf("ready"), "cell range lost");
    check(trial.patches === 2 && reader.find("ab").matches.length === 3, "row search");
    const fallback = await change(row.input.text.indexOf("Tail."), "[[", 2);
    check(trial.fallback === 1 && fallback.input.text.includes("[[Tail."), "unsupported syntax");
    await change(fallback.input.text.indexOf("Tail."), "ab ", 3);
    check(reader.find("ab").matches.length === 4 && trial.patches === 2, "stale index after fallback");
    const resumed = await change(reader.document.input.text.indexOf("stable"), "ab ", 4);
    check(trial.patches === (index ? 3 : 2) && reader.find("ab").matches.length === 5, "lost search after handoff");
    verifyTree(resumed);
    verifyTree(old);
    trial.close();
    // A refused open or truncated seed must not prevent the next edit.
    const text = index ? "ab ".repeat(1001).trim() : "~~~js\nab";
    await reader.open({ id: "declined", revision: "0", text });
    const declined = await attach(reader, index);
    try {
      const doc = await declined.apply({ from: 0, to: text.length, insert: "Next ab" }, 0);
      verifyTree(doc);
      check(declined.fallback === 1 && reader.find("ab").matches.length === 1, "declined open");
      const after = await declined.apply({ from: 7, to: 7, insert: " ab" }, 1);
      verifyTree(after);
      check(reader.find("ab").matches.length === 2 && declined.patches === Number(index), "declined seed recovery");
    } finally {
      declined.close();
    }
  } finally {
    trial.close();
    reader.dispose();
  }
};

window.tables = async args => {
  reader.dispose();
  return (await import("./tables.mjs")).tables(args);
};

window.compatibility = async index => {
  reader.dispose();
  return (await import("./tables.mjs")).compatibility(index);
};

// Replace a real mounted block with each complete input, then reverse the
// change. Keep the original final newline outside the edit when present.
window.conformance = async ({ cases, index, surround }) => {
  const prefix = surround ? "# Before ab\n\n" : "";
  const tail = surround ? "\n\nAfter ab." : "";
  const original = "Old ab.";
  const errors = [];
  let patched = 0, reversed = 0;
  const same = (a, b, field) => {
    const left = canonical(a), right = canonical(b);
    if (left === right) return;
    let i = 0;
    while (left[i] === right[i]) i++;
    throw Error(field + " at " + i + " " + left.slice(i, i + 48) + " vs " + right.slice(i, i + 48));
  };
  function verify(doc, expected) {
    if (reader.document !== doc || doc.partial) throw Error("unpublished");
    same(doc.input, expected.input, "source");
    same(doc.root, expected.root, "tree");
    same(doc.headings, expected.headings, "headings");
    if (blocksOf(document.querySelector("article")).length !== doc.root.children.length) throw Error("DOM");
    for (const q of ["ab", "a", "foo"]) {
      const { matches, truncated } = reader.find(q);
      const actual = matches.map(({ id, revision, block, start, end }) => {
        if (id !== doc.input.id || revision !== doc.input.revision) throw Error("stale match");
        return { block, start, end };
      });
      same({ matches: actual, truncated }, findMatches(expected, q), "search " + q);
      for (const hit of actual) same(sourceRanges(doc, hit), sourceRanges(expected, hit), "range");
    }
  }
  for (const { input, name } of cases) {
    let trial;
    try {
      const body = input.replace(/\n$/, "");
      const snapshot = (value, n) => ({ id: name, revision: String(n),
        text: prefix + value + input.slice(body.length) + tail });
      const old = parseDocument(snapshot(original, 0));
      await reader.open(old);
      const previous = reader.find("ab").matches[0];
      if (index !== null) trial = await attach(reader, index);
      const replaceBody = (from, insert, rev) => trial ? trial.apply({
        from: prefix.length, to: prefix.length + from.length, insert,
      }, rev) : reader.update(snapshot(insert, rev + 1));
      const next = await replaceBody(original, body, 0);
      verify(next, parseDocument(snapshot(body, 1)));
      if (reader.reveal(previous)) throw Error("stale navigation");
      const forward = trial?.patches ?? 0;
      const undo = await replaceBody(body, original, 1);
      verify(undo, parseDocument(snapshot(original, 2)));
      same(old.input, snapshot(original, 0), "old snapshot");
      patched += forward;
      reversed += (trial?.patches ?? 0) - forward;
    } catch (error) {
      errors.push([name, error.message]);
    } finally {
      trial?.close();
      reader.close();
    }
  }
  return { total: cases.length, passed: cases.length - errors.length, ...(index !== null && { patched, reversed }), errors };
};
