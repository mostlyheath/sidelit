// The allowed part of raw HTML is drawn over the page while reading (src/html-draw.ts, src/html-allow.ts) and never
// enters the draft; everything else stays as text. Nothing it draws may run script, load from the network, or navigate.
import type { Page } from "@playwright/test";
import { BASE, ROOT, editor, expect, modeButton, tabs, test, toolbar, type Mock } from "./fixtures";
import { README_CONFIG, README_MD, README_SAMPLE } from "./views/views";
import { UNSAFE_DOCUMENT, UNSAFE_HTML } from "../tests/html-cases";
import { MAX_HTML_IMAGES } from "../src/html-allow";

const clean = async (page: Page, mock: Mock, path: string, text: string) => {
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(path)).toBe(text);
};
// A tag as it would show if it were left as text.
const TAG_TEXT = /<\/?(kbd|sub|sup|mark|u|ins|del|s|small|b|i|em|strong|code|br|details|summary|div|p|table|tr|td|th|img|a|dl|dt|dd)\b[^>]*>/i;

test.describe("a README with raw HTML", () => {
  test.use({ config: README_CONFIG });

  test("Read draws the allowed HTML, and no tag shows as text", async ({ page, mock }) => {
    const page_ = editor(page);
    await expect(page_.locator(".sidelit-disclosure").first()).toBeVisible();
    const shown = await page_.evaluate((root) => (root as HTMLElement).innerText);
    expect(shown).not.toMatch(TAG_TEXT);
    await expect(page_.locator("kbd")).toHaveText(["Cmd", "Shift", "P", "Ctrl", "Cmd", "Ctrl", "C", "Enter", "?"]);
    for (const tag of ["sub", "sup", "mark", "ins", "del", "u", "small", "s", "code.sidelit-html-inline"]) await expect(page_.locator(tag).first()).toBeVisible();
    // The heading inside <div align="center"> is centered, and its tags are hidden.
    await expect(page_.getByRole("heading", { name: "Tidewater" })).toHaveCSS("text-align", "center");
    // The HTML table reads like the Markdown table above it.
    const [markdownCell, htmlCell] = [page_.locator(".milkdown-table-block table th").first(), page_.locator(".sidelit-html table th").first()];
    for (const property of ["background-color", "border-top-color", "padding-left", "font-weight"]) {
      expect(await htmlCell.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property)).toBe(await markdownCell.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property));
    }
    await expect(page_.locator(".sidelit-html td[colspan='2']")).toHaveText("Windows, not yet");
    // The image loads through image_data, as a Markdown image does, and is never given the document's own path.
    const image = page_.locator(".sidelit-html img");
    await expect(image).toHaveAttribute("src", /^data:image\/png;base64,/);
    expect((await mock.calls("image_data")).map((call) => call.args.reference).sort()).toEqual(["assets/flow.svg", "assets/sidelit.png"]);
    // The SVG diagram draws as an image, at its viewBox size.
    const diagram = page_.getByAltText(/^A note points at code/);
    await expect(diagram).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
    expect(await diagram.evaluate((img: HTMLImageElement) => [img.width, img.height])).toEqual([560, 120]);
    // A link has no href; following it goes to open_link, and the page stays where it is.
    const link = page_.locator(".sidelit-html [data-sidelit-href]", { hasText: "Documentation" });
    expect(await link.getAttribute("href")).toBeNull();
    const url = page.url();
    await link.click();
    await link.focus();
    await page.keyboard.press("Enter");
    expect((await mock.waitForCall("open_link", 2)).map((call) => call.args.reference)).toEqual(["https://example.com/docs", "https://example.com/docs"]);
    expect(page.url()).toBe(url);
    await clean(page, mock, README_MD, README_SAMPLE);
  });

  test("a disclosure opens and closes by pointer and key, and says which", async ({ page, mock }) => {
    const page_ = editor(page);
    const why = page_.getByRole("button", { name: "Why another notes tool?" });
    const body = page_.getByText("Because notes drift.");
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await expect(body).toBeHidden();
    await why.click();
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await expect(body).toBeVisible();
    // The control is drawn again; focus stays on it, so the keys go on working.
    await expect(why).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await expect(body).toBeHidden();
    await page.keyboard.press(" ");
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await expect(why).toBeFocused();

    // `<details open>` starts open; a summary in its own block, and a disclosure inside another, work too.
    await expect(page_.getByRole("button", { name: "Open from the start" })).toHaveAttribute("aria-expanded", "true");
    const outer = page_.getByRole("button", { name: "A summary in a block of its own" });
    await expect(page_.getByRole("button", { name: "And a disclosure inside it" })).toBeHidden();
    await outer.click();
    const inner = page_.getByRole("button", { name: "And a disclosure inside it" });
    await expect(inner).toHaveAttribute("aria-expanded", "false");
    await inner.click();
    await expect(page_.getByText("Nested, and closed until opened.")).toBeVisible();

    // One complete block, by key.
    const one = page_.getByRole("button", { name: "All in one block" });
    await one.focus();
    await page.keyboard.press("Enter");
    await expect(one).toHaveAttribute("aria-expanded", "true");
    await expect(page_.locator(".sidelit-details-body", { hasText: "A short answer, with" })).toBeVisible();

    // Reading the file again from disk keeps what the reader opened.
    await mock.changeOnDisk(README_MD, README_SAMPLE.replace("Made with care.", "Made with care, again."));
    await expect(page_.locator(".sidelit-html", { hasText: "Made with care, again." })).toBeVisible();
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await expect(inner).toHaveAttribute("aria-expanded", "true");
    await expect(page_.locator(".sidelit-details-body", { hasText: "A short answer, with" })).toBeVisible();
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Find reaches text inside a closed disclosure, and opens it", async ({ page }) => {
    const page_ = editor(page);
    await expect(page_.getByRole("button", { name: "A summary in a block of its own" })).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Control+f");
    await page.getByRole("textbox", { name: "Find in document" }).fill("closed until opened");
    await expect(page.getByRole("search", { name: "Find bar" }).getByRole("status")).toHaveText("1 of 1");
    await expect(page_.locator(".sidelit-find.active")).toBeVisible();
    await expect(page_.getByRole("button", { name: "A summary in a block of its own" })).toHaveAttribute("aria-expanded", "true");
    await expect(page_.getByRole("button", { name: "And a disclosure inside it" })).toHaveAttribute("aria-expanded", "true");
    // The reader can close it again while Find is open.
    await page_.getByRole("button", { name: "And a disclosure inside it" }).click();
    await expect(page_.getByRole("button", { name: "And a disclosure inside it" })).toHaveAttribute("aria-expanded", "false");
  });

  test("keys and clicks in Read change nothing, and Edit shows the source", async ({ page, mock }) => {
    const page_ = editor(page);
    await page_.locator("kbd").first().click();
    for (const key of ["x", "Enter", "Backspace", "Delete", "Tab"]) await page.keyboard.press(key);
    await page_.getByRole("button", { name: "Why another notes tool?" }).click();
    for (const key of ["Backspace", "Delete", "y", "Enter"]) await page.keyboard.press(key);
    await page_.locator(".sidelit-html td").first().click();
    for (const key of ["Backspace", "z", "Enter"]) await page.keyboard.press(key);
    await page_.getByText("First line").click();
    for (const key of ["End", "Backspace", "Delete", "Enter"]) await page.keyboard.press(key);
    await page.waitForTimeout(400);
    await clean(page, mock, README_MD, README_SAMPLE);

    await modeButton(page, "Edit").click();
    await expect(page_).toHaveAttribute("contenteditable", "true");
    await expect(page_.locator(".sidelit-disclosure, .sidelit-html, kbd")).toHaveCount(0);
    const source = await page_.evaluate((root) => (root as HTMLElement).innerText);
    for (const tag of ["<kbd>", "</kbd>", "<details>", "<summary>Why another notes tool?</summary>", "</details>", '<div align="center">', "<table>", "<br>"]) expect(source).toContain(tag);
    await expect(page_.getByText("Because notes drift.")).toBeVisible();
    await modeButton(page, "Read").click();
    await expect(page_.locator(".sidelit-disclosure").first()).toBeVisible();
    await clean(page, mock, README_MD, README_SAMPLE);
  });
});

