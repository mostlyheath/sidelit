import { openPdf, renderPage } from "@sidelit/scorro-pdf";
import "@sidelit/scorro-pdf/page.css";

const input = document.querySelector("input");
const host = document.querySelector("main");
let session, page;
input.onchange = async () => {
  const file = input.files[0];
  if (!file) return;
  page?.dispose();
  session?.dispose();
  host.textContent = "Opening…";
  try {
    const current = session = openPdf(file);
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
