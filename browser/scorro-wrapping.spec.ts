import { expect, test } from "@playwright/test";
import { scorroReport } from "../bench/scorro-report";

test("deferred wrapping keeps visible prose, destinations and print fully typeset", async ({ page }) => {
  await page.route("**/scorro-wrap.html", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><main style="height:340px;width:700px"></main>',
  }));
  await page.goto("/scorro-wrap.html");
  const harness = await page.evaluateHandle(async () => {
    const load = (path: string) => import(path);
    await load("/packages/engine/src/page.css");
    const { createReader } = await load("/packages/engine/src/reader.ts") as typeof import("../packages/engine/src/reader");
    const host = document.querySelector("main")!;
    return { reader: createReader(host, { onLink: () => {} }), host };
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const result = await harness.evaluate(async ({ reader, host }, text) => {
    Object.defineProperty(window, "requestIdleCallback", { value: undefined });
    Object.defineProperty(navigator, "deviceMemory", { value: 8, configurable: true });
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const view = host.querySelector(".sc-scroll")!;
    const article = host.querySelector("article")!;
    const wrapping = (p: Element) => getComputedStyle(p).getPropertyValue("text-wrap-style");
    const missed: number[] = [];
    function check() {
      const pane = view.getBoundingClientRect();
      for (const row of article.querySelectorAll(".sc-batch")) {
        const box = row.getBoundingClientRect();
        if (box.top >= pane.bottom || box.bottom <= pane.top) continue;
        const p = row.querySelector("p")!;
        if (wrapping(p) !== "pretty") missed.push(Number(p.getAttribute("data-block")));
      }
    }
    const opening = reader.open({ id: "large", revision: "1", text });
    await Promise.resolve();
    const early = !!article.querySelector("p") && !reader.document;
    await opening;
    await frame();
    const pending = article.querySelectorAll(".sc-unread").length;
    const link = article.querySelector<HTMLAnchorElement>(".sc-unread a")!;
    link.focus({ preventScroll: true });
    const focus = wrapping(link.closest("p")!);
    link.blur();
    const query = "Exposure 91.3.";
    const target = reader.find(query, 1).matches[0];
    const p = article.querySelector('[data-block="' + target.block + '"]')!;
    const before = wrapping(p);
    const jumped = reader.reveal(target);
    const after = wrapping(p);
    await frame();
    check();
    const row = p.closest(".sc-batch")!;
    const prepared = row.classList.contains("sc-arrival");
    const mutations = new MutationObserver(() => {});
    mutations.observe(article, { subtree: true, attributes: true, attributeFilter: ["class"] });
    reader.reveal(target);
    const repeatedWrites = mutations.takeRecords().length;
    mutations.disconnect();
    reader.goTo(0);
    const released = !row.classList.contains("sc-arrival") && wrapping(p) === "pretty";
    const nativeQuery = "Exposure 126.2.";
    getSelection()!.removeAllRanges();
    const found = (window as Window & { find(q: string): boolean }).find(nativeQuery);
    const selection = getSelection()!;
    const range = selection.getRangeAt(0);
    range.startContainer.parentElement!.scrollIntoView({ block: "center" });
    await frame();
    check();
    await frame();
    const hit = range.getBoundingClientRect(), pane = view.getBoundingClientRect();
    const visible = found && hit.top >= pane.top && hit.bottom <= pane.bottom && selection.toString() === nativeQuery;
    for (const fraction of [.13, .91, .52, .04, .76, .28]) {
      view.scrollTop = fraction * view.scrollHeight;
      await frame();
      check();
      await frame();
      check();
    }
    // Approach an untouched group in steps smaller than half the pane.
    const next = article.querySelector(".sc-unread")!;
    view.scrollTop += next.getBoundingClientRect().top - view.getBoundingClientRect().bottom - 3 * view.clientHeight;
    await frame();
    for (let i = 0; i < 20; i++) {
      view.scrollTop += 80;
      await frame();
      check();
    }
    const approached = !next.classList.contains("sc-unread");
    reader.setAppearance({ fontSize: 24, width: 24 });
    await frame();
    await frame();
    check();
    return { early, pending, before, focus, jumped, after, prepared, repeatedWrites, released, approached,
      missed, alreadyRead: wrapping(p), visible, selected: selection.toString() };
  }, scorroReport(180));
  expect(result.pending).toBeGreaterThan(20);
  expect(result).toMatchObject({
    early: true, before: "auto", focus: "pretty", jumped: true, after: "pretty", missed: [], alreadyRead: "pretty",
    prepared: true, repeatedWrites: 0, released: true, approached: true, visible: true, selected: "Exposure 126.2.",
  });
  const unread = await page.evaluateHandle(() => document.querySelector("main .sc-unread p")!);
  await page.emulateMedia({ media: "print" });
  expect(await unread.evaluate(p => getComputedStyle(p).getPropertyValue("text-wrap-style"))).toBe("pretty");
  await page.emulateMedia({ media: "screen" });
  const constrained = await harness.evaluate(async ({ reader, host }, text) => {
    const active = () => host.querySelectorAll(".sc-unread").length;
    Object.defineProperty(navigator, "deviceMemory", { value: 4, configurable: true });
    await reader.open({ id: "small-memory", revision: "1", text });
    const lowMemory = active();
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    host.style.width = "390px";
    await reader.open({ id: "phone", revision: "1", text });
    const phone = active();
    reader.close();
    return [lowMemory, phone, active()];
  }, scorroReport(80));
  expect(constrained).toEqual([0, 0, 0]);
  expect(errors).toEqual([]);
});
