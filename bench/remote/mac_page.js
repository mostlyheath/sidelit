// Injected by the benchmark driver only. Capture time before sampling pixels.
async function measureRemotePage() {
  const start = performance.now();
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  while (performance.now() - start < 30000) {
    await frame();
    const page = document.querySelector('.pdf-reader .pdf-page[data-page="1"]');
    const canvas = page?.querySelector("canvas");
    if (!canvas || !page.querySelector(".pdf-text")?.textContent.includes("Station log 1")) continue;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || rect.top < 0 || rect.top + rect.height * .15 > innerHeight) continue;
    await frame();
    await frame();
    const visible = Date.now();
    if (!canvas.isConnected) continue;
    // Both generated reports have a green chart bar at y=690..715 (PDF points).
    const sample = document.createElement("canvas").getContext("2d");
    sample.drawImage(canvas, canvas.width / 2, canvas.height * 72 / 780, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = sample.getImageData(0, 0, 1, 1).data;
    if (!(g > r && g > b && a === 255)) throw Error("Missing chart");
    // Close in this frame. WebDriver polling would give prefetch a head start.
    document.querySelector('.pdf-reader [aria-label="Close PDF"], .tabs .tab-close').click();
    return visible;
  }
  throw Error("No readable page");
}
