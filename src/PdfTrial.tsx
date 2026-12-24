import { prepareRenderer, rendererLimit, startWorker, pdfLimit } from "@sidelit/scorro-pdf/workers";
import type { PdfFile, PdfInput, PdfPosition, PdfWorkspace } from "./scorro/PdfReader";
import { Component, useEffect, useState, type ReactNode } from "react";

type Reader = typeof import("./scorro/PdfReader").default;
type State = { failed: boolean; reader?: Reader };

// Only prepare code. A picker or drag can be abandoned without granting a file.
class PdfPreparation {
  private worker?: Worker;
  private renderer?: PdfInput["renderer"];
  private timer?: number;

  prepare() {
    if (this.worker) return;
    try {
      const worker = startWorker();
      this.worker = worker;
      const discard = () => { if (this.worker === worker) this.cancel(); };
      worker.onerror = discard;
      this.timer = window.setTimeout(discard, 30_000);
      this.renderer = prepareRenderer();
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
    const renderer = this.renderer;
    this.renderer = undefined;
    return { worker, renderer };
  }

  cancel = () => {
    const { worker, renderer } = this.take();
    worker?.terminate();
    renderer?.dispose();
  };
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

function read(file: PdfFile) {
  if (file.size !== undefined && file.size > pdfLimit) return {};
  if (!("remoteRead" in file)) return { bytes: file.arrayBuffer() };
  const controller = new AbortController();
  return { source: file.remoteRead(controller.signal), cancelRead: () => controller.abort() };
}

export default class PdfTrial extends Component<{ workspace?: PdfWorkspace; position?: PdfPosition; preparation: PdfPreparation; file: PdfFile; onClose: () => void }, State> {
  state: State = { failed: false };
  private pending?: PdfInput & { file: PdfFile };

  componentDidMount() {
    // Overlap parser startup, disk I/O and lazy viewer loading. Mount on import
    // since a Suspense fallback delayed the first page by another 300 ms.
    const { file } = this.props;
    try {
      const { worker, renderer } = this.props.preparation.take();
      const port = worker ?? startWorker();
      // Start drawing-worker initialization alongside the viewer import.
      const prepare = this.props.workspace && (file.size ?? 0) <= rendererLimit;
      this.pending = { file, port, renderer: renderer ?? (prepare ? prepareRenderer() : undefined) };
      port.onerror = this.fail;
      Object.assign(this.pending, read(file));
      // The read may reject before the renderer claims it and handles the error.
      void (this.pending.source ?? this.pending.bytes)?.catch(() => {});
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
    this.pending?.cancelRead?.();
    this.pending?.port.terminate();
    this.pending?.renderer?.dispose();
    this.pending = undefined;
  }
  componentWillUnmount() { this.dispose(); }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.dispose(); }
  // Each document owns the worker and transferred buffer exactly once.
  private claim = (file: PdfFile) => {
    const pending = this.pending;
    this.pending = undefined;
    const port = pending?.port ?? startWorker();
    port.onerror = null;
    if (pending?.file === file) return pending;
    pending?.cancelRead?.();
    return { port, renderer: pending?.renderer, ...read(file) };
  };
  render(): ReactNode {
    const { file, onClose } = this.props;
    const PdfReader = this.state.reader;
    if (!this.state.failed && PdfReader) return <PdfReader workspace={this.props.workspace} position={this.props.position} file={file} onClose={onClose} claim={this.claim} />;
    return <button className="pdf-cancel" onClick={onClose} style={{
      position: "fixed", zIndex: 100, top: 12, left: "50%", transform: "translateX(-50%)",
    }}>{this.state.failed ? "Couldn’t open PDF · Dismiss" : "Cancel opening PDF"}</button>;
  }
}
