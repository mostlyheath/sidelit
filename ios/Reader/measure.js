// XCTest-only WKWebView.callAsyncJavaScript body. Pass terms as an argument
// after readiness. This file is outside Reader/dist and contains no fixtures.
const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
const view = document.querySelector(".scorro");
const intervals = [];
const lookupMs = [];
let hits = 0;
await document.fonts.ready;
for (const query of terms) {
  const start = await frame();
  window.sidelit({ type: "find", query });
  await frame();
  const end = await frame();
  const [range] = CSS.highlights.get("sidelit-find") ?? [];
  const rect = range?.getBoundingClientRect();
  const pane = view.getBoundingClientRect();
  if (rect?.height && rect.top < pane.bottom && rect.bottom > pane.top &&
      rect.left < pane.right && rect.right > pane.left && range.toString() === query) {
    hits++;
    lookupMs.push(Math.round(end - start));
  }
}

// Start at the top of the first scrollable section. Advance past a short
// lead, but never include a discontinuous section jump in scroll timings.
window.sidelit({ type: "jump", block: 0 });
for (let i = 0; i < 8 && view.scrollHeight <= view.clientHeight; i++) {
  const page = view.firstElementChild;
  window.sidelit({ type: "nextSection" });
  if (page === view.firstElementChild) break;
}
view.scrollTop = 0;
const distance = Math.max(0, view.scrollHeight - view.clientHeight);
if (distance) {
  let previous = await frame();
  for (let i = 1; i <= 90; i++) {
    view.scrollTop = Math.min(distance / 90, 38) * i;
    const now = await frame();
    intervals.push(now - previous);
    previous = now;
  }
}
intervals.sort((a, b) => a - b);
return {
  scrollFrames: intervals.length,
  scrollMaxMs: Math.round(intervals.at(-1) ?? 0),
  scrollP95Ms: Math.round(intervals[Math.floor(intervals.length * 0.95)] ?? 0),
  scrollStalls: intervals.filter(ms => ms > 50).length,
  hits, lookupMs,
};
