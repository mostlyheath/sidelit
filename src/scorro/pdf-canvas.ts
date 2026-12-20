import type { RenderTask } from "pdfjs-dist/legacy/build/pdf.mjs";

type Surface = { canvas: HTMLCanvasElement | null; context: CanvasRenderingContext2D | null };
const zooms = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
const bitmaps = new WeakMap<HTMLCanvasElement, PdfCanvasFactory>();

// Renderer initialization can fall back to main-thread drawing. Wait until
// PDF.js has selected the worker before accepting a single completed bitmap.
export function prepareZoom(canvas: HTMLCanvasElement, task: RenderTask) {
  if (typeof ImageBitmapRenderingContext === "undefined") return;
  task.onContinue = (resume: () => void) => {
    if (task.isWorkerRendering) zooms.set(canvas, canvas);
    resume();
  };
}

export function renderedCanvas(canvas: HTMLCanvasElement) {
  return zooms.get(canvas) ?? canvas;
}

export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  bitmaps.get(canvas)?.recycle(canvas);
}

// Match PDF.js's DOM factory for scratch canvases and ordinary 2D drawing.
// The worker's final drawImage can hand off its bitmap without a pixel copy.
export class PdfCanvasFactory {
  private readonly spare: WeakRef<HTMLCanvasElement>[] = [];
  private readonly options: CanvasRenderingContext2DSettings;

  constructor({ enableHWA }: { enableHWA: boolean }) {
    this.options = { willReadFrequently: !enableHWA };
  }

  create(width: number, height: number) {
    const canvas = document.createElement("canvas");
    this.reset({ canvas }, width, height);
    return { canvas, context: canvas.getContext("2d", this.options) };
  }

  reset({ canvas }: Pick<Surface, "canvas">, width: number, height: number) {
    if (!canvas || width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    canvas.width = width;
    canvas.height = height;
  }

  destroy(surface: Surface) {
    if (surface.canvas) surface.canvas.width = surface.canvas.height = 0;
    surface.canvas = surface.context = null;
  }

  // Even at zero width, a bitmap canvas can retain compositor resources.
  // Reuse up to two during a zoom sequence without keeping them alive.
  recycle(canvas: HTMLCanvasElement) {
    bitmaps.delete(canvas);
    try { canvas.getContext("bitmaprenderer")!.transferFromImageBitmap(null); }
    catch { return; }
    if (this.spare.length < 2 && typeof WeakRef !== "undefined") this.spare.push(new WeakRef(canvas));
  }

  private takeSpare() {
    while (this.spare.length) {
      const canvas = this.spare.pop()!.deref();
      if (canvas) return canvas;
    }
  }

  getNoAlphaContext(canvas: HTMLCanvasElement) {
    const opaque = () => canvas.getContext("2d", { ...this.options, alpha: false })!;
    if (!zooms.has(canvas)) return opaque();
    return {
      drawImage: (frame: ImageBitmap, x: number, y: number) => {
        if (x === 0 && y === 0 && frame.width === canvas.width && frame.height === canvas.height) {
          // Binding a bitmap renderer rules out 2D on that element. Leave
          // the original canvas untouched in case the WebView rejects transfer.
          let next = this.takeSpare();
          if (next) {
            next.width = canvas.width;
            next.height = canvas.height;
          } else next = canvas.cloneNode(false) as HTMLCanvasElement;
          try {
            const context = next.getContext("bitmaprenderer");
            if (context) {
              context.transferFromImageBitmap(frame);
              bitmaps.set(next, this);
              zooms.set(canvas, next);
              return;
            }
          } catch { /* Use the original 2D path below. */ }
        }
        zooms.delete(canvas);
        opaque().drawImage(frame, x, y);
      },
    };
  }
}
