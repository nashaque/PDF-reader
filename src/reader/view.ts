// Wraps pdf.js's PDFViewer, which already virtualizes pages: only pages near
// the viewport are rendered, and only a bounded number of canvases are kept.
import { pdfjsLib, type PDFDocumentProxy } from './pdfjs';
import type { PageFlow, ViewMode } from '../db/db';

const viewerModule = await import('pdfjs-dist/legacy/web/pdf_viewer.mjs');
const { EventBus, PDFFindController, PDFLinkService, PDFViewer } = viewerModule;

// Values of pdf.js's ScrollMode and SpreadMode enums.
const SCROLL_VERTICAL = 0;
const SCROLL_PAGE = 3;
const SPREAD_NONE = 0;
/** Pairs start on even pages, so page 1 (the cover) is shown alone. */
const SPREAD_EVEN = 2;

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
  onPage(page: number): void;
  onScale(scale: number, preset: string | undefined): void;
  onFindResult(current: number, total: number, notFound: boolean): void;
  onPageRendered(pageNumber: number): void;
}

export class PdfView {
  readonly eventBus = new EventBus();
  readonly viewer: InstanceType<typeof PDFViewer>;
  private settings: ViewSettings;
  private abort = new AbortController();
  private observer: ResizeObserver;
  private ready = false;
  private lastWheel = 0;
  private width: number;

  constructor(
    readonly container: HTMLDivElement,
    pdf: PDFDocumentProxy,
    settings: ViewSettings,
    callbacks: ViewCallbacks,
  ) {
    this.settings = { ...settings };
    this.width = container.clientWidth;
    const linkService = new PDFLinkService({ eventBus: this.eventBus });
    // A document must not be able to navigate the app window elsewhere.
    linkService.externalLinkEnabled = false;
    const findController = new PDFFindController({ eventBus: this.eventBus, linkService });
    this.viewer = new PDFViewer({
      container,
      eventBus: this.eventBus,
      linkService,
      findController,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE,
      annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
      // Missing from the published types.
      ...({ abortSignal: this.abort.signal } as object),
    });
    linkService.setViewer(this.viewer);

    const on = (name: string, fn: (e: any) => void) =>
      this.eventBus.on(name, fn, { signal: this.abort.signal });
    on('pagesinit', () => {
      this.ready = true;
      this.applyLayout();
      this.viewer.currentPageNumber = Math.min(settings.page, pdf.numPages);
      callbacks.onReady();
    });
    on('pagechanging', (e) => callbacks.onPage(e.pageNumber));
    on('scalechanging', (e) => callbacks.onScale(e.scale, e.presetValue));
    on('pagerendered', (e) => callbacks.onPageRendered(e.pageNumber));
    on('updatefindcontrolstate', (e) =>
      callbacks.onFindResult(e.matchesCount.current, e.matchesCount.total, e.state === 1),
    );
    on('updatefindmatchescount', (e) =>
      callbacks.onFindResult(e.matchesCount.current, e.matchesCount.total, false),
    );

    this.viewer.setDocument(pdf);
    linkService.setDocument(pdf, null);

    this.observer = new ResizeObserver(() => this.onResize());
    this.observer.observe(container);
    container.addEventListener('wheel', (e) => this.onWheel(e), { passive: false, signal: this.abort.signal });
  }

  get spread() {
    return this.settings.viewMode === 'book' && this.container.clientWidth >= SPREAD_MIN_WIDTH;
  }

  get paged() {
    return this.settings.viewMode === 'book' || this.settings.pageFlow === 'single';
  }

  update(change: Partial<ViewSettings>) {
    Object.assign(this.settings, change);
    if (this.ready) this.applyLayout();
  }

  private applyLayout() {
    const page = this.viewer.currentPageNumber;
    const scrollMode = this.paged ? SCROLL_PAGE : SCROLL_VERTICAL;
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
      this.zoom(e.deltaY < 0 ? 1 : -1);
      return;
    }
    if (!this.paged || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    const c = this.container;
    const atEnd = e.deltaY > 0 && c.scrollTop + c.clientHeight >= c.scrollHeight - 2;
    const atStart = e.deltaY < 0 && c.scrollTop <= 0;
    if (!atEnd && !atStart) return;
    e.preventDefault();
    if (e.timeStamp - this.lastWheel < 300) return;
    this.lastWheel = e.timeStamp;
    this.turn(atEnd ? 1 : -1);
  }

  turn(direction: 1 | -1) {
    const moved = direction > 0 ? this.viewer.nextPage() : this.viewer.previousPage();
    if (moved && this.paged) this.container.scrollTop = 0;
  }

  goToPage(page: number) {
    if (page >= 1 && page <= this.viewer.pagesCount) this.viewer.currentPageNumber = page;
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

  destroy() {
    this.abort.abort();
    this.observer.disconnect();
    this.viewer.setDocument(null as unknown as PDFDocumentProxy);
  }
}
