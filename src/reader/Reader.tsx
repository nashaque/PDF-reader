import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import { signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { fullscreen, openInReader, setFullscreen } from '../app';
import { platform } from '../platform';
import { loading, session, updateDoc, type Session } from './session';
import { PdfView } from './view';

const page = signal(1);
const zoom = signal(1);
const matches = signal({ current: 0, total: 0, notFound: false });

async function openFromDialog() {
  const [path] = await platform.pickPdfs(false);
  if (path) await openInReader(path);
}

const ZOOMS = [
  ['auto', 'Auto'],
  ['page-width', 'Page width'],
  ['page-fit', 'Whole page'],
  ['0.75', '75%'],
  ['1', '100%'],
  ['1.25', '125%'],
  ['1.5', '150%'],
  ['2', '200%'],
  ['3', '300%'],
];

export default function Reader() {
  const open = session.value;
  if (!open) {
    return (
      <div class="empty">
        <p>{loading.value ? 'Opening…' : 'No document is open.'}</p>
        <button class="primary" onClick={openFromDialog}>Open a PDF</button>
        <p class="hint">You can also drop a PDF onto the window.</p>
      </div>
    );
  }
  return <DocumentView key={open.doc.id} open={open} />;
}

function DocumentView({ open }: { open: Session }) {
  const { doc, pdf } = open;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<PdfView | null>(null);
  const findOpen = useSignal(false);
  const query = useSignal('');

  useEffect(() => {
    const view = new PdfView(
      containerRef.current!,
      pdf,
      { viewMode: doc.viewMode, pageFlow: doc.pageFlow, scale: doc.scale, page: doc.lastPage },
      {
        onReady: () => containerRef.current?.focus({ preventScroll: true }),
        onPage: (n) => {
          page.value = n;
          updateDoc({ lastPage: n });
        },
        onScale: (scale, preset) => {
          zoom.value = scale;
          updateDoc({ scale: preset && Number.isNaN(Number(preset)) ? preset : String(scale) });
        },
        onFindResult: (current, total, notFound) => (matches.value = { current, total, notFound }),
        onPageRendered: () => {},
      },
    );
    viewRef.current = view;
    page.value = doc.lastPage;
    return () => {
      viewRef.current = null;
      view.destroy();
      if (fullscreen.value) void setFullscreen(false);
    };
  }, [pdf]);

  useEffect(() => {
    viewRef.current?.update({ viewMode: doc.viewMode, pageFlow: doc.pageFlow, scale: doc.scale });
  }, [doc.viewMode, doc.pageFlow]);

  const setScale = (scale: string) => {
    viewRef.current?.update({ scale });
    updateDoc({ scale });
  };

  const showFind = () => {
    findOpen.value = true;
    requestAnimationFrame(() => document.getElementById('find-input')?.focus());
  };
  const hideFind = () => {
    findOpen.value = false;
    viewRef.current?.closeFind();
    containerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const view = viewRef.current;
      if (!view || document.querySelector('dialog[open]')) return;
      const typing = (e.target as HTMLElement).closest('input, textarea, select');
      const mod = e.ctrlKey || e.metaKey;
      const handled = () => e.preventDefault();
      if (mod && e.key === 'f') return handled(), showFind();
      if (mod && (e.key === '=' || e.key === '+')) return handled(), view.zoom(1);
      if (mod && e.key === '-') return handled(), view.zoom(-1);
      if (mod && e.key === '0') return handled(), setScale('auto');
      if (e.key === 'F11') return handled(), void setFullscreen(!fullscreen.value);
      if (e.key === 'Escape') {
        if (findOpen.value) return handled(), hideFind();
        if (fullscreen.value) return handled(), void setFullscreen(false);
      }
      if (typing || mod || e.altKey || !view.paged) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') return handled(), view.turn(1);
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') return handled(), view.turn(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const preset = ZOOMS.some(([v]) => v === doc.scale) ? doc.scale : 'custom';

  return (
    <div class={`reader mode-${doc.viewMode}${fullscreen.value ? ' is-fullscreen' : ''}`}>
      <div class="toolbar" role="toolbar" aria-label="Document">
        <button onClick={openFromDialog}>Open</button>
        <span class="title" title={doc.path}>{doc.name}</span>

        <span class="group">
          <button aria-label="Previous page" onClick={() => viewRef.current?.turn(-1)}>‹</button>
          <input
            class="page-input"
            type="number"
            min={1}
            max={pdf.numPages}
            aria-label={`Page number, of ${pdf.numPages}`}
            value={page.value}
            onChange={(e) => viewRef.current?.goToPage(Number(e.currentTarget.value))}
          />
          <span aria-hidden="true">/ {pdf.numPages}</span>
          <button aria-label="Next page" onClick={() => viewRef.current?.turn(1)}>›</button>
        </span>

        <span class="group">
          <button aria-label="Zoom out" onClick={() => viewRef.current?.zoom(-1)}>−</button>
          <select aria-label="Zoom level" value={preset} onChange={(e) => setScale(e.currentTarget.value)}>
            {preset === 'custom' && <option value="custom">{Math.round(zoom.value * 100)}%</option>}
            {ZOOMS.map(([value, label]) => (
              <option value={value}>{label}</option>
            ))}
          </select>
          <button aria-label="Zoom in" onClick={() => viewRef.current?.zoom(1)}>+</button>
        </span>

        <span class="group" role="group" aria-label="View mode">
          <button aria-pressed={doc.viewMode === 'reader'} onClick={() => updateDoc({ viewMode: 'reader' })}>
            Reader
          </button>
          <button aria-pressed={doc.viewMode === 'book'} onClick={() => updateDoc({ viewMode: 'book', scale: 'page-fit' })}>
            Book
          </button>
        </span>
        {doc.viewMode === 'reader' && (
          <select
            aria-label="Page flow"
            value={doc.pageFlow}
            onChange={(e) => updateDoc({ pageFlow: e.currentTarget.value as 'continuous' | 'single' })}
          >
            <option value="continuous">Continuous</option>
            <option value="single">Single page</option>
          </select>
        )}

        <button onClick={showFind}>Find</button>
        <button onClick={() => void setFullscreen(!fullscreen.value)}>
          {fullscreen.value ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>

      {findOpen.value && (
        <form
          class="findbar"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            viewRef.current?.find(query.value, true);
          }}
        >
          <input
            id="find-input"
            type="search"
            aria-label="Find in document"
            value={query.value}
            onInput={(e) => {
              query.value = e.currentTarget.value;
              viewRef.current?.find(query.value);
            }}
          />
          <button type="button" aria-label="Previous match" onClick={() => viewRef.current?.find(query.value, true, true)}>↑</button>
          <button type="submit" aria-label="Next match">↓</button>
          <span role="status">
            {!query.value ? '' : matches.value.total ? `${matches.value.current} of ${matches.value.total}` : matches.value.notFound ? 'No matches' : ''}
          </span>
          <button type="button" aria-label="Close find" onClick={hideFind}>×</button>
        </form>
      )}

      <div class="stage">
        <div class="viewport">
          <div ref={containerRef} class="viewer-container" tabIndex={0} aria-label={`Pages of ${doc.name}`} role="region">
            <div class="pdfViewer" />
          </div>
        </div>
      </div>
    </div>
  );
}
