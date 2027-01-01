// Small pictures of pages, drawn one at a time and only when the page being
// read has nothing left to draw.
import { signal } from '@preact/signals';
import { pdfjsLib, type PDFDocumentProxy } from './pdfjs';

/** Pictures kept; the ones longest out of view go first. */
export const KEPT = 60;
/** Width in CSS pixels at which pages are drawn; wider panels stretch them. */
const WIDTH = 150;

export class Thumbnails {
  /** Goes up whenever a picture is ready. */
  readonly drawn = signal(0);
  private pictures = new Map<number, HTMLCanvasElement>();
  private wanted: number[] = [];
  private working = false;
  private over = false;
  private task?: pdfjsLib.RenderTask;

  constructor(
    private pdf: PDFDocumentProxy,
    /** Resolves once the main view is at rest. */
    private idle: () => Promise<void>,
    /** Whether the main view is using this page, which must then be left loaded. */
    private inUse: (page: number) => boolean,
  ) {}

  get(page: number) {
    return this.pictures.get(page);
  }

  /** Draws these pages next, in this order, and forgets earlier wishes. */
  want(pages: number[]) {
    this.wanted = pages.filter((p) => !this.pictures.has(p));
    for (const page of pages) {
      const picture = this.pictures.get(page);
      if (!picture) continue;
      // Moves to the end: last to be dropped.
      this.pictures.delete(page);
      this.pictures.set(page, picture);
    }
    if (!this.working) void this.work();
  }

  private async work() {
    this.working = true;
    while (!this.over && this.wanted.length) {
      await this.idle();
      const page = this.wanted.shift();
      if (this.over || !page) break;
      try {
        await this.draw(page);
      } catch {
        // A damaged page keeps its number in place of a picture.
      }
    }
    this.working = false;
  }

  private async draw(number: number) {
    const page = await this.pdf.getPage(number);
    if (this.over) return;
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (WIDTH * Math.min(devicePixelRatio, 2)) / size.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    // A strip thousands of times taller than wide must not fill the memory.
    canvas.height = Math.max(1, Math.min(4096, Math.round(viewport.height)));
    this.task = page.render({ canvas, viewport, annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE });
    // A heavy page gives way whenever the main view has work again.
    this.task.onContinue = (go: () => void) => void this.idle().then(() => !this.over && go());
    await this.task.promise;
    this.task = undefined;
    if (!this.inUse(number)) page.cleanup();
    if (this.over) return;
    this.pictures.set(number, canvas);
    for (const [old, picture] of this.pictures) {
      if (this.pictures.size <= KEPT) break;
      this.pictures.delete(old);
      picture.width = picture.height = 0;
    }
    this.drawn.value++;
  }

  destroy() {
    this.over = true;
    this.task?.cancel();
    for (const picture of this.pictures.values()) picture.width = picture.height = 0;
    this.pictures.clear();
  }
}
