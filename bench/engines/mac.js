// Injected only by WebDriver or Playwright. Keep the frame clock inside the webview.
async function measureReader(query, mode) {
  const start = performance.now();
  let previous = start, gap = 0;
  const frame = async () => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const now = performance.now();
    if (now - start > 45000) throw Error("Timeout");
    gap = Math.max(gap, now - previous);
    previous = now;
    return now;
  };
  const inPane = (node, pane) => {
    if (!node) return false;
    const rect = node.getBoundingClientRect(), view = pane.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
      rect.top >= Math.max(view.top, 0) && rect.bottom <= Math.min(view.bottom, innerHeight) &&
      rect.left >= view.left && rect.right <= view.right;
  };
  let reader, prose, pane;
  do {
    await frame();
    reader = document.querySelector(".reading-document .scorro-reader");
    if (reader?.dataset.state === "failed") throw Error("Open failed");
    pane = reader?.querySelector(".sc-scroll");
    prose = reader?.querySelector(".scorro-page p");
  } while (!prose?.textContent.startsWith("The observatory logged") || !inPane(prose, pane));
  const firstProse = performance.now() - start;
  while (reader.dataset.state !== "ready") await frame();
  const ready = performance.now() - start;
  // The preview paragraph can be replaced when the complete revision arrives.
  prose = reader.querySelector(".scorro-page p");
  const openingGap = gap;
  gap = 0;

  const panels = {};
  async function openPanel(name, command) {
    let focused;
    const onFocus = event => {
      if (event.target.matches(".sc-find input")) focused = performance.now();
    };
    reader.addEventListener("focusin", onFocus);
    try {
      const startPanel = performance.now();
      command();
      let input;
      do {
        await frame();
        input = reader.querySelector(".sc-find input");
      } while (!input);
      const elapsed = performance.now() - startPanel;
      if (document.activeElement !== input || focused === undefined) throw Error("Missing Find focus");
      panels[name] = { focus: focused - startPanel, frame: elapsed };
      return input;
    } finally {
      reader.removeEventListener("focusin", onFocus);
    }
  }
  const toolbar = () => reader.querySelector('button[aria-label="Find in document"]').click();
  let target, findPanel, findStart;
  if (mode === "native") {
    getSelection().removeAllRanges();
    findStart = performance.now();
    if (!window.find(query) || getSelection().toString() !== query) throw Error("Native match");
    target = getSelection().getRangeAt(0);
    target.startContainer.parentElement.scrollIntoView({ block: "center" });
  } else {
    const input = await openPanel("immediate", toolbar);
    findPanel = panels.immediate.frame;
    findStart = performance.now();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const dispatch = performance.now() - findStart;
  await frame();
  await frame();
  if (mode === "indexed") {
    if (reader.querySelector('.sc-find [role="status"]')?.textContent !== "1 / 1") throw Error("Count");
    const mark = CSS.highlights?.get("scorro-found");
    target = mark ? [...mark][0] : reader.querySelector(".scorro-page .sc-found");
  }
  const node = target instanceof Range ? target.startContainer : target;
  const match = target instanceof Range ? target.toString() : target?.textContent;
  if (!pane.contains(node) || match !== query || !inPane(target, pane)) throw Error("Wrong or offscreen result");
  const findThroughFrames = performance.now() - findStart;
  const findGap = gap;

  if (mode === "indexed") {
    reader.querySelector('button[aria-label="Close search"]').click();
    await frame();
    reader.querySelector('button[aria-label="Back"]').click();
  } else {
    getSelection().removeAllRanges();
    pane.scrollTop = 0;
  }
  do { await frame(); } while (!inPane(prose, pane));
  gap = 0;
  for (let i = 0; i < 30; i++) {
    pane.scrollTop += 80;
    await frame();
  }
  if (pane.scrollTop < 2000) throw Error("Scroll stalled");
  const scrollGap = gap;
  pane.scrollTop = 0;
  await frame();
  await frame();
  if (!inPane(prose, pane)) throw Error("Return failed");
  if (mode === "indexed") {
    // Leave the immediate search and scroll clocks untouched. Also measure
    // a settled toolbar open and the reader's keyboard handler after return.
    await new Promise(resolve => setTimeout(resolve, 1000));
    for (const name of ["settled", "shortcut"]) {
      pane.focus({ preventScroll: true });
      await frame();
      await openPanel(name, name === "settled" ? toolbar : () => pane.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true, cancelable: true })));
      reader.querySelector('button[aria-label="Close search"]').click();
      await frame();
      if (reader.querySelector(".sc-find") || !inPane(prose, pane)) throw Error("Find dismissal");
    }
  }
  const classes = reader.querySelector(".scorro-page").classList;
  const layout = classes.contains("sc-eager") ? "eager" : classes.contains("sc-long") ? "deferred" : "ungrouped";
  return { firstProse, ready, openingGap, findPanel, panels, dispatch, findThroughFrames, findGap, scrollGap, layout };
}
