import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import { effect, signal, useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { MoreMenu } from '../ui/menu';
import { showToast } from '../ui/toast';
import { fullscreen, openInReader, setFullscreen } from '../app';
import { CommentsPanel } from '../notes/CommentsPanel';
import { NotesPanel } from '../notes/NotesPanel';
import { platform } from '../platform';
import { activeNote, addNote, color, COLORS, insertQuote, notes, pad, panel, setColor } from './notes';
import { printDocument } from './print';
import { save, saveAs, saving } from './save';
import { alertUser } from '../ui/dialog';
import type { DocRecord } from '../db/db';
import type { Note } from '../pdf-write/types';
import { loading, pageDrawn, session, updateDoc, type Session } from './session';
import { PdfView } from './view';

const page = signal(1);
const zoom = signal(1);
const matches = signal({ current: 0, total: 0, notFound: false });
/** What a click or selection on the page does. */
const tool = signal<'none' | 'highlight' | 'comment'>('none');
/** The top bar, which is out of sight in full screen until asked for. */
const revealed = signal(false);

/** Height of the strip at the top of the screen that brings the bar back. */
const TOP_ZONE = 10;
const HIDE_DELAY = 250;

const highlighterOn = () => localStorage.getItem('highlighter') === 'on';
function setHighlighter(on: boolean) {
  if (on && !localStorage.getItem('highlighter-tip')) {
    localStorage.setItem('highlighter-tip', 'seen');
    showToast({ message: 'Drag to highlight · Esc to exit' });
  }
  tool.value = on ? 'highlight' : 'none';
  localStorage.setItem('highlighter', on ? 'on' : 'off');
}
/** The end of the selected text, which its actions are placed beside. */
const selectionMenu = signal<{ x: number; above: number; below: number } | null>(null);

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

interface SwatchProps {
  onPick: (color: string) => void;
  pressed: (color: string) => boolean;
  disabled?: boolean;
}

function Swatches({ onPick, pressed, disabled }: SwatchProps) {
  return (
    <span class="group swatches" role="group" aria-label="Highlight color">
      {COLORS.map(([value, name]) => (
        <button
          class="swatch"
          style={{ backgroundColor: value }}
          aria-label={name}
          aria-pressed={pressed(value)}
          disabled={disabled}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(value)}
        />
      ))}
    </span>
  );
}

/** The usual signs: folder, page, open book, marker, floppy disk and so on. */
const ICONS = {
  open: 'M3 6h6l2 2h10v11H3z',
  previous: 'M14 6l-6 6 6 6',
  next: 'M10 6l6 6-6 6',
  zoomOut: 'M5 12h14',
  zoomIn: 'M5 12h14M12 5v14',
  single: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  book: 'M12 6c-2-1.5-5-2-9-1.5v14c4-.5 7 0 9 1.500 2-1.500 5-2 9-1.500v-14c-4-.5-7 0-9 1.500zM12 6v14',
  highlight: 'M9 11l5-7 6 4-5 7zM9 11l-2 5 3 2 5-3M7 16l-3 3h5l1-1M4 22h16',
  save: 'M4 4h13l3 3v13H4zM8 4v5h7V4M7 20v-6h10v6',
  notes: 'M5 3h9l5 5v13H5zM14 3v5h5M8 13h8M8 17h5',
  comments: 'M4 5h16v11H11l-5 4v-4H4z',
  find: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14M16 16l5 5',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  windowed: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
};

const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);

function PanelButton({ id }: { id: 'notes' | 'comments' }) {
  const label = id === 'notes' ? 'Notes' : 'Comments';
  const count = id === 'comments' ? notes.value.filter((n) => n.kind === 'comment').length : 0;
  const written = id === 'notes' && !!pad.value.trim();
  return (
    <button
      class="panel-button"
      title={written ? `${label}: something is written` : label}
      aria-pressed={panel.value === id}
      onClick={() => (panel.value = panel.value === id ? null : id)}
    >
      <Icon name={id} />
      <span class="visually-hidden">{label}</span>
      {count > 0 && <span class="count-badge">{count}</span>}
      {written && <span class="has-pad" aria-hidden="true" />}
    </button>
  );
}

const scaleOf = (doc: DocRecord) => (doc.viewMode === 'book' ? (doc.bookScale ?? 'page-fit') : doc.scale);
const scalePatch = (scale: string) =>
  session.value?.doc.viewMode === 'book' ? { bookScale: scale } : { scale };

