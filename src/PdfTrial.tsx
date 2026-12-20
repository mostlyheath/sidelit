import { Component, useEffect, useState, type ReactNode } from "react";

type Reader = typeof import("./scorro/PdfReader").default;
type State = { failed: boolean; reader?: Reader };

// Resolve the asset URL at build time. Keep PDF.js out of Markdown startup.
function startWorker() {
  const url = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url);
  return new Worker(url, { type: "module" });
}

// Only prepare code. A picker or drag can be abandoned without granting a file.
class PdfPreparation {
  private worker?: Worker;
  private timer?: number;

  prepare() {
    if (this.worker) return;
    try {
      const worker = startWorker();
      this.worker = worker;
      const discard = () => { if (this.worker === worker) this.cancel(); };
      worker.onerror = discard;
      this.timer = window.setTimeout(discard, 30_000);
      void import("./scorro/PdfReader").catch(discard);
    } catch {
      // A failed speculative start can retry normally at selection.
      this.cancel();
    }
  }

  take() {
    window.clearTimeout(this.timer);
    const worker = this.worker;
    this.worker = undefined;
    if (worker) worker.onerror = null;
    return worker;
  }

  cancel = () => { this.take()?.terminate(); };
}

export function usePdfPreparation() {
  const [preparation] = useState(() => new PdfPreparation());
  useEffect(() => {
    window.addEventListener("pagehide", preparation.cancel);
    return () => {
      window.removeEventListener("pagehide", preparation.cancel);
      preparation.cancel();
    };
  }, [preparation]);
  return preparation;
}

function read(file: File) {
  return file.size <= 64 * 1024 * 1024 ? file.arrayBuffer() : undefined;
}

export default class PdfTrial extends Component<{ preparation: PdfPreparation; file: File; onClose: () => void }, State> {
  state: State = { failed: false };
  private pending?: { file: File; port: Worker; bytes?: Promise<ArrayBuffer> };

  componentDidMount() {
    // Overlap parser startup, disk I/O and lazy viewer loading. Mount on import
    // since a Suspense fallback delayed the first page by another 300 ms.
    const { file } = this.props;
    try {
      const port = this.props.preparation.take() ?? startWorker();
      this.pending = { file, port };
      port.onerror = this.fail;
      this.pending.bytes = read(file);
      // The read may reject before the renderer claims it and handles the error.
      void this.pending.bytes?.catch(() => {});
      void import("./scorro/PdfReader").then(module => {
        if (this.pending?.port === port) this.setState({ reader: module.default });
      }, () => { if (this.pending?.port === port) this.fail(); });
    } catch { this.fail(); }
  }
  private fail = () => {
    this.dispose();
    this.setState({ failed: true });
  };
  private dispose() {
    this.pending?.port.terminate();
    this.pending = undefined;
  }
  componentWillUnmount() { this.dispose(); }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.dispose(); }
  // Each document owns the worker and transferred buffer exactly once.
  private claim = (file: File) => {
    const pending = this.pending;
    this.pending = undefined;
    const port = pending?.port ?? startWorker();
    port.onerror = null;
    return { port, bytes: pending?.file === file ? pending.bytes : read(file) };
  };
  render(): ReactNode {
    const { file, onClose } = this.props;
    const PdfReader = this.state.reader;
    if (!this.state.failed && PdfReader) return <PdfReader file={file} onClose={onClose} claim={this.claim} />;
    return <button className="pdf-cancel" onClick={onClose} style={{
      position: "fixed", zIndex: 100, top: 12, left: "50%", transform: "translateX(-50%)",
    }}>{this.state.failed ? "Couldn’t open PDF · Dismiss" : "Cancel opening PDF"}</button>;
  }
}
