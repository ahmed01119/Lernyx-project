import type * as PdfModule from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** The older-browser build: students read on phones of every age. */
type PdfJs = typeof PdfModule;

/** Files pdf.js loads by itself (angular.json copies them from the package). */
const FILES = '/pdfjs/';

let engine: Promise<{ pdfjs: PdfJs; worker: InstanceType<PdfJs['PDFWorker']> }> | undefined;

/** Loaded the first time someone opens a book, then shared. */
function pdf() {
  engine ??= import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = `${FILES}pdf.worker.min.mjs?v=${pdfjs.version}`;
    return { pdfjs, worker: new pdfjs.PDFWorker() };
  });
  // A failed load (no connection) is tried again next time.
  engine.catch(() => (engine = undefined));
  return engine;
}

async function openDocument(source: { data: Uint8Array } | { url: string }) {
  const { pdfjs, worker } = await pdf();
  return pdfjs.getDocument({
    ...source,
    worker,
    cMapUrl: `${FILES}cmaps/`,
    standardFontDataUrl: `${FILES}standard_fonts/`,
    wasmUrl: `${FILES}wasm/`,
  });
}

/** A phone's canvas may not grow past this; a larger page is drawn less sharp instead. */
const MAX_PIXELS = 12_000_000;

export interface Drawing {
  done: Promise<void>;
  cancel: () => void;
}

/** A page ready to be drawn; `close` frees it. */
export interface OpenPage {
  draw(canvas: HTMLCanvasElement, cssWidth: number): Drawing;
  close(): void;
}

function openPage(page: PDFPageProxy, close: () => void): OpenPage {
  return {
    draw(canvas, cssWidth) {
      const natural = page.getViewport({ scale: 1 });
      const sharp = Math.min(window.devicePixelRatio || 1, 2);
      let scale = (cssWidth / natural.width) * sharp;
      const pixels = natural.width * natural.height * scale * scale;
      if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const task: RenderTask = page.render({ canvas, viewport });
      return { done: task.promise, cancel: () => task.cancel() };
    },
    close,
  };
}

/** Where the reader gets its pages: one at a time, by number from 1. */
export interface PageSource {
  open(number: number): Promise<OpenPage>;
  close(): void;
}

/** Pages whose bytes are kept: scrolling back a little does not ask for them again. */
const KEPT = 30;

/** A held book: each page is a PDF of its own, asked for when it is needed. */
export function separatePages(fetchPage: (number: number) => Promise<ArrayBuffer>): PageSource {
  const kept = new Map<number, ArrayBuffer>();
  return {
    async open(number) {
      const bytes = kept.get(number) ?? (await fetchPage(number));
      kept.delete(number);
      kept.set(number, bytes);
      if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
      // pdf.js takes over the bytes it is given, so it gets a copy.
      const task = await openDocument({ data: new Uint8Array(bytes.slice(0)) });
      const doc = await task.promise;
      return openPage(await doc.getPage(1), () => void task.destroy());
    },
    close: () => kept.clear(),
  };
}

/** One small file with all its pages: a free sample. */
export async function wholeFile(
  url: string,
): Promise<{ source: PageSource; sizes: [number, number][] }> {
  const task = await openDocument({ url });
  const doc = await task.promise;
  const sizes: [number, number][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
    sizes.push([width, height]);
  }
  return {
    sizes,
    source: {
      open: async (number) => {
        const page = await doc.getPage(number);
        return openPage(page, () => void page.cleanup());
      },
      close: () => void task.destroy(),
    },
  };
}
