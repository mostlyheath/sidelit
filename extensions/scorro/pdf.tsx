import { createRoot } from "react-dom/client";
import PdfReader from "../../src/scorro/PdfReader";
import { rangeChunk, type PdfRangeSource } from "@sidelit/scorro-pdf";
import { pdfLimit, prepareRenderer, rendererLimit, startWorker } from "@sidelit/scorro-pdf/workers";

const host = document.getElementById("reader")!;
const element = document.getElementById("snapshot")!;
const root = createRoot(host);

function embedded(size: number) {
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
  return data;
}

function source(size: number, key: string, revision: string, blocks: number[], finishAfter: Promise<void>): PdfRangeSource {
  if (size <= rangeChunk || typeof key !== "string" || typeof revision !== "string" ||
      !/^[a-f0-9]{48}$/.test(key) || !/^[a-f0-9]{48}$/.test(revision)) throw Error();
  if (!Array.isArray(blocks) || blocks.length > 16) throw Error();
  let length = rangeChunk;
  for (const [i, start] of blocks.entries()) {
    if (!Number.isSafeInteger(start) || start <= (blocks[i - 1] ?? 0) || start >= size ||
        start % rangeChunk) throw Error();
    length += Math.min(rangeChunk, size - start);
  }
  const inline = embedded(length);
  const seeded = new Map<number, Uint8Array>();
  blocks.forEach((start, i) => seeded.set(start, inline.subarray((i + 1) * rangeChunk, (i + 2) * rangeChunk)));
  const tag = '"' + revision + '"';
  const claimed = new Set(blocks);
  const ahead = new Map<number, { start: number; data: Promise<Uint8Array> }>();
  let visible = false;
  void finishAfter.then(() => { visible = true; });

  async function fetchPart(start: number, stop: number, signal: AbortSignal) {
    // The forwarded origin authenticates the browser with its own cookie.
    const response = await fetch("/" + key, {
      headers: { Range: `bytes=${start}-${stop - 1}`, "If-Match": tag },
      cache: "no-store", credentials: "same-origin", mode: "same-origin", redirect: "error", signal,
    });
    if (response.status !== 206 || response.headers.get("ETag") !== tag ||
        response.headers.get("Content-Range") !== `bytes ${start}-${stop - 1}/${size}`) throw Error();
    const part = new Uint8Array(await response.arrayBuffer());
    if (part.byteLength !== stop - start) throw Error();
    return part;
  }

  return {
    size, initial: inline.slice(0, rangeChunk), finishAfter, autoFetch: true,
    onComplete() { document.title = "Scorro · Ready"; },
    async read(begin, end, signal) {
      // PDF.js may group many consecutive missing chunks into one request.
      const bytes = new Uint8Array(end - begin);
      for (let start = begin; start < end;) {
        const chunk = seeded.get(start);
        if (chunk) {
          bytes.set(chunk, start - begin);
          seeded.delete(start);
          start += chunk.length;
          continue;
        }
        const reserved = ahead.get(start);
        if (reserved) {
          const offset = start - reserved.start;
          const data = await reserved.data;
          bytes.set(data.subarray(offset, offset + rangeChunk), start - begin);
          ahead.delete(start);
          start += rangeChunk;
          continue;
        }
        if (claimed.has(start)) throw Error();
        // PDF.js fills one chunk at a time. Coalesce adjacent unclaimed blocks
        // after paint, or within a known gap before the next page dictionary.
        // Two overlapping page reads may each retain one 1 MiB response.
        const next = blocks.find(offset => offset > start);
        const gap = next !== undefined && next - start <= 1048576;
        const batch = (visible || gap) && new Set(Array.from(ahead.values(), entry => entry.data)).size < 2;
        const limit = Math.min(batch ? size : end, start + 1048576);
        let stop = start;
        while (stop < limit && !claimed.has(stop)) {
          claimed.add(stop);
          stop = Math.min(size, stop + rangeChunk);
        }
        const data = fetchPart(start, stop, signal);
        for (let i = end; i < stop; i += rangeChunk) ahead.set(i, { start, data });
        bytes.set((await data).subarray(0, end - start), start - begin);
        start = stop;
      }
      return bytes;
    },
  };
}

function open() {
  const { version, title, size, key, revision, blocks } = JSON.parse(element.textContent!);
  element.remove();
  if ((version !== 1 && version !== 2 && version !== 3) || typeof title !== "string" ||
      !Number.isSafeInteger(size) || size < 5 || size > pdfLimit) throw Error();
  let finish!: () => void;
  const visible = new Promise<void>(resolve => { finish = resolve; });
  const ranges = version === 1 ? undefined : source(size, key, revision, version === 3 ? blocks : [], visible);
  const data = ranges ? undefined : embedded(size);
  const file = { name: title, size, arrayBuffer: async () => {
    if (!data) throw Error();
    return data.buffer;
  } };
  let shown = false;
  const observer = new MutationObserver(() => {
    if (host.querySelector('[role="alert"]')) {
      document.title = "Scorro · Failed";
      observer.disconnect();
    } else if (!shown && host.querySelector(".pdf-page canvas")) {
      shown = true;
      document.title = ranges ? "Scorro · Reading" : "Scorro · Ready";
      if (ranges) {
        // Hidden panes can suspend animation frames while the launcher waits.
        const timer = setTimeout(finish, 250);
        requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); finish(); }));
      } else observer.disconnect();
    }
  });
  observer.observe(host, { childList: true, subtree: true, attributeFilter: ["role"] });
  root.render(<PdfReader file={file} claim={source => ranges ? { port: startWorker(), ranges } : {
    port: startWorker(), bytes: source.arrayBuffer(),
    renderer: size <= rendererLimit ? prepareRenderer() : undefined,
  }}
    onClose={() => {
      observer.disconnect();
      document.title = "Scorro · Closed";
      root.render(<p>PDF closed. Reopen the file to read it again.</p>);
    }} />);
}

try { open(); }
catch {
  document.title = "Scorro · Failed";
  root.render(<p role="alert">Scorro couldn’t open this PDF.</p>);
}
