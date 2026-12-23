// Minimal native search control. No Sidelit, parser, worker, fonts or event observers.
import { webkit } from "@playwright/test";
import assert from "node:assert/strict";

const variants = ["auto", "third", "visible", "nowrap", "plain"];
const rounds = Number(process.env.SCORRO_ROUNDS || 2);
assert(Number.isSafeInteger(rounds) && rounds > 0);
for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? variants.toReversed() : variants;
  for (const variant of order) {
    const browser = await webkit.launch();
    try {
      for (const position of [0, 4500, 8999]) {
        const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
        try {
          const result = await page.evaluate(async ({ variant, position }) => {
            document.head.innerHTML = `<style>
              body { margin:auto; width:660px; font:20px/1.63 serif }
              section { content-visibility:auto; contain-intrinsic-block-size:auto 100lh }
              .third section:nth-child(3n), .visible section { content-visibility:visible; contain:content }
              .nowrap p { white-space:nowrap; overflow:clip }
            </style>`;
            document.body.className = variant;
            const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
            const start = await frame();
            let section, target;
            const query = "unique search destination";
            for (let i = 0; i < 9000; i++) {
              if (i % 24 === 0) {
                section = document.createElement("section");
                document.body.append(section);
              }
              const p = document.createElement("p");
              const prefix = i === position ? query : "ordinary search location";
              p.innerHTML = prefix + " " + i + ". A <strong>bright star</strong> in the distance. " +
                "A thin cloud crossed the sky while the observer examined the plate. ".repeat(4);
              if (variant === "plain") p.textContent = p.textContent;
              section.append(p);
              if (i === position) target = p;
            }
            const built = performance.now();
            await frame();
            await frame();
            const search = performance.now();
            if (!window.find(query)) throw Error("No match");
            const found = performance.now();
            const range = getSelection().getRangeAt(0);
            target.scrollIntoView({ block: "center" });
            const centered = performance.now();
            const first = await frame();
            await frame();
            const rect = range.getBoundingClientRect();
            if (range.toString() !== query || !target.contains(range.startContainer) ||
                !rect.width || !rect.height || rect.top < 0 || rect.bottom > innerHeight ||
                rect.left < 0 || rect.right > innerWidth) throw Error("Wrong or offscreen match");
            return { build: built - start, settle: search - built, call: found - search,
              center: centered - found, first: first - search, visible: performance.now() - search };
          }, { variant, position });
          console.log(JSON.stringify({ browser: browser.version(), platform: process.platform, round, variant, position, ...result }));
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  }
}
