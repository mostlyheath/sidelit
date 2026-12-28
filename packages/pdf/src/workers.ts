// Resolve the worker asset only when a PDF is requested, even in development.
export function rendererUrl() {
  return new URL("pdfjs-dist/legacy/build/pdf.renderer.min.mjs", import.meta.url).href;
}

// Copying large images to a second worker costs more memory and time on scans.
export const rendererLimit = 8 * 1024 * 1024;

export function prepareRenderer() {
  if (typeof OffscreenCanvas === "undefined" || !document.fonts) return;
  try {
    let port: Worker | undefined = new Worker(rendererUrl(), { type: "module" });
    // Failed preparation leaves PDF.js free to use its normal fallback.
    function dispose() {
      port?.terminate();
      port = undefined;
    }
    port.onerror = dispose;
    return {
      dispose,
      connect() {
        if (port) port.onerror = null;
        return port;
      },
    };
  } catch { return undefined; }
}

export const pdfLimit = 64 * 1024 * 1024;

// Resolve the asset URL at build time. Keep PDF.js out of Markdown startup.
export function startWorker() {
  // The pnpm backport targets the readable worker. Let Vite minify it.
  return new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url), { type: "module" });
}
