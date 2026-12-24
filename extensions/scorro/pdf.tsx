import { createRoot } from "react-dom/client";
import PdfReader from "../../src/scorro/PdfReader";
import { pdfLimit, prepareRenderer, rendererLimit, startWorker } from "@sidelit/scorro-pdf/workers";

const host = document.getElementById("reader")!;
const element = document.getElementById("snapshot")!;
const root = createRoot(host);

async function bytes() {
  const { version, title, size } = JSON.parse(element.textContent!);
  element.remove();
  if (version !== 1 || typeof title !== "string" || !Number.isSafeInteger(size) || size < 5 || size > pdfLimit)
    throw Error();
  // Discard encoded chunks as soon as they have been decoded. Avoid a
  // document-sized binary string or a second trip over Tern's remote link.
  const data = new Uint8Array(size);
  let offset = 0;
  for (const part of document.querySelectorAll("script[data-pdf]")) {
    const encoded = part.textContent!;
    part.textContent = "";
    part.remove();
    if (encoded.length > 262144) throw Error();
    const chunk = atob(encoded);
    if (offset + chunk.length > size) throw Error();
    for (let j = 0; j < chunk.length; j++) data[offset++] = chunk.charCodeAt(j);
  }
  if (offset !== size || String.fromCharCode(...data.subarray(0, 5)) !== "%PDF-") throw Error();
  return { name: title, size, arrayBuffer: async () => data.buffer };
}

function failed() {
  document.title = "Scorro · Failed";
  root.render(<p role="alert">Scorro couldn’t open this PDF.</p>);
}

void bytes().then(file => {
  const observer = new MutationObserver(() => {
    if (host.querySelector(".pdf-page canvas")) document.title = "Scorro · Ready";
    else if (host.querySelector('[role="alert"]')) document.title = "Scorro · Failed";
    else return;
    observer.disconnect();
  });
  observer.observe(host, { childList: true, subtree: true });
  root.render(<PdfReader file={file} claim={source => ({
    port: startWorker(), bytes: source.arrayBuffer(),
    renderer: file.size <= rendererLimit ? prepareRenderer() : undefined,
  })}
    onClose={() => {
      observer.disconnect();
      root.render(<p>PDF closed. Reopen the file to read it again.</p>);
    }} />);
}).catch(failed);
