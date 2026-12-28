import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import { effect, signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { fullscreen, openInReader, setFullscreen } from '../app';
import { NotePanel } from '../notes/Panel';
import { platform } from '../platform';
import { activeNote, addNote, color, COLORS, notes, panelOpen, setColor } from './notes';
import { printDocument } from './print';
import { save, saveAs, saving } from './save';
import { alertUser } from '../ui/dialog';
import type { DocRecord } from '../db/db';
import { loading, session, updateDoc, type Session } from './session';
import { PdfView } from './view';

const page = signal(1);
const zoom = signal(1);
const matches = signal({ current: 0, total: 0, notFound: false });
/** What a click or selection on the page does. */
const tool = signal<'none' | 'highlight' | 'comment'>('none');
/** Where to show the actions for the selected text. */
const selectionMenu = signal<{ x: number; y: number } | null>(null);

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

function Swatches({ onPick }: { onPick?: () => void }) {
  return (
    <span class="group" role="group" aria-label="Highlight color">
      {COLORS.map(([value, name]) => (
        <button
          class="swatch"
          style={{ backgroundColor: value }}
          aria-label={name}
          aria-pressed={color.value === value}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setColor(value);
            onPick?.();
          }}
        />
      ))}
    </span>
  );
}

const scaleOf = (doc: DocRecord) => (doc.viewMode === 'book' ? (doc.bookScale ?? 'page-fit') : doc.scale);
const scalePatch = (scale: string) =>
  session.value?.doc.viewMode === 'book' ? { bookScale: scale } : { scale };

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
      { viewMode: doc.viewMode, pageFlow: doc.pageFlow, scale: scaleOf(doc), page: doc.lastPage },
      {
        onReady: () => containerRef.current?.focus({ preventScroll: true }),
        onPage: (n) => {
          page.value = n;
          updateDoc({ lastPage: n });
        },
        onScale: (scale, preset) => {
          zoom.value = scale;
          updateDoc(scalePatch(preset && Number.isNaN(Number(preset)) ? preset : String(scale)));
        },
        onFindResult: (current, total, notFound) => (matches.value = { current, total, notFound }),
      },
    );
    viewRef.current = view;
    page.value = doc.lastPage;
    view.hideAnnotations(open.hidden);
    view.onSelectNote = showNote;
    const stopDrawing = effect(() => view.setNotes(notes.value, activeNote.value));
    tool.value = 'none';
    return () => {
      stopDrawing();
      selectionMenu.value = null;
      viewRef.current = null;
      view.destroy();
      if (fullscreen.value) void setFullscreen(false);
    };
  }, [pdf]);

  useEffect(() => {
    viewRef.current?.update({ viewMode: doc.viewMode, pageFlow: doc.pageFlow, scale: scaleOf(doc) });
  }, [doc.viewMode, doc.pageFlow]);

  const showNote = (id: string) => {
    activeNote.value = id;
    panelOpen.value = true;
  };

  /** Turns the selected text into highlights or quote notes. */
  const markSelection = (kind: 'highlight' | 'quote' | 'comment') => {
    const parts = viewRef.current?.selection() ?? [];
    if (!parts.length) return false;
    const made = parts.map((part) =>
      addNote(kind === 'comment' ? 'highlight' : kind, part.page, part.rects, part.text),
    );
    window.getSelection()?.removeAllRanges();
    selectionMenu.value = null;
    if (kind !== 'highlight') showNote(made[0].id);
    return true;
  };

  const quoteSelection = () => {
    if (!markSelection('quote')) void alertUser('Select some text on a page first.');
  };

  const commentHere = async () => {
    const view = viewRef.current;
    if (!view) return;
    const at = await view.cornerOf(page.value);
    showNote(addNote('comment', page.value, [[at.x, at.y, at.x + 20, at.y + 20]]).id);
  };

  const onPageClick = (e: MouseEvent) => {
    const view = viewRef.current;
    if (!view || !window.getSelection()?.isCollapsed || (e.target as Element).closest('.pin')) return;
    const at = view.pointAt(e.clientX, e.clientY);
    if (!at) return;
    if (tool.value === 'comment') {
      showNote(addNote('comment', at.page, [[at.x, at.y - 20, at.x + 20, at.y]]).id);
      tool.value = 'none';
      return;
    }
    const hit = notes.value.find(
      (n) =>
        n.page === at.page &&
        n.rects.some(([x1, y1, x2, y2]) => at.x >= x1 && at.x <= x2 && at.y >= y1 && at.y <= y2),
    );
    if (hit) showNote(hit.id);
    else activeNote.value = null;
  };

  // A selection is complete when the pointer or a selecting key is released.
  const onSelectionEnd = () =>
    requestAnimationFrame(() => {
      const selection = window.getSelection();
      const container = containerRef.current;
      if (!selection || selection.isCollapsed || !container?.contains(selection.anchorNode)) {
        selectionMenu.value = null;
      } else if (tool.value === 'highlight') {
        markSelection('highlight');
      } else {
        const rects = selection.getRangeAt(selection.rangeCount - 1).getClientRects();
        const last = rects[rects.length - 1];
        const box = container.parentElement!.getBoundingClientRect();
        if (last) {
          selectionMenu.value = {
            x: Math.max(4, Math.min(last.right - box.left, box.width - 270)),
            y: Math.max(4, Math.min(last.bottom - box.top + 6, box.height - 44)),
          };
        }
      }
    });

  const toggleHighlightTool = () => {
    // With text already selected, the button highlights it straight away.
    if (markSelection('highlight')) return;
    tool.value = tool.value === 'highlight' ? 'none' : 'highlight';
  };

  const setScale = (scale: string) => {
    viewRef.current?.update({ scale });
    updateDoc(scalePatch(scale));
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
      if (mod && e.key.toLowerCase() === 's') return handled(), void (e.shiftKey ? saveAs() : save());
      if (mod && e.key === 'p') return handled(), void printDocument();
      if (mod && e.key === 'f') return handled(), showFind();
      if (!typing && !mod && !e.altKey) {
        if (e.key === 'h') return handled(), void toggleHighlightTool();
        if (e.key === 'q') return handled(), void markSelection('quote');
      }
      if (mod && (e.key === '=' || e.key === '+')) return handled(), view.zoom(1);
      if (mod && e.key === '-') return handled(), view.zoom(-1);
      if (mod && e.key === '0') return handled(), setScale('auto');
      if (e.key === 'F11') return handled(), void setFullscreen(!fullscreen.value);
      if (e.key === 'Escape') {
        if (tool.value !== 'none' || selectionMenu.value) {
          tool.value = 'none';
          selectionMenu.value = null;
          return handled();
        }
        if (findOpen.value) return handled(), hideFind();
        if (fullscreen.value) return handled(), void setFullscreen(false);
      }
      if (typing || mod || e.altKey || !view.paged) return;
      // Keys scroll within a page first and turn it only at the edge.
      const edges = { ArrowRight: 'right', PageDown: 'bottom', ArrowLeft: 'left', PageUp: 'top' } as const;
      const edge = edges[e.key as keyof typeof edges];
      if (edge && view.atEdge(edge)) return handled(), view.turn(edge === 'right' || edge === 'bottom' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const preset = ZOOMS.some(([v]) => v === scaleOf(doc)) ? scaleOf(doc) : 'custom';

  return (
    <div class={`reader mode-${doc.viewMode}${fullscreen.value ? ' is-fullscreen' : ''}`}>
      <div class="toolbar" role="toolbar" aria-label="Document">
        <button onClick={openFromDialog}>Open</button>
        <span class="title" title={doc.path}>
          {doc.name}
          {doc.dirty && (
            <span class="dirty" title="Not yet written into the PDF">
              {' '}●<span class="visually-hidden">Unsaved changes</span>
            </span>
          )}
        </span>

        <span class="group">
          <button disabled={saving.value} onClick={() => void save()}>{saving.value ? 'Saving…' : 'Save'}</button>
          <button disabled={saving.value} onClick={() => void saveAs()}>Save as</button>
          <button onClick={() => void printDocument()}>Print</button>
        </span>
        <span class="group">
          <button aria-pressed={tool.value === 'highlight'} onPointerDown={(e) => e.preventDefault()} onClick={toggleHighlightTool}>
            Annotate
          </button>
          {tool.value === 'highlight' && <Swatches />}
          <button aria-pressed={tool.value === 'comment'} onClick={() => (tool.value = tool.value === 'comment' ? 'none' : 'comment')}>
            Comment
          </button>
          <button aria-pressed={panelOpen.value} onClick={() => (panelOpen.value = !panelOpen.value)}>
            Notes
          </button>
        </span>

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
          <button aria-pressed={doc.viewMode === 'book'} onClick={() => updateDoc({ viewMode: 'book' })}>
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
        <div class={`viewport tool-${tool.value}`}>
          <div ref={containerRef} class="viewer-container" onClick={onPageClick} onPointerUp={onSelectionEnd} onKeyUp={(e) => e.shiftKey && onSelectionEnd()} onScroll={() => (selectionMenu.value = null)} tabIndex={0} aria-label={`Pages of ${doc.name}`} role="region">
            <div class="pdfViewer" />
          </div>
          {selectionMenu.value && (
            <div
              class="selection-menu"
              role="toolbar"
              aria-label="Selected text"
              style={{ left: `${selectionMenu.value.x}px`, top: `${selectionMenu.value.y}px` }}
              onPointerDown={(e) => e.preventDefault()}
            >
              <Swatches onPick={() => markSelection('highlight')} />
              <button onClick={() => markSelection('quote')}>Quote to note</button>
              <button onClick={() => markSelection('comment')}>Comment</button>
            </div>
          )}
          {tool.value === 'comment' && <p class="tool-hint" role="status">Click on a page to place the comment.</p>}
        </div>
        {panelOpen.value && (
          <NotePanel onReveal={(n) => { activeNote.value = n.id; viewRef.current?.reveal(n); }} onQuote={quoteSelection} onCommentHere={() => void commentHere()} />
        )}
      </div>
    </div>
  );
}