function DocumentView({ open }: { open: Session }) {
  const { doc, pdf } = open;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<PdfView | null>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const findOpen = useSignal(false);
  const moreOpen = useSignal(false);
  const nearTop = useSignal(false);
  const pillDismissed = useSignal(false);
  const scrolling = useSignal(false);
  const timers = useRef<{ hide?: ReturnType<typeof setTimeout>; scroll?: ReturnType<typeof setTimeout> }>({});
  const query = useSignal('');

  useEffect(() => {
    const view = new PdfView(
      containerRef.current!,
      pdf,
      { viewMode: doc.viewMode, pageFlow: doc.pageFlow, scale: scaleOf(doc), page: doc.lastPage },
      {
        onReady: () => containerRef.current?.focus({ preventScroll: true }),
        onDrawn: pageDrawn,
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
    view.onSelectNote = showNote;
    const stopDrawing = effect(() => view.setNotes(notes.value, activeNote.value));
    tool.value = highlighterOn() ? 'highlight' : 'none';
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

  // The app's own annotations are drawn by the overlay once they have been read.
  useEffect(() => viewRef.current?.hideAnnotations(open.hidden), [open.hidden]);
  useEffect(() => {
    if (open.ready) void viewRef.current?.measurePages();
  }, [pdf, open.ready]);

  useEffect(() => {
    revealed.value = false;
    nearTop.value = false;
    pillDismissed.value = false;
    scrolling.value = false;
    moreOpen.value = false;
    if (fullscreen.value) containerRef.current?.focus({ preventScroll: true });
  }, [fullscreen.value]);

  const showNote = (id: string) => {
    activeNote.value = id;
    panel.value = notes.value.find((n) => n.id === id)?.kind === 'comment' ? 'comments' : 'notes';
  };

  /** Highlights the selected text, and may also quote it or comment on it. */
  const markSelection = (kind: 'highlight' | 'quote' | 'comment') => {
    const parts = session.value?.ready ? (viewRef.current?.selection() ?? []) : [];
    if (!parts.length) return false;
    window.getSelection()?.removeAllRanges();
    selectionMenu.value = null;
    if (kind === 'comment') {
      // The pin goes where the first selected line ends.
      const [{ page, rects, text }] = parts;
      const [, y1, x2] = rects[0];
      showNote(addNote('comment', page, [[x2 + 2, y1, x2 + 22, y1 + 20]], text).id);
      return true;
    }
    const made = parts.map((part) => addNote('highlight', part.page, part.rects, part.text));
    if (kind === 'quote') {
      panel.value = 'notes';
      for (const part of parts) insertQuote(part.text, part.page);
      activeNote.value = made[0].id;
    }
    return true;
  };

  const quoteSelection = () => {
    if (!markSelection('quote')) void alertUser('Select some text on a page first.');
  };

  const commentHere = async () => {
    const view = viewRef.current;
    if (!view || !session.value?.ready) return;
    const at = await view.cornerOf(page.value);
    showNote(addNote('comment', page.value, [[at.x, at.y, at.x + 20, at.y + 20]]).id);
  };

  const onPageClick = (e: MouseEvent) => {
    const view = viewRef.current;
    if (!view || !window.getSelection()?.isCollapsed || (e.target as Element).closest('.pin')) return;
    const at = view.pointAt(e.clientX, e.clientY);
    if (!at) return;
    if (!session.value?.ready) return;
    if (tool.value === 'comment') {
      showNote(addNote('comment', at.page, [[at.x, at.y - 20, at.x + 20, at.y]]).id);
      tool.value = highlighterOn() ? 'highlight' : 'none';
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
        if (last) selectionMenu.value = { x: last.right - box.left, above: last.top - box.top, below: last.bottom - box.top };
      }
    });

  const toggleHighlightTool = () => {
    // With text already selected, the button highlights it straight away.
    if (markSelection('highlight')) return;
    setHighlighter(tool.value !== 'highlight');
  };

  /** One click on a colour picks it up like a pen; another puts it down. */
  const pickPen = (value: string) => {
    const putDown = tool.value === 'highlight' && color.value === value;
    setColor(value);
    if (!markSelection('highlight')) setHighlighter(!putDown);
  };

  /** In full screen the bar shows while the pointer is at the top edge. */
  const onPointerMove = (e: PointerEvent) => {
    if (!fullscreen.value) return;
    const height = chromeRef.current?.offsetHeight ?? 0;
    nearTop.value = e.clientY <= 48;
    // The open menu hangs below the bar; moving into it must not hide both.
    if (moreOpen.value) return;
    if (e.clientY <= TOP_ZONE || (revealed.value && e.clientY <= height + 8)) {
      clearTimeout(timers.current.hide);
      timers.current.hide = undefined;
      revealed.value = true;
    } else if (revealed.value && timers.current.hide === undefined) {
      // A short delay, so a jittery touchpad does not make the bar flicker.
      timers.current.hide = setTimeout(() => {
        timers.current.hide = undefined;
        revealed.value = false;
      }, HIDE_DELAY);
    }
  };

  const onScroll = () => {
    selectionMenu.value = null;
    if (!fullscreen.value) return;
    scrolling.value = true;
    clearTimeout(timers.current.scroll);
    timers.current.scroll = setTimeout(() => (scrolling.value = false), 900);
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
      if (!view || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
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
        if (moreOpen.value) {
          moreOpen.value = false;
          chromeRef.current?.querySelector<HTMLElement>('.more > button')?.focus();
          return handled();
        }
        if (tool.value !== 'none' || selectionMenu.value) {
          setHighlighter(false);
          selectionMenu.value = null;
          return handled();
        }
        if (findOpen.value) return handled(), hideFind();
        if ((e.target as HTMLElement).closest('.toolbar, .panel')) {
          return handled(), containerRef.current?.focus({ preventScroll: true });
        }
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

  const reveal = (n: Note) => {
    activeNote.value = n.id;
    viewRef.current?.reveal(n);
    viewRef.current?.flash(n.id);
  };

  // Placed once it can be measured, so that it never runs off the page area.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const at = selectionMenu.value;
    if (!menu || !at) return;
    const area = menu.parentElement!;
    const above = at.above - menu.offsetHeight - 6;
    menu.style.left = `${Math.max(4, Math.min(at.x, area.clientWidth - menu.offsetWidth - 4))}px`;
    // Above the line, or below it when there is no room.
    menu.style.top = `${Math.max(4, Math.min(above >= 4 ? above : at.below + 6, area.clientHeight - menu.offsetHeight - 4))}px`;
  }, [selectionMenu.value]);

  const preset = ZOOMS.some(([v]) => v === scaleOf(doc)) ? scaleOf(doc) : 'custom';

  return (
    <div class={`reader mode-${doc.viewMode}${fullscreen.value ? ' is-fullscreen' : ''}`} onPointerMove={onPointerMove}>
      <div ref={chromeRef} class={`toolbar${revealed.value || moreOpen.value ? ' revealed' : ''}`} role="toolbar" aria-label="Document">
        <button aria-label="Open" title="Open a PDF" onClick={openFromDialog}>
          <Icon name="open" />
        </button>
        <span class="title" title={doc.path}>
          {doc.name}
          {doc.dirty && (
            <span class="dirty" title="Not yet written into the PDF">
              {' '}●<span class="visually-hidden">Unsaved changes</span>
            </span>
          )}
        </span>

        <span class="group">
          <button aria-label="Previous page" title="Previous page" onClick={() => viewRef.current?.turn(-1)}>
            <Icon name="previous" />
          </button>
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
          <button aria-label="Next page" title="Next page" onClick={() => viewRef.current?.turn(1)}>
            <Icon name="next" />
          </button>
        </span>

        <span class="group">
          <button aria-label="Zoom out" title="Zoom out (Ctrl −)" onClick={() => viewRef.current?.zoom(-1)}>
            <Icon name="zoomOut" />
          </button>
          <select aria-label="Zoom level" value={preset} onChange={(e) => setScale(e.currentTarget.value)}>
            {preset === 'custom' && <option value="custom">{Math.round(zoom.value * 100)}%</option>}
            {ZOOMS.map(([value, label]) => (
              <option value={value}>{label}</option>
            ))}
          </select>
          <button aria-label="Zoom in" title="Zoom in (Ctrl +)" onClick={() => viewRef.current?.zoom(1)}>
            <Icon name="zoomIn" />
          </button>
        </span>

        <span class="group" role="group" aria-label="View mode">
          <button aria-label="Single" title="One page at a time across" aria-pressed={doc.viewMode === 'reader'} onClick={() => updateDoc({ viewMode: 'reader' })}>
            <Icon name="single" />
          </button>
          <button aria-label="Book" title="Two pages, like a book" aria-pressed={doc.viewMode === 'book'} onClick={() => updateDoc({ viewMode: 'book' })}>
            <Icon name="book" />
          </button>
        </span>

        <span class="group">
          <button aria-label="Highlight" title="Highlight (H)" disabled={!open.ready} aria-pressed={tool.value === 'highlight'} onPointerDown={(e) => e.preventDefault()} onClick={toggleHighlightTool}>
            <Icon name="highlight" />
          </button>
          <Swatches disabled={!open.ready} onPick={pickPen} pressed={(c) => tool.value === 'highlight' && color.value === c} />
        </span>
        <span class="group">
          {(['notes', 'comments'] as const).map((id) => (
            <PanelButton key={id} id={id} />
          ))}
        </span>

        <span class="group">
          <button
            class={doc.dirty ? 'primary' : ''}
            aria-label={saving.value ? 'Saving…' : 'Save'}
            title="Save into the PDF (Ctrl+S)"
            disabled={saving.value || !open.ready}
            onClick={() => void save()}
          >
            <Icon name="save" />
          </button>
          <button aria-label="Find" title="Find (Ctrl+F)" onClick={showFind}>
            <Icon name="find" />
          </button>
          <button
            aria-label={fullscreen.value ? 'Exit full screen' : 'Full screen'}
            title={fullscreen.value ? 'Exit full screen (F11)' : 'Full screen (F11)'}
            aria-pressed={fullscreen.value}
            onClick={() => void setFullscreen(!fullscreen.value)}
          >
            <Icon name={fullscreen.value ? 'windowed' : 'full'} />
          </button>
          <MoreMenu open={moreOpen}>
            <button disabled={!open.ready} aria-pressed={tool.value === 'comment'} onClick={() => (tool.value = tool.value === 'comment' ? 'none' : 'comment')}>
              Place comment
            </button>
            {doc.viewMode === 'reader' && (
              <button
                aria-pressed={doc.pageFlow === 'continuous'}
                onClick={() => updateDoc({ pageFlow: doc.pageFlow === 'continuous' ? 'single' : 'continuous' })}
              >
                Scroll continuously
              </button>
            )}
            <button disabled={saving.value || !open.ready} onClick={() => void saveAs()}>Save as…</button>
            <button onClick={() => void printDocument()}>Print…</button>
          </MoreMenu>
        </span>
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

      {fullscreen.value && nearTop.value && !revealed.value && <div class="edge-cue" aria-hidden="true" />}

      <div class="stage">
        <div class={`viewport tool-${tool.value}`}>
          <div ref={containerRef} class="viewer-container" onClick={onPageClick} onPointerUp={onSelectionEnd} onKeyUp={(e) => e.shiftKey && onSelectionEnd()} onScroll={onScroll} tabIndex={0} aria-label={`Pages of ${doc.name}`} role="region">
            <div class="pdfViewer" />
          </div>
          {selectionMenu.value && (
            <div
              ref={menuRef}
              class="selection-menu"
              role="toolbar"
              aria-label="Selected text"
              onPointerDown={(e) => e.preventDefault()}
            >
              <Swatches
                pressed={(c) => color.value === c}
                onPick={(c) => {
                  setColor(c);
                  markSelection('highlight');
                }}
              />
              <button onClick={() => markSelection('quote')}>Quote to note</button>
              <button onClick={() => markSelection('comment')}>Comment on selection</button>
            </div>
          )}
          {tool.value === 'comment' && <p class="tool-hint" role="status">Click on a page to place the comment.</p>}
          {!open.ready && (
            <div class="status-pill" role="status">
              {open.failed ? (
                <>
                  Couldn’t load notes and highlights.
                  <button onClick={() => void openInReader(doc.path)}>Retry</button>
                </>
              ) : (
                'Loading notes & highlights…'
              )}
            </div>
          )}
          {fullscreen.value && tool.value === 'highlight' && !pillDismissed.value && (
            <div class="pen-pill">
              <span class="dot" style={{ backgroundColor: color.value }} />
              Highlighter on · Esc to stop
              <button aria-label="Dismiss highlighter reminder" onClick={() => (pillDismissed.value = true)}>×</button>
            </div>
          )}
          {fullscreen.value && scrolling.value && (
            <div class="page-pill" aria-hidden="true">{page.value} / {pdf.numPages}</div>
          )}
        </div>
        {panel.value === 'notes' && <NotesPanel ready={open.ready} onReveal={reveal} onQuote={quoteSelection} onPage={(n) => viewRef.current?.goToPage(n)} />}
        {panel.value === 'comments' && <CommentsPanel ready={open.ready} onReveal={reveal} onCommentHere={() => void commentHere()} />}
      </div>
    </div>
  );
}
