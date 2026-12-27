// Inline the illustrations at build time. All labels and paths are local constants.
const ink = "#173d37",
  deep = "#0c5147",
  jade = "#146b59",
  pale = "#b4dccc",
  mint = "#e3f2e8",
  gold = "#f3c865",
  paper = "#fffefa",
  grey = "#536b63";
const g = (tr, body) => `<g transform="${tr}">${body}</g>`;
const at = (x, y, s) => g("translate(" + x + " " + y + ")", s);
const rect = (x, y, w, h, f, r = 0, s = "none", sw = 1, more = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" stroke="${s}" stroke-width="${sw}" ${more}/>`;
const dot = (x, y, r, f, s = "none", sw = 1) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
const path = (d, c = ink, w = 1.5, f = "none", more = "") =>
  `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="${f}" ${more}/>`;
const text = (x, y, t, size = 18, wt = 500, c = ink, align = "start", more = "") =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${wt}" fill="${c}" text-anchor="${align}" ${more}>${t}</text>`;
const lines = (x, y, arr, color, h = 4, step = 10) =>
  arr.map((w, i) => rect(x, y + i * step, w, h, color, 1.6)).join("");
const svg = (w, h, body, title, cl = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${title ? `role="img" aria-label="${title}"` : 'aria-hidden="true"'} class="${cl}">${body}</svg>`;
const grid = (id, col, step = 16) =>
  `<pattern id="${id}" width="${step}" height="${step}" patternUnits="userSpaceOnUse">${dot(2, 2, 1, col)}</pattern>`;
const tree = (x, y, h, col) =>
  g(
    `translate(${x} ${y}) scale(${h / 50})`,
    path("M-1 0v-8h-10l6-12h-4l6-13h-3L0-50l6 17H3l6 13H5l6 12H1V0Z", "none", 0, col),
  );
function hills() {
  return (
    rect(0, 0, 192, 73, "var(--sky)", 3) +
    dot(146, 20, 12, gold) +
    path("M0 48 29 25 43 36 62 20 94 44 129 23 149 40 172 19 192 34V73H0Z", "none", 0, "var(--ridge)") +
    path("M0 52 39 42 83 7 112 35 123 32 168 58 192 60V73H0Z", "none", 0, "var(--peak)") +
    path("M54 30 83 7 102 26 88 21 84 27 77 21 69 29 68 25Z", "none", 0, paper) +
    path("M0 42 C32 49 54 48 78 60 Q137 49 192 40V73H0Z", "none", 0, "#226657") +
    path("M0 54Q35 52 56 64T120 65Q162 49 192 51V73H0Z", "none", 0, ink) +
    [
      [7, 69, 35],
      [15, 63, 43],
      [23, 70, 31],
      [32, 68, 37],
      [41, 70, 29],
      [49, 68, 22],
      [55, 68, 18],
      [144, 67, 22],
      [154, 64, 34],
      [165, 68, 31],
      [173, 65, 43],
      [184, 66, 50],
      [190, 68, 33],
    ]
      .map((a) => tree(...a, ink))
      .join("") +
    path("M101 54Q81 55 105 59T91 66Q75 68 91 73H114Q93 69 111 65T108 58Q86 55 101 54Z", "none", 0, "#d2ede0") +
    path("M17 16h18m-7-4h16m67 1h14", paper, 2)
  );
}
const pict = {
  page: "M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4",
  find: "M16 16l6 6M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z",
  branch: "M4 2v16h5M4 7h5M10 4h10v6H10zM10 15h10v6H10z",
  code: "m6 6-5 6 5 6m12-12 5 6-5 6M15 2 9 22",
  book: "M12 6Q7 3 1 5v14q6-2 11 1 5-3 11-1V5q-6-2-11 1v14",
  anchor:
    "M12 8V21M8.5 5A3.5 3.5 0 1 0 15.5 5 3.5 3.5 0 1 0 8.5 5M7 12h10M2 14Q3 21 12 21T22 14M2 14l4 2m16-2-4 2",
  app: "M2 4h20v16H2zM2 9h20M7 9v11M5 6.5h.2M8 6.5h.2",
  render: "M2 5h20v14H2zM6 9h8m-8 3h11m-11 3h6",
  parse: "M7 3H3v18h4M17 3h4v18h-4M7 8h6m-6 4h10m-10 4h4",
  layers: "M12 2 1 7l11 5 11-5zM1 12l11 5 11-5M1 17l11 5 11-5",
};
const icon = (x, y, key, col, scale = 1) =>
  g(`translate(${x} ${y}) scale(${scale}) translate(-12 -12)`, path(pict[key], col, 1.8));

const defs = `<defs>${grid("dot", "var(--dots)", 17)}<linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop stop-color="var(--page)"/><stop offset="1" stop-color="var(--light)"/></linearGradient><filter id="shade" x="-50%" y="-50%" width="200%" height="220%"><feGaussianBlur stdDeviation="8"/></filter></defs>`;
function stack() {
  const layer = (y, bg, border, contents) =>
    g(
      `matrix(1 -.395 .95 .475 34 ${y})`,
      rect(-10, 11, 224, 190, "#0b3f35", 7, "none", 1, 'filter="url(#shade)" opacity=".18"') +
        rect(-4, 4, 224, 190, border, 6, border, 1.3) +
        rect(0, 0, 224, 190, bg, 6, border, 1.5) +
        contents,
    );
  const source =
    [
      ["# Field notes", gold],
      ["## North ridge", paper],
      ["Follow the **river**", paper],
      ["to the upper lake.", pale],
      ["[View map](#map)", gold],
    ]
      .map(([t, c], i) => text(36, 72 + i * 23, t, 17, 500, c))
      .join("") +
    path("M25 45V171", "#5b998b", 1) +
    [1, 2, 3, 4, 5].map((t, i) => text(9, 72 + i * 23, t, 13, 450, pale)).join("");
  const model =
    path("M25 47V157h29M25 115h29M25 74h29", deep, 2) +
    [74, 115, 157]
      .map(
        (y, i) =>
          dot(25, y, 3.7, deep) +
          rect(49, y - 16, 150, 31, i === 1 ? paper : mint, 4, deep, 1.2) +
          text(61, y + 5, ["Heading", "Paragraph", "Link"][i], 16, 600, deep) +
          lines(156, y - 6, [27, 17], jade, 3, 8),
      )
      .join("");
  const find =
    rect(13, 16, 198, 158, "url(#dot)", 3) +
    lines(18, 85, [164, 180, 143, 180, 158, 105], "#7eab9d", 4, 15) +
    rect(51, 109, 62, 15, gold, 2) +
    lines(55, 115, [54], deep, 4) +
    path("M113 116h37l17 29", deep, 2) +
    dot(171, 149, 18, deep) +
    icon(171, 149, "anchor", paper, 0.93) +
    dot(83, 117, 25, "none", ink, 4) +
    path("M100 137l20 22", ink, 7);
  const top =
    text(16, 33, "Field notes", 26, 720, "var(--ink)", "start", 'style="font-family:National Park"') +
    at(16, 44, hills()) +
    lines(16, 130, [180, 192, 154, 93], "var(--muted)", 4, 12) +
    rect(52, 138, 60, 12, gold, 1) +
    lines(55, 142, [54], ink, 4) +
    path("M184 0h22v41l-11-8-11 8Z", "none", 0, jade);
  return (
    rect(0, 0, 448, 548, "url(#dot)") +
    path("M34 112v327M258 24v327M438.5 114v327M214 202v327", "#7ba594", 1.2, "none", 'stroke-dasharray="4 6"') +
    layer(441, "var(--base)", "var(--edge)", source) +
    layer(332, "var(--model)", "var(--edge)", model) +
    layer(223, "var(--sheet)", "var(--edge)", find) +
    layer(114, "url(#paper)", "var(--edge)", top)
  );
}
const captions = [
  ["book", "Reader", "Renders blocks as they arrive", "and lays out the page."],
  ["find", "Find &amp; anchors", "Search text and reconnect", "saved quotes after edits."],
  ["branch", "Document model", "Keeps headings and blocks", "linked to source positions."],
  ["code", "Markdown parser", "Turns source text into", "structured blocks."],
];
function exploded() {
  const lead = captions
    .map(([key, t, a, b], i) => {
      const y = i * 109;
      return at(
        0,
        y,
        path("M392 118H445L470 82H489", "var(--accent)", 1.6) +
          dot(392, 118, 5.2, gold, ink, 2) +
          dot(505, 82, 17, deep) +
          icon(505, 82, key, paper, 0.77) +
          text(535, 89, t, 24, 640, "var(--ink)") +
          text(535, 119, a, 18, 430, "var(--copy)") +
          text(535, 142, b, 18, 430, "var(--copy)"),
      );
    })
    .join("");

  const numbers = captions
    .map(
      (_, i) =>
        dot(417, 118 + 109 * i, 20, deep, paper, 2) + text(417, 125 + 109 * i, i + 1, 20, 650, paper, "middle"),
    )
    .join("");
  const labels = captions.map(([, name, a, b]) => `<li><strong>${name}</strong> ${a} ${b}</li>`).join("");
  const picture = defs + stack() + `<g class="wide">${lead}</g><g class="small">${numbers}</g>`;
  return `<figure class="diagram layers">
<div class="cutaway">${svg(830, 550, picture, "The Markdown parser builds a document model. Find and anchors use source positions, and the reader displays formatted blocks.")}</div>
<ol class="small">${labels}</ol>
</figure>`;
}
function routes() {
  const bg = "var(--panel)",
    sea = "var(--accent)",
    sun = "var(--pdf)",
    dim = "var(--copy)",
    wall = "var(--dots)";
  const foreground = "var(--ink)",
    thin = "var(--line)";
  const center = (x, y, t, sz = 19, col = foreground, wt = 570) => text(x, y, t, sz, wt, col, "middle");
  const station = (x, y, k, c) =>
    at(x, y, dot(0, 0, 27, bg, bg, 7) + dot(0, 0, 26, bg, c, 2.4) + icon(0, 0, k, c, 1.1));
  const arrow = (x, y, c) => at(x, y, path("M-6 -6 1 0-6 6", c, 3));
  const end = (x, y, markdown) =>
    at(
      x,
      y,
      rect(-42, -51, 86, 109, bg, 6) +
        rect(-39, -54, 82, 106, markdown ? paper : "#f6f4e8", 4, "#9daea3", 1.2) +
        (markdown
          ? lines(-30, -42, [49], ink, 6) +
            g("translate(-30 -28) scale(.33)", hills()) +
            lines(-30, 5, [58, 63, 61, 43, 52], grey, 2.4, 8) +
            rect(-25, 11, 26, 6, gold, 1) +
            lines(-24, 13, [23], ink, 2)
          : lines(-29, -42, [40], ink, 6) +
            rect(-29, -28, 60, 33, "#f8e8c7", 2) +
            [11, 22, 16, 28, 20]
              .map((h, i) => rect(-23 + i * 10, 2 - h, 7, h, i === 3 ? "#ce792e" : deep, 1))
              .join("") +
            lines(-29, 12, [27, 25, 27, 21, 25], grey, 2, 6) +
            lines(4, 12, [27, 20, 27, 22, 16], grey, 2, 6)),
    );
  const header = (x, y, str, c) => text(x, y, str, 15, 650, c, "start", 'letter-spacing="1.65"');
  const routesbg = "<defs>" + grid("dots", wall, 20) + "</defs>";
  const base =
    routesbg +
    rect(0, 0, 880, 508, "url(#dots)") +
    path("M72 253H104Q129 253 129 228V178Q129 153 154 153H789", sea, 4) +
    path("M72 253H104Q129 253 129 278V348Q129 373 154 373H789", sun, 4) +
    path("M447 153V91Q447 54 484 54H577", sea, 3, "none", 'stroke-dasharray="6 7"') +
    dot(66, 253, 33, bg, bg, 3) +
    dot(66, 253, 32, foreground) +
    icon(66, 253, "app", bg, 1.38) +
    center(66, 308, "Your app", 19) +
    center(66, 331, "File access", 15, dim, 400) +
    header(175, 60, "MARKDOWN", sea) +
    header(175, 309, "PDF", sun) +
    station(206, 153, "code", sea) +
    station(319, 153, "parse", sea) +
    station(447, 153, "branch", sea) +
    station(618, 153, "render", sea) +
    arrow(265, 153, sea) +
    arrow(385, 153, sea) +
    arrow(536, 153, sea) +
    arrow(702, 153, sea) +
    center(206, 207, "Source") +
    center(319, 207, "Parser") +
    center(447, 207, "Model") +
    center(618, 207, "Renderer") +
    center(206, 231, "Text &amp; ID", 16, dim, 410) +
    center(319, 231, "Blocks", 16, dim, 410) +
    center(447, 231, "Source ranges", 16, dim, 410) +
    center(618, 231, "Progressive DOM", 16, dim, 410) +
    arrow(540, 54, sea) +
    rect(555, 30, 223, 48, bg, 24, sea, 1.4) +
    icon(580, 54, "find", sea, 0.87) +
    center(679, 60, "Find &amp; anchors", 19, sea) +
    end(790, 153, true) +
    center(790, 232, "Reader") +
    path("M175 269H834", thin, 1, "none", 'opacity=".7"') +
    station(206, 373, "page", sun) +
    station(384, 373, "layers", sun) +
    station(577, 373, "render", sun) +
    arrow(302, 373, sun) +
    arrow(483, 373, sun) +
    arrow(694, 373, sun) +
    center(206, 427, "File") +
    center(384, 427, "PDF.js") +
    center(577, 427, "Page layers") +
    center(206, 451, "PDF bytes", 16, dim, 410) +
    center(384, 451, "Page data", 16, dim, 410) +
    center(577, 451, "Canvas &amp; text", 16, dim, 410) +
    end(790, 373, false) +
    center(790, 452, "Viewer");
  const narrow =
    routesbg.replace('id="dots', 'id="mobile-dots') +
    rect(0, 0, 390, 700, "url(#mobile-dots)") +
    station(49, 47, "app", foreground) +
    text(94, 44, "Your app", 21, 630, foreground) +
    text(94, 67, "Controls file access", 17, 430, dim) +
    path("M49 75V99Q49 119 69 119H314Q337 119 337 142V161", sun, 3) +
    path("M49 75V160", sea, 3) +
    center(89, 203, "Markdown", 20, sea) +
    center(296, 203, "PDF", 20, sun) +
    [sea, sun]
      .map((c, i) => {
        const x = i ? 296 : 89;
        return (
          path("M" + (i ? 337 : 49) + " 156q0 12 " + (i ? -12 : 12) + " 12h" + (i ? -29 : 29), c, 3) +
          dot(x, 168, 5, c) +
          [0, 1, 2, 3]
            .map((j) => {
              const key = [
                ["code", "parse", "branch", "render"],
                ["page", "layers", "render", "book"],
              ][i][j];
              const name = [
                ["Source", "Parser", "Model", "Renderer"],
                ["File", "PDF.js", "Page layers", "Viewer"],
              ][i][j];
              const y = 257 + j * 104;
              return (
                (j ? path("M" + x + " " + (y - 40) + "v20", c, 3) : "") +
                station(x, y, key, c) +
                center(x, y + 48, name, 18)
              );
            })
            .join("")
        );
      })
      .join("") +
    path("M192 185v448", thin, 1) +
    center(91, 649, "Find &amp; anchors", 16, sea) +
    center(296, 649, "Canvas &amp; text", 16, sun);

  const alt =
    "Your app supplies Markdown to the parser. The model supports Find, anchors and rendering. PDF files go through PDF.js to a viewer with canvas and text layers.";
  return `<figure class="diagram routes">${svg(880, 488, base, alt, "wide")}${svg(390, 680, narrow, alt, "small")}</figure>`;
}

// A fixed example, checked against the engine in the site smoke test.
function revisions() {
  const symbol = (key, color = "var(--accent)") => svg(24, 24, icon(12, 12, key, color), "", "symbol");
  const heading = (key, title) => `<div class="diagram-heading">${symbol(key)}${title}</div>`;
  const arrow = svg(40, 18, path("M1 9H37m-6-6 6 6-6 6", "var(--accent)", 1.7), "Model to reader", "arrow");
  return `<figure class="diagram revisions" data-edit="original" aria-label="How an edit affects a passage anchor">
    <div class="diagram-tools">
      <span>${symbol("page")}field-notes.md</span>
      <div role="group" aria-label="Compare revisions">
        <button aria-pressed="true" value="original">Original</button>
        <button aria-pressed="false" value="text">Add text</button>
        <button aria-pressed="false" value="heading">Add heading</button>
      </div>
    </div>
    <div class="flow">
      <div class="source unit">
        ${heading("code", "Markdown")}
        <div class="sample">
          <div><span>1</span><span># Field notes</span></div>
          <div><span>3</span><span>![Ridge](ridge.svg)</span></div>
          <div class="addition text"><span>5</span><span>Start at dawn.</span></div>
          <div class="addition heading"><span>5</span><span>## Route</span></div>
          <div><span data-line>5</span><span>Follow **<mark>the river</mark>**.</span></div>
          <div><span data-last>7</span><span>Cross at the bridge.</span></div>
        </div>
      </div>
      <div class="parse">Parser</div>
      <div class="model unit">
        ${heading("branch", "Document model")}
        <div class="trail">Field notes › <span class="heading">Route › </span><strong>Paragraph</strong></div>
        <div class="reference">Source line <b data-line>5</b> &nbsp;·&nbsp; Block index <b data-block>2</b></div>
      </div>
      <div class="across">${arrow}</div>
      <div class="reader unit">
        ${heading("book", "Reader")}
        <div class="preview">
          <div class="sample-title">Field notes</div>
          ${svg(192, 73, hills(), "A river beneath a mountain ridge", "art")}
          <div class="heading">Route</div>
          <p class="text">Start at dawn.</p>
          <p class="quote">Follow <mark>the river</mark>.${symbol("anchor")}</p>
          <p>Cross at the bridge.</p>
        </div>
      </div>
    </div>
    <figcaption role="status" aria-atomic="true">${symbol("anchor", "var(--pin)")}
      <div><b>Passage anchor</b> <span>“the river” is on line 5 in the original Markdown.</span></div>
    </figcaption>
  </figure>`;
}

export const diagrams = { layers: exploded(), routes: routes(), revisions: revisions() };
