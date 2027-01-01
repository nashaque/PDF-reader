// Wraps pdf.js's PDFViewer, which already virtualizes pages: only pages near
// the viewport are rendered, and only a bounded number of canvases are kept.
import { pdfjsLib, type PDFDocumentProxy } from './pdfjs';
import type { PageFlow, ViewMode } from '../db/db';
import type { Note, Rect } from '../pdf-write/types';
import { mergeLines, toPdfRect, type Box } from './anchors';
import { drawNotes, type PageViewLike } from './overlay';

const viewerModule = await import('pdfjs-dist/legacy/web/pdf_viewer.mjs');
const { EventBus, PDFFindController, PDFLinkService, PDFViewer } = viewerModule;

// Values of pdf.js's ScrollMode and SpreadMode enums.
const SCROLL_VERTICAL = 0;
const SCROLL_WRAPPED = 2;
const SCROLL_PAGE = 3;
const SPREAD_NONE = 0;
/** Pairs start on even pages, so page 1 (the cover) is shown alone. */
const SPREAD_EVEN = 2;

/** Pages drawn in advance, beyond the one pdf.js prepares itself. */
const PRERENDER = 3;
/** Canvas memory beyond which nothing more is drawn ahead, and at which far pages are freed. */
const PRERENDER_BUDGET = 160 << 20;
const CANVAS_BUDGET = 240 << 20;
/** Sharpness limit for one page (about 33 MB of bitmap). */
const MAX_PAGE_PIXELS = 1 << 23;
/** How long the size must hold still before pages are drawn to fit it. */
const RESIZE_PAUSE = 100;
/** While zooming, pages are only stretched; they are redrawn after this pause. */
const ZOOM_PAUSE = 250;
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
/** Background work waits until scrolling has stopped for this long. */
const SCROLL_PAUSE = 150;

/** Below this width a two-page spread is too small to read. */
export const SPREAD_MIN_WIDTH = 720;

export interface ViewSettings {
  viewMode: ViewMode;
  pageFlow: PageFlow;
  scale: string;
  page: number;
}

export interface ViewCallbacks {
  onReady(): void;
  onDrawn(): void;
  onPage(page: number): void;
  onScale(scale: number, preset: string | undefined): void;
  onFindResult(current: number, total: number, notFound: boolean): void;
}

export class PdfView {
  readonly eventBus = new EventBus();
  readonly viewer: InstanceType<typeof PDFViewer>;
  private settings: ViewSettings;
  private abort = new AbortController();
  private observer: ResizeObserver;
  private ready = false;
  /** Where to go once the pages exist, when asked before. */
  private jump?: () => void;
  /** Counts jumps, so that only the newest is followed. */
  private jumps = 0;
  private lastWheel = 0;
  private lastScroll = 0;
  /** Zooming asked for since the last frame, and the exact scale it leads to. */
  private pending?: { factor: number; x: number; y: number };
  private exactScale = 0;
  private ctrlHeld = false;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private width: number;
  private pdf: PDFDocumentProxy;
  private notes: Note[] = [];
  private activeNote: string | null = null;
  onSelectNote: (id: string) => void = () => {};

