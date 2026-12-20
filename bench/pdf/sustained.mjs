import assert from "node:assert/strict";

// Ten sets of ten adjacent turns. Reverse at the ends of short scan books.
// Long books visit disjoint sections to expose caches that grow per page.
export function itinerary(pages) {
  assert(pages >= 8);
  const steps = [];
  let number = 1;
  for (let block = 0; block < 10; block++) {
    let direction = 1;
    for (let i = 0; i < 10; i++) {
      if (number === pages) direction = -1;
      if (number === 1) direction = 1;
      number += direction;
      steps.push({ action: direction > 0 ? "Next page" : "Previous page", number, kind: "turn", rest: i === 0 });
    }
    for (const action of ["Zoom in", "Zoom in", "Zoom in", "Fit to width"]) {
      steps.push({ action, number, kind: action === "Zoom in" ? "zoom" : "fit" });
    }
    // Seven tenths of a book per jump cycles through all ten sections.
    const target = 1 + Math.floor(pages * ((block + 1) * 7 % 10) / 10);
    number = target === number ? number % pages + 1 : target;
    steps.push({ action: "jump", number, kind: "jump" });
  }
  return steps;
}

export async function sustain({ page, pages, sample, measure, times, pause, workers, close, collect, cycles }) {
  const checkpoints = [];
  const fit = times.open.pixels;
  let pixels = fit;
  const path = itinerary(pages);
  assert.equal(path.at(-1).number, 1);
  for (let index = 0; index < cycles * path.length; index++) {
    const step = path[index % path.length];
    const { kind, action, number, rest } = step;
    if (rest && pause) await page.waitForTimeout(pause);
    const key = kind + index;
    await measure(key, action, number);
    const result = times[key];
    assert(kind === "zoom" ? result.pixels > pixels : result.pixels === fit, "Wrong canvas scale");
    pixels = result.pixels;
    if (kind === "jump") {
      assert.equal(page.workers().length, workers);
      checkpoints.push(await sample());
    }
  }
  await page.waitForTimeout(500);
  const settled = await sample();
  const live = await collect();
  await close();
  await page.waitForTimeout(500);
  const closed = await sample();
  const collected = await collect();
  // Check the same viewer can still start and release a second document.
  await measure("reopen", "reopen", 1);
  assert.equal(times.reopen.pixels, fit);
  await close();
  await page.waitForTimeout(500);
  const final = await collect();
  return { checkpoints, settled, live, closed, collected, final };
}
