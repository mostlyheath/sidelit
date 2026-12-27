// Build public documentation from an explicit list. Keep private trial notes out of the site.
import { appendFile, copyFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { diagrams } from "../site/scorro/diagrams.mjs";
import { widgets } from "../site/scorro/widgets.mjs";
import MarkdownIt from "markdown-it";
import { build } from "vite";

const out = "test-results/scorro-site";
const src = "site/scorro";
const theme = await readFile(src + "/theme.js", "utf8");
const origin = "https://scorro.mostlyheath.com";
const repo = "https://github.com/mostlyheath/sidelit";
const manifest = JSON.parse(await readFile(out + "/widgets.json", "utf8"));
await unlink(out + "/widgets.json");
const entries = { examples: manifest["main.ts"], benchmarks: manifest["benchmarks.ts"] };
if (!entries.examples || !entries.benchmarks) throw Error("Missing resource bundles");
await build({ configFile: "vite.scorro.config.ts", build: {
  outDir: "../" + out + "/playground/reader", license: { fileName: "third-party.md" },
} });
for (const file of ["mark.svg", "docs.css", "docs.js", "site.css", "diagrams.css"]) await copyFile(src + "/" + file, out + "/" + file);
for (const name of ["ibm-plex-sans", "national-park"]) {
  const dir = "node_modules/@fontsource-variable/" + name;
  await copyFile(dir + "/files/" + name + "-latin-wght-normal.woff2", out + "/" + name + ".woff2");
  await appendFile(out + "/third-party.md", "\n## " + name + "\n\n" + await readFile(dir + "/LICENSE", "utf8"));
}

const sections = {
  "Getting started": [
    ["home", "Introduction", "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"],
    ["architecture", "Architecture", "M12 2 1 7l11 5 11-5zM1 12l11 5 11-5M1 17l11 5 11-5"],
    ["quickstart", "Quickstart", "M14 2 4 14h7l-1 8 10-12h-7z"],
    ["downloads", "Downloads", "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"],
  ],
  "Guides": [
    ["reader", "Markdown reader", "M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3"],
    ["bb", "Scorro for bb", "M3 4h18v16H3zM12 4v16M6 9h3m-3 4h3"],
    ["updates", "Incremental updates", "M4 12a8 8 0 0 1 14-5l2 3m0-6v6h-6M20 12a8 8 0 0 1-14 5l-2-3m0 6v-6h6"],
    ["navigation", "Search & navigation", "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6"],
    ["anchors", "Passage anchors", "M6 3h12v18l-6-4-6 4z"],
    ["appearance", "Appearance", "M2 19 9 4l7 15M5 14h8m4-4h5m-2.5 0v9"],
    ["react", "React integration", "M8 6 2 12l6 6m8-12 6 6-6 6M14 4l-4 16"],
    ["node", "Server-side parsing", "M3 5h18v14H3zM7 9l3 3-3 3m6 0h4"],
    ["pdf", "PDF viewer", "M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"],
  ],
  "Reference": [
    ["api", "Markdown API", "M9 3Q6 3 6 6v3q0 3-3 3 3 0 3 3v3q0 3 3 3M15 3q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3"],
    ["render", "Loader & renderer", "M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"],
    ["pdf-api", "PDF API", "M5 3h14v18H5zM9 9l-2 3 2 3m6-6 2 3-2 3"],
    ["troubleshooting", "Troubleshooting", "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.1"],
  ],
  "Resources": [
    ["examples", "Examples", "M3 4h18v16H3zM3 9h18M8 9v11"],
    ["benchmarks", "Benchmarks", "M4 3v18h17M9 16v-4m5 4V6m5 10V9"],
    ["playground", "Playground", "M6 3v18l15-9z"],
  ],
};
const pages = Object.entries(sections).flatMap(([group, entries]) =>
  entries.map(([id, title, path]) => ({ group, id, title, path, url: id === "home" ? "/" : "/" + id + "/" })));
const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
const arrow = icon("M4 12h16m-7-7 7 7-7 7");
const external = icon("M5 19 19 5M6 5h13v13");
const search = icon(pages.find(p => p.id === "navigation").path);
const md = new MarkdownIt();
const escape = md.utils.escapeHtml;
const index = [];
md.renderer.rules.fence = (tokens, i) => {
  const { info, content } = tokens[i];
  if (info === "widget") {
    const key = content.trim();
    if (!Object.hasOwn(widgets, key)) throw Error("Unknown widget " + key);
    return widgets[key];
  }
  return `<div class="code"><div><span>${escape(info)}</span><button aria-label="Copy code">${icon("M8 8h12v13H8zM4 16V3h11")}<span>Copy</span></button></div>
    <pre tabindex="0"><code>${escape(content.trimEnd())}</code></pre></div>`;
};

for (const [i, page] of pages.entries()) {
  const { group, id, title, url } = page;
  let source = await readFile(src + "/docs/" + id + ".md", "utf8");
  // Display the same source files that run in the isolated consumer tests.
  for (const file of ["vanilla/main.js", "node/main.mjs", "pdf/main.js", "react/main.jsx"]) {
    if (source.includes("@" + file)) source = source.replace("@" + file, (await readFile("examples/scorro/" + file, "utf8")).trim());
  }
  const sections = [];
  const tokens = md.parse(source, {});
  let result = { title, url, heading: "", text: "" };
  index.push(result);
  for (const [n, token] of tokens.entries()) {
    if (token.type === "heading_open") {
      const heading = tokens[n + 1].content;
      const key = heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "");
      token.attrSet("id", key);
      if (token.tag === "h2") sections.push(`<a href="#${key}">${escape(heading)}</a>`);
      result = { title, url: url + "#" + key, heading, text: "" };
      index.push(result);
    } else if (token.content && token.info !== "widget") result.text += token.content + " ";
  }
  const hasDiagram = tokens.some(t => t.info === "widget" && Object.hasOwn(diagrams, t.content.trim()));
  const body = md.renderer.render(tokens, md.options, {});
  const sidebar = pages.map((p, j) =>
    (p.group === pages[j-1]?.group ? "" : `<h2>${p.group}</h2>`) +
    `<a href="${p.url}" ${id === p.id ? 'aria-current="page"' : ""}>${icon(p.path)}${escape(p.title)}</a>`).join("");
  const pager = (p, label) => p ? `<a rel="${label === "Next" ? "next" : "prev"}" href="${p.url}"><small>${label}</small>${escape(p.title)} ${arrow}</a>` : "";
  const wordmark = `<h1 class="wordmark">Scorro</h1>`;
  const actions = `<div class="actions"><a href="/quickstart/">Quickstart ${arrow}</a><a href="/playground/">Open playground</a></div>`;
  const entry = entries[id];
  const assets = entry ? [
    ...(entry.css ?? []).map(file => `<link rel="stylesheet" href="/${file}">`),
    `<script type="module" src="/${entry.file}"></script>`,
  ].join("") : "";
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · Scorro documentation</title>
<meta name="description" content="${escape(source.split("\n")[0].replaceAll("`",""))}">
<link rel="canonical" href="${origin + url}"><link rel="icon" href="/mark.svg">
<script>${theme}</script>
<link rel="stylesheet" href="/docs.css"><script defer src="/docs.js"></script>
${hasDiagram ? '<link rel="stylesheet" href="/diagrams.css">' : ""}
${assets}${group === "Resources" ? '<link rel="stylesheet" href="/site.css">' : ""}</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header><div>
<button id="menu" aria-label="Menu" aria-expanded="false" aria-controls="sidebar">${icon("M3 6h18M3 12h18M3 18h18")}</button>
<a class="brand" href="/">Scorro <small>v0.1.0</small></a>
<button id="search" aria-label="Search docs">${search}<span>Search docs</span><kbd>/</kbd></button>
<a class="desktop" href="/playground/">Playground</a>
<a href="${repo}/tree/main/packages/engine" aria-label="GitHub">${icon("M8 21v-3c-4 1-4-2-6-2m14 5v-4q0-1-1-2c4-.5 6-2.5 6-6a6 6 0 0 0-2-4V2l-4 2a12 12 0 0 0-6 0L5 2v3a6 6 0 0 0-2 4q0 5 6 6-1 1-1 3")}</a>
<label class="theme-picker">
${icon("M3 4h18v13H3zM12 17v4m-5 0h10")}
${icon("M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2")}
${icon("M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z")}
<select id="theme" aria-label="Color theme">
<option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
</select></label>
</div></header>
<div class="layout">
<nav id="sidebar" aria-label="Documentation">${sidebar}</nav>
<main id="content">
${id === "home" ? wordmark + body.replace("</p>", "</p>" + actions) : `<div class="group">${group}</div><h1>${escape(title)}</h1>${body}`}
<nav class="pager" aria-label="More documentation">${pager(pages[i-1],"Previous")}${pager(pages[i+1],"Next")}</nav>
<footer><a href="${repo}">Sidelit</a> · <a href="${repo}/blob/main/packages/engine/LICENSE">MIT license</a> · <a href="/third-party.md">Notices</a></footer>
</main>
<aside><h2>On this page</h2>${sections.join("")}<hr><a href="${repo}/issues">Report an issue ${external}</a></aside>
</div>
<dialog aria-label="Search documentation"><form method="dialog">${search}<input type="search" aria-label="Search documentation" placeholder="Search documentation…" autofocus><button>Close</button></form><div id="results"></div></dialog>
</body></html>`;
  await mkdir(out + url, { recursive: true });
  await writeFile(out + url + "index.html", html);
}
await writeFile(out + "/search.json", JSON.stringify(index));
await writeFile(out + "/404.html", `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found · Scorro</title><script>${theme}</script><link rel="stylesheet" href="/docs.css"><main style="margin:auto;padding:10vw"><h1>Page not found</h1><a href="/">Return to Scorro documentation →</a></main></html>`);
const urls = pages.map(p => p.url);
await writeFile(out + "/sitemap.xml", '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  urls.map(url => "<url><loc>" + origin + url + "</loc></url>").join("") + "</urlset>");
await writeFile(out + "/robots.txt", "Sitemap: " + origin + "/sitemap.xml\n");