  constructor(
    readonly container: HTMLDivElement,
    pdf: PDFDocumentProxy,
    settings: ViewSettings,
    callbacks: ViewCallbacks,
  ) {
    this.pdf = pdf;
    this.settings = { ...settings };
    this.width = container.clientWidth;
    const linkService = new PDFLinkService({ eventBus: this.eventBus });
    // A document must not be able to navigate the app window elsewhere.
    linkService.externalLinkEnabled = false;
    // For links on the page too; see goTo.
    linkService.goToDestination = (dest: unknown) => this.goTo(dest);
    const findController = new PDFFindController({ eventBus: this.eventBus, linkService });
    this.viewer = new PDFViewer({
      container,
      eventBus: this.eventBus,
      linkService,
      findController,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE,
      annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
      // pdf.js draws the selection as one shape, without the darker patches where
      // words overlap. Only on Chromium (Windows): it made dragging lag on WebKitGTK.
      enableSelectionRendering: /Chrome\//.test(navigator.userAgent),
      maxCanvasPixels: MAX_PAGE_PIXELS,
      // Missing from the published types.
      ...({ abortSignal: this.abort.signal } as object),
    });
    linkService.setViewer(this.viewer);
    this.prerenderAhead();

    const on = (name: string, fn: (e: any) => void) =>
      this.eventBus.on(name, fn, { signal: this.abort.signal });
    on('pagesinit', () => {
      this.ready = true;
      this.applyLayout();
      this.viewer.currentPageNumber = Math.min(settings.page, pdf.numPages);
      callbacks.onReady();
      this.jump?.();
    });
    on('pagechanging', (e) => callbacks.onPage(e.pageNumber));
    on('scalechanging', (e) => callbacks.onScale(e.scale, e.presetValue));
    on('pagerendered', (e) => {
      this.draw(this.pageView(e.pageNumber));
      this.trimCanvases();
      callbacks.onDrawn();
    });
    on('updatefindcontrolstate', (e) =>
      callbacks.onFindResult(e.matchesCount.current, e.matchesCount.total, e.state === 1),
    );
    on('updatefindmatchescount', (e) =>
      callbacks.onFindResult(e.matchesCount.current, e.matchesCount.total, false),
    );

    this.viewer.setDocument(pdf);
    linkService.setDocument(pdf, null);

    // Once per pause, not once per frame of a window or panel being dragged:
    // each new size throws away the pages being drawn.
    this.observer = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.onResize(), RESIZE_PAUSE);
    });
    this.observer.observe(container);
    container.addEventListener('scroll', () => (this.lastScroll = performance.now()), { passive: true, signal: this.abort.signal });
    container.addEventListener('wheel', (e) => this.onWheel(e), { passive: false, signal: this.abort.signal });
    const { signal } = this.abort;
    const held = (e: KeyboardEvent) => (this.ctrlHeld = e.ctrlKey);
    window.addEventListener('keydown', held, { signal, capture: true });
    window.addEventListener('keyup', held, { signal, capture: true });
    window.addEventListener('blur', () => (this.ctrlHeld = false), { signal });
  }

  /** Keeps drawing further ahead, in the direction of reading, while idle. */
  private prerenderAhead() {
    const queue = (this.viewer as any).renderingQueue;
    const pick = queue.getHighestPriority.bind(queue);
    queue.getHighestPriority = (visible: any, views: unknown[], down: boolean, ...rest: unknown[]) => {
      const due = pick(visible, views, down, ...rest);
      if (due || !visible.views.length || this.canvasBytes() >= PRERENDER_BUDGET) return due;
      for (let i = 1; i <= PRERENDER; i++) {
        const next = views[down ? visible.last.id - 1 + i : visible.first.id - 1 - i];
        if (next && !queue.isViewFinished(next)) return next;
      }
      return null;
    };
  }

  private canvasBytes() {
    let bytes = 0;
    // A live collection, which the browser keeps: no search of the text layers.
    for (const canvas of this.container.getElementsByTagName('canvas')) bytes += canvas.width * canvas.height * 4;
    return bytes;
  }

  /** Frees the pages furthest from the reader while memory is over budget. */
  private trimCanvases() {
    let bytes = this.canvasBytes();
    if (bytes <= CANVAS_BUDGET) return;
    const here = this.viewer.currentPageNumber;
    const visible = this.visiblePages();
    const drawn = [...this.container.querySelectorAll<HTMLElement>('.page')]
      .map((div) => ({ page: Number(div.dataset.pageNumber), canvas: div.querySelector('canvas') }))
      .filter((p) => p.canvas && Math.abs(p.page - here) > 2 && !visible.has(p.page))
      .sort((a, b) => Math.abs(b.page - here) - Math.abs(a.page - here));
    for (const { page, canvas } of drawn) {
      if (bytes <= CANVAS_BUDGET) break;
      bytes -= canvas!.width * canvas!.height * 4;
      (this.viewer.getPageView(page - 1) as unknown as { reset(): void }).reset();
      // Releases the backing store at once rather than at garbage collection.
      canvas!.width = canvas!.height = 0;
    }
  }

  /** Learns every page's size, so the scroll bar does not jump in mixed documents. */
  async measurePages() {
    await this.idle();
    for (let i = 2; i <= Math.min(this.pdf.numPages, 3000); i++) {
      const view = this.viewer.getPageView(i - 1) as unknown as { pdfPage?: unknown; setPdfPage(p: unknown): void };
      if (!view || view.pdfPage) continue;
      if (this.abort.signal.aborted) return;
      const page = await this.pdf.getPage(i);
      if (this.abort.signal.aborted) return;
      if (!view.pdfPage) view.setPdfPage(page);
      if (i % 20 === 0) await this.idle();
    }
  }

  private visiblePages(): Set<number> {
    return (this.viewer as any)._getVisiblePages().ids;
  }

  isLoaded(page: number) {
    return !!this.container.querySelector(`.page[data-page-number="${page}"] canvas`);
  }

  /** Resolves when nothing on screen is waiting to be drawn and scrolling has stopped. */
  async atRest() {
    const queue = (this.viewer as any).renderingQueue;
    const busy = () => [...this.visiblePages()].some((n) => !queue.isViewFinished(this.pageView(n)));
    await this.idle();
    while (!this.abort.signal.aborted && busy()) {
      await new Promise((r) => setTimeout(r, 60));
      await this.idle();
    }
  }

  /**
   * Follows a link or contents entry of the PDF itself. Not through pdf.js, which
   * focuses the page once its text is there, and by that scrolls back to it a
   * reader who has gone elsewhere since.
   */
  async goTo(dest: unknown) {
    if (!this.ready) return void (this.jump = () => void this.goTo(dest));
    const turn = ++this.jumps;
    try {
      const found = typeof dest === 'string' ? await this.pdf.getDestination(dest) : await dest;
      if (!Array.isArray(found) || !found[1]?.name) return;
      const [target, { name }] = found;
      const index = Number.isInteger(target) ? target : await this.pdf.getPageIndex(target);
      if (turn !== this.jumps || this.abort.signal.aborted || !(index >= 0 && index < this.pdf.numPages)) return;
      const destArray = [...found];
      // A damaged file can ask for any zoom.
      if (name === 'XYZ' && destArray[4] > 0) destArray[4] = Math.min(MAX_SCALE, Math.max(MIN_SCALE, destArray[4]));
      this.viewer.scrollPageIntoView({ pageNumber: index + 1, destArray, ignoreDestinationZoom: name === 'FitR' });
      // Kept when the window changes size.
      this.settings.scale = this.viewer.currentScaleValue;
      this.arrived();
    } catch (error) {
      console.warn('This link leads nowhere.', error);
    }
  }

  /**
   * To be called after a jump. pdf.js learns the place from scroll events, which
   * come a moment late: pages fitted to a new size in between would go back.
   */
  private arrived() {
    this.viewer.update();
  }

  /** Resolves when the window has time to spare and is not being scrolled. */
  private async idle() {
    do {
      await new Promise<void>((resolve) => {
        // Not every system webview has requestIdleCallback.
        if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 500 });
        else setTimeout(resolve, 30);
      });
    } while (!this.abort.signal.aborted && performance.now() - this.lastScroll < SCROLL_PAUSE);
  }

  /** Draws the eye to a note that was just jumped to. */
  flash(id: string) {
    setTimeout(() => {
      for (const el of this.container.querySelectorAll(`[data-note="${CSS.escape(id)}"]`)) {
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 1400);
      }
    }, 120);
  }

  get spread() {
    return this.settings.viewMode === 'book' && this.container.clientWidth >= SPREAD_MIN_WIDTH;
  }

  get paged() {
    return this.settings.pageFlow === 'single' && this.settings.viewMode !== 'grid';
  }

  update(change: Partial<ViewSettings>) {
    Object.assign(this.settings, change);
    if (this.ready) this.applyLayout();
  }

  private applyLayout() {
    const page = this.viewer.currentPageNumber;
    const scrollMode = this.settings.viewMode === 'grid' ? SCROLL_WRAPPED : this.paged ? SCROLL_PAGE : SCROLL_VERTICAL;
    const spreadMode = this.spread ? SPREAD_EVEN : SPREAD_NONE;
    if (this.viewer.scrollMode !== scrollMode) this.viewer.scrollMode = scrollMode;
    if (this.viewer.spreadMode !== spreadMode) this.viewer.spreadMode = spreadMode;
    this.viewer.currentScaleValue = this.settings.scale;
    this.viewer.currentPageNumber = page;
  }

  private onResize() {
    const width = this.container.clientWidth;
    if (!this.ready || width === 0) return;
    const crossed = width >= SPREAD_MIN_WIDTH !== this.width >= SPREAD_MIN_WIDTH;
    this.width = width;
    if (crossed && this.settings.viewMode === 'book') this.applyLayout();
    else if (Number.isNaN(Number(this.settings.scale))) this.viewer.currentScaleValue = this.settings.scale;
    this.viewer.update();
  }

  /** In paged layouts, scrolling past the edge of a page turns it. */
  private onWheel(e: WheelEvent) {
    if (e.ctrlKey) {
      e.preventDefault();
      const delta = Math.max(-100, Math.min(100, e.deltaMode === 0 ? e.deltaY : e.deltaY * 30));
      // A trackpad pinch arrives as a wheel with Ctrl that nobody is pressing,
      // in steps that say exactly how far the fingers moved.
      if (delta) this.zoomBy(Math.exp(-delta / (this.ctrlHeld ? 500 : 100)), e.clientX, e.clientY);
      return;
    }
    if (!this.paged || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    if (!e.deltaY || !this.atEdge(e.deltaY > 0 ? 'bottom' : 'top')) return;
    e.preventDefault();
    if (e.timeStamp - this.lastWheel < 300) return;
    this.lastWheel = e.timeStamp;
    this.turn(e.deltaY > 0 ? 1 : -1);
  }

  /** Zooms around a point. Steps are gathered and applied once per frame. */
  zoomBy(factor: number, x: number, y: number) {
    if (!this.ready || !(factor > 0) || !Number.isFinite(factor)) return;
    if (this.pending) {
      this.pending = { factor: this.pending.factor * factor, x, y };
      return;
    }
    this.pending = { factor, x, y };
    requestAnimationFrame(() => {
      const { factor, x, y } = this.pending!;
      this.pending = undefined;
      if (this.abort.signal.aborted) return;
      const now = this.viewer.currentScale;
      // pdf.js rounds to whole percents, which would swallow every small step,
      // so the exact value is kept here for as long as nothing else zooms.
      const from = Math.abs(this.exactScale - now) <= 0.0051 ? this.exactScale : now;
      this.exactScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, from * factor));
      const next = Math.round(this.exactScale * 100) / 100;
      if (next === now) return;
      this.viewer.updateScale({ scaleFactor: next / now, origin: [x, y], drawingDelay: ZOOM_PAUSE });
      this.settings.scale = String(this.viewer.currentScale);
    });
  }

  /** Whether there is nothing left to scroll towards this side. */
  atEdge(edge: 'top' | 'bottom' | 'left' | 'right') {
    const c = this.container;
    if (edge === 'top') return c.scrollTop <= 1;
    if (edge === 'left') return c.scrollLeft <= 1;
    if (edge === 'bottom') return c.scrollTop + c.clientHeight >= c.scrollHeight - 2;
    return c.scrollLeft + c.clientWidth >= c.scrollWidth - 2;
  }

  turn(direction: 1 | -1) {
    this.jumps++;
    const moved = direction > 0 ? this.viewer.nextPage() : this.viewer.previousPage();
    // Reading backwards arrives at the foot of the previous page.
    if (moved && this.paged) this.container.scrollTop = direction > 0 ? 0 : this.container.scrollHeight;
    this.arrived();
  }

  goToPage(page: number) {
    if (!this.ready) return void (this.jump = () => this.goToPage(page));
    if (!Number.isInteger(page) || page < 1 || page > this.viewer.pagesCount) return;
    this.jumps++;
    this.viewer.currentPageNumber = page;
    this.arrived();
  }

  zoom(steps: number) {
    if (steps > 0) this.viewer.increaseScale({ steps });
    else this.viewer.decreaseScale({ steps: -steps });
    this.settings.scale = String(this.viewer.currentScale);
  }

  find(query: string, again = false, previous = false) {
    this.eventBus.dispatch('find', {
      source: this,
      type: again ? 'again' : '',
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  }

  closeFind() {
    this.eventBus.dispatch('findbarclose', { source: this });
  }

  private pageView(page: number): PageViewLike | undefined {
    return this.viewer.getPageView(page - 1) as PageViewLike | undefined;
  }

  private draw(pageView: PageViewLike | undefined) {
    if (pageView) drawNotes(pageView, this.notes, this.activeNote, (id) => this.onSelectNote(id));
  }

  setNotes(notes: Note[], active: string | null) {
    // Redraw only the pages whose notes changed. Note objects are immutable.
    const before = new Set(this.notes);
    const after = new Set(notes);
    const touched = new Set(
      [...this.notes.filter((n) => !after.has(n)), ...notes.filter((n) => !before.has(n))].map((n) => n.page),
    );
    if (active !== this.activeNote) {
      for (const n of notes) if (n.id === active || n.id === this.activeNote) touched.add(n.page);
    }
    this.notes = notes;
    this.activeNote = active;
    for (const page of touched) this.draw(this.pageView(page));
  }

  /** Stops pdf.js drawing annotations that this app draws itself. */
  hideAnnotations(ids: string[]) {
    if (!ids.length) return;
    for (const id of ids) this.pdf.annotationStorage.setValue(id, { noView: true, noPrint: true });
    if (this.ready) this.viewer.refresh();
  }

  /** The current text selection, as PDF rectangles for each page. */
  selection(): { page: number; rects: Rect[]; text: string }[] {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !this.container.contains(selection.anchorNode)) return [];
    const byPage = new Map<number, { boxes: Box[]; text: string[] }>();
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      // Only the pages the selection touches: a long document has much text.
      for (const layer of this.container.querySelectorAll<HTMLElement>('.textLayer')) {
        const page = Number(layer.closest<HTMLElement>('.page')?.dataset.pageNumber);
        if (!page || !range.intersectsNode(layer)) continue;
        const origin = layer.getBoundingClientRect();
        // Text nodes give tight boxes; element boxes would cover whole layers.
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          if (!range.intersectsNode(node)) continue;
          const part = document.createRange();
          part.selectNodeContents(node);
          if (node === range.startContainer) part.setStart(node, range.startOffset);
          if (node === range.endContainer) part.setEnd(node, range.endOffset);
          if (part.collapsed) continue;
          const entry = byPage.get(page) ?? { boxes: [], text: [] };
          for (const r of part.getClientRects()) {
            entry.boxes.push({
              left: r.left - origin.left,
              top: r.top - origin.top,
              right: r.right - origin.left,
              bottom: r.bottom - origin.top,
            });
          }
          entry.text.push(part.toString());
          byPage.set(page, entry);
        }
      }
    }
    return [...byPage].flatMap(([page, { boxes, text }]) => {
      const pageView = this.pageView(page);
      if (!pageView || !boxes.length) return [];
      const rects = mergeLines(boxes).map((b) => toPdfRect(b, pageView.viewport));
      return rects.length ? [{ page, rects, text: text.join(' ').replace(/\s+/g, ' ').trim() }] : [];
    });
  }

  /** The page and PDF position under a point in the window. */
  pointAt(clientX: number, clientY: number) {
    const pageDiv = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.page');
    const page = Number(pageDiv?.dataset.pageNumber);
    const pageView = page ? this.pageView(page) : undefined;
    const layer = pageDiv?.querySelector('.canvasWrapper');
    if (!pageView || !layer) return null;
    const origin = layer.getBoundingClientRect();
    const [x, y] = pageView.viewport.convertToPdfPoint(clientX - origin.left, clientY - origin.top);
    return { page, x, y };
  }

  /** The top-right corner of a page's content, for keyboard-placed comments. */
  async cornerOf(page: number) {
    const [, , x2, y2] = (await this.pdf.getPage(page)).view;
    return { x: x2 - 40, y: y2 - 40 };
  }

  reveal(note: Note) {
    this.jumps++;
    const [x1, , , y2] = note.rects[0];
    this.viewer.scrollPageIntoView({
      pageNumber: note.page,
      // Leaves about 28 screen pixels above the line.
      destArray: [null, { name: 'XYZ' }, Math.max(0, x1 - 40), y2 + 28 / (this.viewer.currentScale * (96 / 72)), null],
      allowNegativeOffset: true,
    });
    this.arrived();
  }

  destroy() {
    this.abort.abort();
    this.observer.disconnect();
    clearTimeout(this.resizeTimer);
    this.viewer.setDocument(null as unknown as PDFDocumentProxy);
  }
}
