// The left side panel: small pages, and the PDF's own table of contents.
import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { rememberedSize } from '../ui/drag-size';
import type { PDFDocumentProxy } from './pdfjs';
import { sidebar, type SidebarTab } from './sidebar-state';
import { Thumbnails } from './thumbnails';
import type { PdfView } from './view';

const width = rememberedSize('sidebar-width', 190, 140, 420);

type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>[number];
type ViewRef = { readonly current: PdfView | null };

/** Space around and under each picture. */
const GAP = 34;
/** Entries listed at once; a damaged file can hold any number. */
const BATCH = 300;

function Picture({ page, thumbnails }: { page: number; thumbnails: Thumbnails }) {
  const ref = useRef<HTMLSpanElement>(null);
  // Read so that this redraws when a picture arrives.
  thumbnails.drawn.value;
  const picture = thumbnails.get(page);
  useLayoutEffect(() => ref.current!.replaceChildren(...(picture ? [picture] : [])), [picture]);
  return <span ref={ref} class="sheet" aria-hidden="true" />;
}

function Pages({ pdf, view, page }: { pdf: PDFDocumentProxy; view: ViewRef; page: Signal<number> }) {
  const box = useRef<HTMLDivElement>(null);
  const shape = useSignal(1.4);
  const top = useSignal(0);
  const height = useSignal(600);
  const thumbnails = useMemo(
    () => new Thumbnails(pdf, () => view.current?.atRest() ?? Promise.resolve(), (n) => view.current?.isLoaded(n) ?? false),
    [pdf],
  );
  useEffect(() => () => thumbnails.destroy(), [thumbnails]);

  useEffect(() => {
    void pdf.getPage(1).then((first) => {
      const { width, height } = first.getViewport({ scale: 1 });
      shape.value = Math.min(3, Math.max(0.3, height / width));
    });
    const observer = new ResizeObserver(() => (height.value = box.current?.clientHeight || 600));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [pdf]);

  // Only the rows in view exist, so 3,000 pages cost no more than ten.
  const row = Math.round((width.size.value - 44) * shape.value) + GAP;
  const from = Math.max(1, Math.floor(top.value / row));
  const to = Math.min(pdf.numPages, Math.ceil((top.value + height.value) / row) + 1);
  const rows = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

  useEffect(() => {
    // Waits for scrolling to settle, rather than drawing all that flies past.
    const timer = setTimeout(() => thumbnails.want(rows), 120);
    return () => clearTimeout(timer);
  }, [from, to, thumbnails]);

  // Follows the page being read.
  const current = page.value;
  useLayoutEffect(() => {
    const el = box.current!;
    const at = (current - 1) * row;
    if (at < el.scrollTop) el.scrollTop = at;
    else if (at + row > el.scrollTop + el.clientHeight) el.scrollTop = at + row - el.clientHeight;
  }, [current, row]);

  const onKey = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    view.current?.goToPage(page.value + by);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true }));
  };

  return (
    <div ref={box} class="thumbs" role="group" aria-label="Pages of this PDF" onScroll={(e) => (top.value = e.currentTarget.scrollTop)} onKeyDown={onKey}>
      <div style={{ height: `${row * pdf.numPages}px` }}>
        {rows.map((n) => (
          <button
            key={n}
            class="page-thumb"
            style={{ top: `${(n - 1) * row}px`, height: `${row}px` }}
            aria-label={`Go to page ${n}`}
            aria-current={n === current ? 'true' : undefined}
            onClick={() => view.current?.goToPage(n)}
          >
            <Picture page={n} thumbnails={thumbnails} />
            <span>{n}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Entries({ items, depth, go }: { items: Outline[]; depth: number; go: (item: Outline) => void }) {
  const shown = useSignal(BATCH);
  return (
    <ul>
      {items.slice(0, shown.value).map((item, i) => (
        <Entry key={i} item={item} depth={depth} go={go} />
      ))}
      {items.length > shown.value && (
        <li>
          <button class="entry" onClick={() => (shown.value += BATCH)}>Show more</button>
        </li>
      )}
    </ul>
  );
}

function Entry({ item, depth, go }: { item: Outline; depth: number; go: (item: Outline) => void }) {
  const open = useSignal(false);
  const title = item.title?.trim() || 'Untitled';
  const children = item.items as Outline[];
  return (
    <li>
      <div class="outline-row">
        {children.length > 0 ? (
          <button class="twist" aria-label={`${open.value ? 'Collapse' : 'Expand'} ${title}`} aria-expanded={open.value} onClick={() => (open.value = !open.value)}>
            {open.value ? '▾' : '▸'}
          </button>
        ) : (
          <span class="twist" />
        )}
        <button class="entry" title={title} disabled={!item.dest} style={{ fontWeight: item.bold ? 600 : undefined }} onClick={() => go(item)}>
          {title}
        </button>
      </div>
      {open.value && <Entries items={children} depth={depth + 1} go={go} />}
    </li>
  );
}

function Contents({ pdf, view }: { pdf: PDFDocumentProxy; view: ViewRef }) {
  const outline = useSignal<Outline[] | null>(null);
  useEffect(() => {
    let alive = true;
    pdf.getOutline().then(
      (found) => alive && (outline.value = found ?? []),
      () => alive && (outline.value = []),
    );
    return () => void (alive = false);
  }, [pdf]);
  const items = outline.value;
  if (!items) return <p class="hint">Reading the contents…</p>;
  if (!items.length) return <p class="hint">This PDF has no table of contents of its own. Use Pages to find your way.</p>;
  return (
    <nav class="outline" aria-label="Contents of this PDF">
      {/* A single top entry, usually the title, would hide all the rest. */}
      <Entries items={items.length === 1 && items[0].items.length ? [{ ...items[0], items: [] }, ...(items[0].items as Outline[])] : items} depth={0} go={(item) => view.current?.goTo(item.dest)} />
    </nav>
  );
}

const TABS: [SidebarTab, string][] = [
  ['pages', 'Pages'],
  ['contents', 'Contents'],
];

export default function Sidebar({ pdf, view, page }: { pdf: PDFDocumentProxy; view: ViewRef; page: Signal<number> }) {
  const tab = sidebar.value;
  return (
    <>
      <aside class="side-panel" aria-label="Pages and contents" style={{ width: `${width.size.value}px` }}>
        <div class="side-head" role="group" aria-label="Show in the side panel">
          {TABS.map(([id, label]) => (
            <button key={id} aria-pressed={tab === id} onClick={() => (sidebar.value = id)}>{label}</button>
          ))}
          <button class="panel-close" aria-label="Close side panel" onClick={() => (sidebar.value = null)}>×</button>
        </div>
        {tab === 'pages' ? <Pages key={pdf.fingerprints[0]} pdf={pdf} view={view} page={page} /> : <Contents pdf={pdf} view={view} />}
      </aside>
      <div class="resize-x" {...width.handle('x', 1, 'Side panel width')} />
    </>
  );
}