test.describe("unsafe HTML", () => {
  const UNSAFE = `${ROOT}/unsafe.md`;
  test.use({ config: { ...BASE, files: { ...BASE.files, [UNSAFE]: UNSAFE_DOCUMENT, [`${ROOT}/a.png`]: "" }, open: [UNSAFE] } });

  test("stays text or is drawn harmlessly: no script runs, no request leaves, no navigation", async ({ page, mock, baseURL }) => {
    const dialogs: string[] = [], away: string[] = [];
    page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    page.on("request", (request) => { if (!request.url().startsWith(baseURL!) && !request.url().startsWith("data:")) away.push(request.url()); });
    await page.route("**/*attacker.invalid*/**", (route) => { away.push(route.request().url()); return route.abort(); });
    const url = page.url();
    const page_ = editor(page);
    await expect(page_.getByText("The end.")).toBeVisible();
    // Drawn where allowed: the style, class, id, and handlers are gone, the text stays.
    await expect(page_.locator(".sidelit-html p", { hasText: "styled" })).toBeVisible();
    await expect(page_.locator(".sidelit-html p", { hasText: "hover" })).toBeVisible();
    await expect(page_.locator(".sidelit-html [data-sidelit-href]", { hasText: "remote link" })).toBeVisible();
    // Everything drawn is from the list, with only the attributes it allows.
    const found = await page_.evaluate((root) => {
      const bad: string[] = [];
      for (const element of root.querySelectorAll("*")) {
        const name = element.localName;
        if (["script", "iframe", "object", "embed", "form", "input", "style", "link", "meta", "base", "math", "noscript", "template", "frame", "frameset", "textarea", "select"].includes(name)) bad.push(name);
        if (name === "svg" && !element.closest(".sidelit-disclosure, .sidelit-alert-title, .sidelit-note-back")) bad.push("svg");
        for (const attribute of element.attributes) if (/^on/i.test(attribute.name) || attribute.name === "srcset" || attribute.name === "xlink:href") bad.push(`${name}@${attribute.name}`);
        if (element.closest(".sidelit-html") && element.localName !== "svg" && element.localName !== "path") {
          for (const attribute of element.attributes) if (!["class", "colspan", "rowspan", "start", "title", "alt", "width", "height", "src", "data-sidelit-href", "role", "tabindex", "type", "aria-expanded", "hidden", "data-sidelit-overlay", "contenteditable", "aria-hidden"].includes(attribute.name)) bad.push(`${name}@${attribute.name}=${attribute.value}`);
          if (element.hasAttribute("src") && !/^data:image\/(png|gif);base64,/.test(element.getAttribute("src")!)) bad.push(`src=${element.getAttribute("src")}`);
          if (element.hasAttribute("href")) bad.push(`href=${element.getAttribute("href")}`);
        }
      }
      return bad;
    });
    expect(found).toEqual([]);
    // What is not allowed shows as its source.
    for (const text of ["<script>window.__pwned=1</script>", "<iframe", "<object", "<embed", "<form", "<style>", "<svg", "<math>", "<base", "<meta", "<link", "<noscript>", "<template>"])
      expect(await page_.evaluate((root) => (root as HTMLElement).innerText)).toContain(text);
    // Hover, click, and press keys on everything drawn.
    for (const element of await page_.locator(".sidelit-html *, kbd, mark").all()) {
      if (!(await element.isVisible())) continue;
      await element.dispatchEvent("mouseover");
      await element.click({ force: true });
    }
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBeUndefined();
    expect(dialogs).toEqual([]);
    expect(away).toEqual([]);
    expect(page.url()).toBe(url);
    // Links went to open_link, which decides in Rust; images to image_data, which refuses anything not on disk.
    for (const call of await mock.calls("open_link")) expect(call.args.reference).toMatch(/^https:\/\/attacker\.invalid\/page$/);
    expect((await mock.calls("image_data")).map((call) => call.args.reference).sort()).toEqual(["a.png", "a.png", "a.png", "https://attacker.invalid/pixel.png", "x", "x"].sort());
    await clean(page, mock, UNSAFE, UNSAFE_DOCUMENT);
  });

  test("draws at most the image limit from HTML in one page; the rest show their description", async ({ page, mock }) => {
    const many = Array.from({ length: MAX_HTML_IMAGES + 5 }, (_, i) => `<p><img src="a.png" alt="picture ${i}"></p>`).join("\n\n") + "\n\nThe end.\n";
    await mock.changeOnDisk(UNSAFE, many);
    const page_ = editor(page);
    await expect(page_.getByText("The end.")).toBeVisible();
    await expect(page_.locator(".sidelit-html img")).toHaveCount(MAX_HTML_IMAGES);
    await expect(page_.locator(".sidelit-html", { hasText: `picture ${MAX_HTML_IMAGES + 4}` })).toBeVisible();
  });

  test("the sanitizer and the check after it, in a real browser, keep only the list", async ({ page }) => {
    const results = await page.evaluate(async (cases) => {
      const allow = await import("/src/html-allow.ts" as string) as typeof import("../src/html-allow");
      const names = (nodes: import("../src/html-allow").Described[]): string[] =>
        nodes.flatMap((node) => "text" in node ? [] : [node.tag, ...node.attributes.map(([name, value]) => `${node.tag}@${name}=${value}`), ...names(node.children)]);
      return cases.map(([name, source]) => {
        const tree = allow.sanitizeHtml(source);
        return [name, tree ? names(tree) : null] as const;
      });
    }, UNSAFE_HTML);
    const drawn = Object.fromEntries(results);
    // Refused whole: shown as source.
    for (const name of ["script", "script inside an allowed tag", "iframe", "iframe srcdoc", "object", "embed", "form and inputs", "style element", "svg with script", "svg onload",
      "math with a link", "base", "meta refresh", "link stylesheet", "clobbering a form", "unclosed", "tag inside a tag", "misnested table", "deeply nested", "noscript mutation", "template",
      "svg and style namespace confusion", "mathml table mglyph", "form math mglyph", "comment hiding a script", "processing instruction", "CDATA", "uppercase script", "null byte in a tag"])
      expect(drawn[name], name).toBeNull();
    // Drawn without what was not allowed.
    expect(drawn["event handlers"]).toEqual(["p"]);
    expect(drawn["style attribute"]).toEqual(["p"]);
    expect(drawn["class and id"]).toEqual(["p"]);
    expect(drawn["clobbering by id"]).toEqual(["p"]);
    expect(drawn["clobbering by name"]).toEqual(["p", "img", "img@src=a.png", "img", "img@src=a.png"]);
    expect(drawn["img onerror"]).toEqual(["p", "img", "img@src=x"]);
    expect(drawn["img srcset"]).toEqual(["p", "img", "img@src=a.png", "img@alt=srcset"]);
    expect(drawn["img data: URL"]).toEqual(["p", "img", "img@alt=data"]);
    expect(drawn["javascript: link"]).toEqual(["p", "a"]);
    expect(drawn["javascript: link with spaces and case"]).toEqual(["p", "a"]);
    expect(drawn["data: link"]).toEqual(["p", "a"]);
    expect(drawn["details with a handler"]).toEqual(["details", "details@open=", "summary"]);
    expect(drawn["title holding markup"]).toEqual(["p", "abbr", "abbr@title=<img src=x onerror=window.__pwned=1>"]);
    for (const [name, found] of results) if (found) for (const entry of found) expect(entry, name).toMatch(/^(p|a|img|abbr|details|summary)(@(src|alt|title|open|href)=.*)?$/s);
  });
});
