import { Component, type ReactNode } from "react";

type Reader = typeof import("./scorro/PdfReader").default;
type State = { failed: boolean; reader?: Reader };

// Load the renderer and start its worker together, only after choosing a PDF.
// Mount immediately on import. A Suspense fallback held up the first read by 300 ms.
export default class PdfTrial extends Component<{ file: File; onClose: () => void }, State> {
  state: State = { failed: false };
  private worker?: Worker;
  private createWorker!: () => Worker;
  private generation = 0;
  componentDidMount() {
    const generation = ++this.generation;
    const fail = () => {
      if (generation !== this.generation) return;
      this.dispose();
      this.setState({ failed: true });
    };
    const worker = import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url").then(({ default: url }) => {
      if (generation !== this.generation) return;
      this.createWorker = () => new Worker(url, { type: "module" });
      this.worker = this.createWorker();
      this.worker.onerror = fail;
    });
    void Promise.all([import("./scorro/PdfReader"), worker]).then(([module]) => {
      if (generation === this.generation) this.setState({ reader: module.default });
    }, fail);
  }
  private dispose() {
    this.generation++;
    this.worker?.terminate();
    this.worker = undefined;
  }
  componentWillUnmount() { this.dispose(); }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.dispose(); }
  // Once claimed, let PDF.js finish its document teardown before terminating.
  private claim = () => {
    const worker = this.worker ?? this.createWorker();
    this.worker = undefined;
    worker.onerror = null;
    return worker;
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
