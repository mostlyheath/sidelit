import { expect, test } from "@playwright/test";

test("streaming a fenced sample keeps the selection, index and mounted prefix without more workers", async ({ page }) => {
  await page.route("**/stream.html", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><main style="height:400px"></main>',
  }));
  await page.goto("/stream.html");
  let workers = 0;
  page.on("worker", () => workers++);
  const result = await page.evaluate(async () => {
    const entry = "/packages/engine/src/reader.ts";
    const { createReader } = await import(entry) as typeof import("../packages/engine/src/reader");
    const reader = createReader(document.querySelector("main")!);
    try {
      let text = "# Example\n\n~~~ts\n";
      await reader.open({ id: "stream", revision: "0", text });
      const title = document.querySelector("h1")!;
      const selection = getSelection()!;
      selection.setBaseAndExtent(title.firstChild!, 0, title.firstChild!, 7);
      reader.find("東京");
      for (const [i, chunk] of ["const city", " = '東京';", "\n// <img src=x>", "\n~~", "~"].entries()) {
        text += chunk;
        const revision = String(i + 1);
        await reader.update({ id: "stream", revision, text });
        const hits = reader.find("東京").matches;
        if (hits.length !== Number(i > 0) || (i && hits[0].revision !== revision)) throw Error("Stale search");
        if (!title.isConnected || reader.selection()?.revision !== revision) throw Error("Lost the prefix");
      }
      const anchor = reader.selection();
      const code = document.querySelector("pre code")!;
      return { selected: anchor?.quote, offset: anchor?.ranges[0].start, code: code.textContent,
        inert: !document.querySelector("img"), jump: reader.reveal(reader.find("東京").matches[0]) };
    } finally { reader.dispose(); }
  });
  expect(result).toEqual({ selected: "Example", offset: 2, code: "const city = '東京';\n// <img src=x>",
    inert: true, jump: true });
  expect(workers).toBe(1);
});

test("a long streamed fence crosses the ordinary edit limit without a second worker", async ({ page }) => {
  await page.route("**/long-stream.html", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><main style="height:400px"></main>',
  }));
  await page.goto("/long-stream.html");
  let workers = 0;
  page.on("worker", () => workers++);
  const result = await page.evaluate(async () => {
    const entry = "/packages/engine/src/reader.ts";
    const { createReader } = await import(entry) as typeof import("../packages/engine/src/reader");
    const reader = createReader(document.querySelector("main")!);
    try {
      const text = "# Answer\n\n~~~text\n" + "line of output\n".repeat(545);
      await reader.open({ id: "answer", revision: "1", text });
      const title = document.querySelector("h1")!;
      reader.find("東京");
      const chunk = "東京 <img src=x>\n";
      await reader.update({ id: "answer", revision: "2", text: text + chunk.repeat(120) });
      await reader.update({ id: "answer", revision: "3", text: text + chunk.repeat(120) + "~~~" });
      const hits = reader.find("東京").matches;
      return { title: title.isConnected, count: hits.length, revision: hits[0].revision,
        inert: !document.querySelector("img"), jump: reader.reveal(hits.at(-1)!) };
    } finally { reader.dispose(); }
  });
  expect(result).toEqual({ title: true, count: 120, revision: "3", inert: true, jump: true });
  expect(workers).toBe(1);
});
