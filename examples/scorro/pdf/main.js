import * as Scorro from "@sidelit/scorro-pdf";
import "@sidelit/scorro-pdf/page.css";

// The published 0.1.0 archive can open files without the optional warm-up.
const { openPdf, preparePdf, renderPage } = Scorro;
const input = document.querySelector("input");
const host = document.querySelector("main");
let session, page, pending;
input.onclick = () => {
  pending?.dispose();
  pending = preparePdf?.();
};
input.oncancel = () => {
  pending?.dispose();
  pending = undefined;
};
input.onchange = async () => {
  const prepared = pending;
  pending = undefined;
  const file = input.files[0];
  if (!file) return prepared?.dispose();
  page?.dispose();
  session?.dispose();
  page = session = undefined;
  host.textContent = "Opening…";
  try {
    const current = session = prepared ? prepared.open(file) : openPdf(file);
    const pdf = await current.document;
    const frame = await renderPage(pdf, 1, Math.min(host.clientWidth, 760));
    if (current !== session) return frame.dispose();
    page = frame;
    host.replaceChildren(page.element);
  } catch {
    if (file !== input.files[0]) return;
    session?.dispose();
    host.textContent = "Couldn’t open this PDF.";
  }
};
