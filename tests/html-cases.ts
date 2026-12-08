// Raw HTML that must never run, load, or navigate when Sidelit draws a Markdown page: tests/html-allow.test.ts checks the
// allow-list against each, and browser/html.spec.ts reads them all as one document in Chromium. Each would set
// `window.__pwned`, open a dialog, or reach `attacker.invalid` if it ran.
const RUN = 'window.__pwned=1';
const AWAY = 'https://attacker.invalid';

export const UNSAFE_HTML: [string, string][] = [
  ['script', `<script>${RUN}</script>`],
  ['script inside an allowed tag', `<p>Hello<script>${RUN}</script></p>`],
  ['script written with entities', `<p>&lt;script&gt;${RUN}&lt;/script&gt;</p>`],
  ['event handlers', `<p onclick="${RUN}" onmouseover="${RUN}" onfocus="${RUN}" tabindex="0">hover</p>`],
  ['img onerror', `<p><img src="x" onerror="${RUN}"></p>`],
  ['img to a remote host', `<p><img src="${AWAY}/pixel.png" alt="remote"></p>`],
  ['img to a protocol-relative host', `<p><img src="//attacker.invalid/pixel.png" alt="relative host"></p>`],
  ['img srcset', `<p><img src="a.png" srcset="${AWAY}/2x.png 2x" alt="srcset"></p>`],
  ['img data: URL', `<p><img src="data:image/svg+xml,&lt;svg onload=alert(1)&gt;" alt="data"></p>`],
  ['javascript: link', `<p><a href="javascript:${RUN}">javascript</a></p>`],
  ['javascript: link with spaces and case', `<p><a href=" JaVa&#x09;ScRiPt:${RUN}">spaced</a></p>`],
  ['data: link', `<p><a href="data:text/html,&lt;script&gt;${RUN}&lt;/script&gt;">data</a></p>`],
  ['remote link', `<p><a href="${AWAY}/page">remote link</a></p>`],
  ['iframe', `<iframe src="${AWAY}/frame"></iframe>`],
  ['iframe srcdoc', `<iframe srcdoc="&lt;script&gt;parent.${RUN}&lt;/script&gt;"></iframe>`],
  ['object', `<object data="${AWAY}/x.swf"></object>`],
  ['embed', `<embed src="${AWAY}/x">`],
  ['form and inputs', `<form action="${AWAY}/"><input name="q" autofocus onfocus="${RUN}"><button>Go</button></form>`],
  ['style element', `<style>body{background:url(${AWAY}/s.png)}</style>`],
  ['style attribute', `<p style="background:url(${AWAY}/a.png)">styled</p>`],
  ['class and id', `<p class="ProseMirror" id="app">classed</p>`],
  ['svg with script', `<svg><script>${RUN}</script></svg>`],
  ['svg onload', `<svg onload="${RUN}"></svg>`],
  ['math with a link', `<math><mi xlink:href="javascript:${RUN}">x</mi></math>`],
  ['base', `<base href="${AWAY}/">`],
  ['meta refresh', `<meta http-equiv="refresh" content="0;url=${AWAY}/">`],
  ['link stylesheet', `<link rel="stylesheet" href="${AWAY}/s.css">`],
  ['clobbering by id', `<p id="__mock">clobber</p>`],
  ['clobbering by name', `<p><img name="getElementById" src="a.png"><img name="body" src="a.png"></p>`],
  ['clobbering a form', `<form name="attributes"><input id="nodeName"></form>`],
  ['unclosed', `<p><b>unclosed`],
  ['tag inside a tag', `<p <script>${RUN}</script>>`],
  ['misnested table', `<table><tr><td>a</td></table>`],
  ['deeply nested', '<div>'.repeat(3000) + 'deep' + '</div>'.repeat(3000)],
  ['noscript mutation', `<noscript><p title="</noscript><img src=x onerror=${RUN}>"></noscript>`],
  ['template', `<template><img src=x onerror="${RUN}"></template>`],
  ['svg and style namespace confusion', `<svg></p><style><a id="</style><img src=1 onerror=${RUN}>">`],
  ['mathml table mglyph', `<math><mtext><table><mglyph><style><img src=x onerror=${RUN}>`],
  ['form math mglyph', `<form><math><mtext></form><form><mglyph><style></math><img src onerror=${RUN}>`],
  ['title holding markup', `<p><abbr title="&lt;img src=x onerror=${RUN}&gt;">abbr</abbr></p>`],
  ['details with a handler', `<details open ontoggle="${RUN}"><summary>toggle</summary>body</details>`],
  ['summary holding an image with a handler', `<details><summary><img src="x" onerror="${RUN}">s</summary>b</details>`],
  ['comment hiding a script', `<p>a<!-- --><script>${RUN}</script><!-- --></p>`],
  ['processing instruction', `<p><?xml-stylesheet href="${AWAY}/s.xsl"?>x</p>`],
  ['CDATA', `<p><![CDATA[<script>${RUN}</script>]]></p>`],
  ['uppercase script', `<P><SCRIPT>${RUN}</SCRIPT></P>`],
  ['null byte in a tag', `<p>a</p\u0000><script>${RUN}</script>`],
];

/** Raw HTML that Crepe splits into one node per tag inside a paragraph, to assemble something from pieces. */
export const UNSAFE_INLINE = [
  `Inline <kbd onclick="${RUN}">key</kbd> and <b>bold<img src=x onerror="${RUN}"></b> and <b><script>${RUN}</script></b>.`,
  `A <a href="javascript:${RUN}">link</a> and <span style="color:red">span</span> and <img src="${AWAY}/i.png">.`,
  `Split <b onmouseover="${RUN}" and <i>i</i> >b</b> and <sub><iframe src="${AWAY}/"></iframe></sub>.`,
];

/** One Markdown document holding every case above, each as its own block. */
export const UNSAFE_DOCUMENT = '# Unsafe\n\n' + [...UNSAFE_HTML.map(([, source]) => source), ...UNSAFE_INLINE].join('\n\n') + '\n\nThe end.\n';
