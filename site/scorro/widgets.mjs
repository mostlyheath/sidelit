// Explicit embeds for the documentation generator. Markdown itself stays HTML-free.
import { diagrams } from "./diagrams.mjs";
export const widgets = {
  ...diagrams,
  passage: `<div class="demo">
      <div class="bar"><span>field-notes.md</span><span id="revision">Revision 1</span></div>
      <div id="paper"></div>
      <p id="outcome" role="status">Opening the field notes…</p>
      <div class="buttons"><button id="move" disabled>Insert a paragraph</button><button id="remove" disabled>Delete the quote</button><button id="reset" disabled>Reset</button></div>
    </div>`,
  rows: `<div class="demo">
      <div class="bar"><span>stations.md</span><span id="station-revision">Revision 1</span></div>
      <div id="stations"></div>
      <p id="station-result" role="status">Opening the station log…</p>
      <div class="buttons"><button id="select-station" disabled>Select Harbour</button><button id="toggle-station" disabled>Insert row</button></div>
    </div>`,
  stream: `<div class="demo">
      <div class="bar"><span>log.md</span><span id="stream-revision">Revision 1</span></div>
      <div id="stream"></div>
      <p id="stream-result" role="status">Opening the log…</p>
      <div class="buttons"><button id="append" disabled>Append chunk</button><button id="restart" disabled>Start over</button></div>
    </div>`,
  examples: `<div class="buttons" id="examples" role="group" aria-label="Choose example">
      <button data-example="vanilla" aria-pressed="true">Vanilla JS</button>
      <button data-example="react" aria-pressed="false">React</button>
      <button data-example="node" aria-pressed="false">Server</button>
      <button data-example="pdf" aria-pressed="false">PDF</button>
    </div>
    <div class="terminal">
      <div class="bar"><code id="install-line"></code><button id="copy">Copy</button></div>
      <pre tabindex="0"><code id="snippet"></code></pre>
    </div>
    <p id="hint"></p>
    <a id="api" href="/api/">Markdown API</a>`,
  timings: `<div class="benchmark-options">
    <div class="buttons" id="builds" role="group" aria-label="Scorro build">
      <span>Scorro build</span>
      <button data-build="main" aria-pressed="true">Main · 7c40476</button>
      <button data-build="release" aria-pressed="false">Release · 0.1.0</button>
    </div>
    <div class="buttons" id="sizes" role="group" aria-label="Report size">
      <span>Report size</span>
      <button data-size="80" aria-pressed="false">172 KB</button>
      <button data-size="420" aria-pressed="false">901 KB</button>
      <button data-size="1280" aria-pressed="true">2.75 MB</button>
    </div>
    </div>
    <div id="metrics" aria-live="polite" aria-atomic="true"></div>`,
  playground: `<div class="reader-frame">
    <iframe title="Scorro reading playground" id="playground"></iframe>
    <button id="expand" hidden>Full screen</button>
  </div>`,
};
