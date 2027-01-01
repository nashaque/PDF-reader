import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import { effect, signal, useComputed, useSignal, type Signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Swatches } from '../notes/shared';
import { MoreMenu } from '../ui/menu';
import { showToast } from '../ui/toast';
import { fullscreen, openFiles, openInReader, setFullscreen } from '../app';
import { CommentsPanel } from '../notes/CommentsPanel';
import { NotesPanel } from '../notes/NotesPanel';
import { platform } from '../platform';
import { activeNote, addNote, color, COLORS, insertQuote, notes, pad, panel, setColor } from './notes';
import { printDocument } from './print';
import { save, saveAs, saving } from './save';
import { alertUser } from '../ui/dialog';
import type { DocRecord, PageFlow, ViewMode } from '../db/db';
import type { Pinch } from '../platform';
import type { Note } from '../pdf-write/types';
import { loading, pageDrawn, remember, session, updateDoc, type Session } from './session';
import { ask, askEnabled, askSite, setAskEnabled, SITES, type Site } from './ask';
import { sidebar, toggleSidebar } from './sidebar-state';
import { TabBar, useTabKeys } from './TabBar';
import { closed, reopenTab, tabs } from './tabs';
import { PdfView } from './view';

const page = signal(1);
const zoom = signal(1);
/** The zoom level as stored: a preset name or a number. */
const zoomSetting = signal('auto');
const matches = signal({ current: 0, total: 0, notFound: false });
/** What a click or selection on the page does. */
const tool = signal<'none' | 'highlight' | 'comment'>('none');
/** The top bar, which is out of sight in full screen until asked for. */
const revealed = signal(false);

/** Height of the strip at the top of the screen that brings the bar back. */
const TOP_ZONE = 10;
const HIDE_DELAY = 250;
/** Room for the longest list of the selected-text actions. */
const LIST_HEIGHT = 130;
/** And for the list of colors, which can be wider than the bar. */
const LIST_WIDTH = 200;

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
  await openFiles(await platform.pickPdfs(true));
}

const ZOOMS = [
  ['auto', 'Auto'],
  ['page-width', 'Page width'],
  ['page-fit', 'Fit to screen'],
  ['0.75', '75%'],
  ['1', '100%'],
  ['1.25', '125%'],
  ['1.5', '150%'],
  ['2', '200%'],
  ['3', '300%'],
];

export default function Reader() {
  const open = session.value;
  useTabKeys();
  // Leaving the reader leaves full screen; switching tabs does not.
  useEffect(
    () => () => {
      if (fullscreen.value) void setFullscreen(false);
    },
    [],
  );
  return (
    <>
      {!fullscreen.value && <TabBar />}
      {open ? (
        <DocumentView key={open.doc.id} open={open} />
      ) : (
        <div class="empty">
          <p>{loading.value ? 'Opening…' : tabs.value.length ? 'Choose a tab, or open another PDF.' : 'No document is open.'}</p>
          <button class="primary" onClick={openFromDialog}>Open a PDF</button>
          {closed.value.length > 0 && (
            <button onClick={() => void reopenTab()}>
              {closed.value[0].length > 1 ? `Reopen ${closed.value[0].length} closed tabs` : 'Reopen closed tab'}
            </button>
          )}
          <p class="hint">You can also drop a PDF onto the window.</p>
        </div>
      )}
    </>
  );
}

/** The usual signs: folder, page, open book, marker, floppy disk and so on. */
const ICONS = {
  quote: 'M10 7H5v5h5V7zM10 12c0 3-1.5 4.5-4 5M19 7h-5v5h5V7zM19 12c0 3-1.5 4.5-4 5',
  ask: 'M11 4l1.8 4.7 4.7 1.8-4.7 1.8L11 17l-1.8-4.7-4.7-1.8 4.7-1.8zM18.5 15v5M16 17.5h5',
  open: 'M3 6h6l2 2h10v11H3z',
  previous: 'M14 6l-6 6 6 6',
  next: 'M10 6l6 6-6 6',
  zoomOut: 'M5 12h14',
  zoomIn: 'M5 12h14M12 5v14',
  sidebar: 'M3 4h18v16H3zM9 4v16M5 8h2M5 12h2',
  reader: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  grid: 'M4 3h7v8H4zM13 3h7v8h-7zM4 13h7v8H4zM13 13h7v8h-7z',
  book: 'M12 6c-2-1.5-5-2-9-1.5v14c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5v-14c-4-.5-7 0-9 1.5zM12 6v14',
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

// Each layout has its own zoom.
const scaleOf = (doc: DocRecord) =>
  doc.viewMode === 'book' ? (doc.bookScale ?? 'page-fit') : doc.viewMode === 'grid' ? (doc.gridScale ?? '0.5') : doc.scale;
const scalePatch = (scale: string) => {
  const mode = session.value?.doc.viewMode;
  return mode === 'book' ? { bookScale: scale } : mode === 'grid' ? { gridScale: scale } : { scale };
};
/** Two pages turn like a book unless asked to scroll; many pages always scroll. */
const flowOf = (doc: DocRecord): PageFlow =>
  doc.viewMode === 'book' ? (doc.bookFlow ?? 'single') : doc.viewMode === 'grid' ? 'continuous' : doc.pageFlow;

// Whatever changes while reading lives in these small components, so that only
// they are redrawn, not the whole toolbar and page area.
type ViewRef = { readonly current: PdfView | null };

function PageNav({ view, pages }: { view: ViewRef; pages: number }) {
  return (
    <span class="group">
      <button aria-label="Previous page" title="Previous page" onClick={() => view.current?.turn(-1)}>
        <Icon name="previous" />
      </button>
      <input
        class="page-input"
        type="number"
        min={1}
        max={pages}
        aria-label={`Page number, of ${pages}`}
        value={page.value}
        onChange={(e) => view.current?.goToPage(Number(e.currentTarget.value))}
      />
      <span aria-hidden="true">/ {pages}</span>
      <button aria-label="Next page" title="Next page" onClick={() => view.current?.turn(1)}>
        <Icon name="next" />
      </button>
    </span>
  );
}

function ZoomControl({ view, onScale }: { view: ViewRef; onScale: (scale: string) => void }) {
  const preset = ZOOMS.some(([v]) => v === zoomSetting.value) ? zoomSetting.value : 'custom';
  return (
    <span class="group">
      <button aria-label="Zoom out" title="Zoom out (Ctrl −)" onClick={() => view.current?.zoom(-1)}>
        <Icon name="zoomOut" />
      </button>
      <select aria-label="Zoom level" value={preset} onChange={(e) => onScale(e.currentTarget.value)}>
        {preset === 'custom' && <option value="custom">{Math.round(zoom.value * 100)}%</option>}
        {ZOOMS.map(([value, label]) => (
          <option value={value}>{label}</option>
        ))}
      </select>
      <button aria-label="Zoom in" title="Zoom in (Ctrl +)" onClick={() => view.current?.zoom(1)}>
        <Icon name="zoomIn" />
      </button>
    </span>
  );
}

const LAYOUTS: [ViewMode, string][] = [
  ['reader', 'One page'],
  ['book', 'Two pages'],
  ['grid', 'Multiple pages'],
];

function ViewMenu({ doc, onScale }: { doc: DocRecord; onScale: (scale: string) => void }) {
  const open = useSignal(false);
  const flow = flowOf(doc);
  const setFlow = (to: PageFlow) => updateDoc(doc.viewMode === 'book' ? { bookFlow: to } : { pageFlow: to });
  return (
    <MoreMenu open={open} label="Page view" face={<Icon name={doc.viewMode} />}>
      <span class="menu-title">Layout</span>
      {LAYOUTS.map(([id, label]) => (
        <button key={id} aria-pressed={doc.viewMode === id} onClick={() => updateDoc({ viewMode: id })}>
          <Icon name={id} /> {label}
        </button>
      ))}
      <span class="menu-title">Scrolling</span>
      <button aria-pressed={flow === 'continuous'} disabled={doc.viewMode === 'grid'} onClick={() => setFlow('continuous')}>Continuous</button>
      <button aria-pressed={flow === 'single'} disabled={doc.viewMode === 'grid'} onClick={() => setFlow('single')}>One page at a time</button>
      <span class="menu-title">Size</span>
      <button aria-pressed={zoomSetting.value === 'page-fit'} onClick={() => onScale('page-fit')}>
        <Icon name="full" /> Fit to screen <kbd>Ctrl+9</kbd>
      </button>
    </MoreMenu>
  );
}

function FindBar({ view, query, onClose }: { view: ViewRef; query: Signal<string>; onClose: () => void }) {
  return (
    <form
      class="findbar"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        view.current?.find(query.value, true);
      }}
    >
      <input
        id="find-input"
        type="search"
        aria-label="Find in document"
        value={query.value}
        onInput={(e) => {
          query.value = e.currentTarget.value;
          view.current?.find(query.value);
        }}
      />
      <button type="button" aria-label="Previous match" onClick={() => view.current?.find(query.value, true, true)}>↑</button>
      <button type="submit" aria-label="Next match">↓</button>
      <span role="status">
        {!query.value ? '' : matches.value.total ? `${matches.value.current} of ${matches.value.total}` : matches.value.notFound ? 'No matches' : ''}
      </span>
      <button type="button" aria-label="Close find" onClick={onClose}>×</button>
    </form>
  );
}

function SelectionMenu({ onMark, onAsk }: { onMark: (kind: 'highlight' | 'quote' | 'comment') => void; onAsk: (site: Site) => void }) {
  const others = useSignal(false);
  const colors = useSignal(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const at = selectionMenu.value;

  // Placed once it can be measured, so that it never runs off the page area.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !at) return;
    const area = menu.parentElement!;
    const place = () => {
      const above = at.above - menu.offsetHeight - 6;
      menu.style.left = `${Math.max(4, Math.min(at.x, area.clientWidth - Math.max(menu.offsetWidth, LIST_WIDTH) - 4))}px`;
      // Above the line, or below it when there is no room.
      const top = Math.max(4, Math.min(above >= 4 ? above : at.below + 6, area.clientHeight - menu.offsetHeight - 4));
      menu.style.top = `${top}px`;
      // Its lists open upwards when there is no room below.
      menu.classList.toggle('up', top + menu.offsetHeight + LIST_HEIGHT > area.clientHeight);
    };
    place();
    // Opening a panel makes the page area narrower.
    const observer = new ResizeObserver(place);
    observer.observe(area);
    return () => observer.disconnect();
  }, [at, askEnabled.value, askSite.value]);
  // An open list belongs to one selection.
  useEffect(() => void (others.value = colors.value = false), [at]);

  if (!at) return null;
  const askLabel = `Ask ${SITES.find(([id]) => id === askSite.value)![1]}`;
  return (
    <div ref={menuRef} class="selection-menu" role="toolbar" aria-label="Selected text" onPointerDown={(e) => e.preventDefault()}>
      <span class="group">
        <button
          class="swatch"
          style={{ backgroundColor: color.value }}
          aria-label={`Highlight in ${COLORS.find(([value]) => value === color.value)?.[1].toLowerCase() ?? 'this color'}`}
          title="Highlight (H)"
          onClick={() => onMark('highlight')}
        />
        <MoreMenu open={colors} label="Other colors" face="▾">
          <Swatches
            pressed={(c) => color.value === c}
            onPick={(c) => {
              setColor(c);
              onMark('highlight');
            }}
          />
        </MoreMenu>
      </span>
      <button aria-label="Quote to note" title="Quote to note (Q)" onClick={() => onMark('quote')}>
        <Icon name="quote" />
      </button>
      <button aria-label="Comment on selection" title="Comment on selection" onClick={() => onMark('comment')}>
        <Icon name="comments" />
      </button>
      {askEnabled.value && (
        <span class="group">
          <button aria-label={askLabel} title={`${askLabel} (opens in your browser)`} onClick={() => onAsk(askSite.value)}>
            <Icon name="ask" />
          </button>
          <MoreMenu open={others} label="Ask another" face="▾">
            {SITES.map(([id, name]) => (
              <button key={id} onClick={() => onAsk(id)}>Ask {name}</button>
            ))}
          </MoreMenu>
        </span>
      )}
    </div>
  );
}

function EdgeCue({ nearTop }: { nearTop: Signal<boolean> }) {
  return nearTop.value && !revealed.value ? <div class="edge-cue" aria-hidden="true" /> : null;
}

/** The reminders that float over the page in full screen. */
function FullscreenPills({ pages, scrolling, dismissed }: { pages: number; scrolling: Signal<boolean>; dismissed: Signal<boolean> }) {
  return (
    <>
      {tool.value === 'highlight' && !dismissed.value && (
        <div class="pen-pill">
          <span class="dot" style={{ backgroundColor: color.value }} />
          Highlighter on · Esc to stop
          <button aria-label="Dismiss highlighter reminder" onClick={() => (dismissed.value = true)}>×</button>
        </div>
      )}
      {scrolling.value && <div class="page-pill" aria-hidden="true">{page.value} / {pages}</div>}
    </>
  );
}

let Side: typeof import('./Sidebar').default | undefined;
/** The left panel's code, fetched the first time it is opened. */
function useSideComponent() {
  const ready = useSignal(!!Side);
  const open = !!sidebar.value;
  useEffect(() => {
    if (open && !Side) void import('./Sidebar').then((m) => ((Side = m.default), (ready.value = true)));
  }, [open]);
  return open && ready.value ? Side : undefined;
}

function DocumentView({ open }: { open: Session }) {
  const { doc, pdf } = open;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<PdfView | null>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const findOpen = useSignal(false);
  const moreOpen = useSignal(false);
  const Side = useSideComponent();
  const nearTop = useSignal(false);
  const pillDismissed = useSignal(false);
  const scrolling = useSignal(false);
  const timers = useRef<{ hide?: ReturnType<typeof setTimeout>; scroll?: ReturnType<typeof setTimeout> }>({});
  const query = useSignal('');

  useEffect(() => {
    const view = new PdfView(
      containerRef.current!,
      pdf,
      { viewMode: doc.viewMode, pageFlow: flowOf(doc), scale: scaleOf(doc), page: doc.lastPage },
      {
        onReady: () => {
          // So that the keyboard scrolls the pages, unless it is in use already:
          // taking it away would close an open menu or interrupt typing.
          if (document.activeElement?.closest('input, textarea, select, [contenteditable], dialog, .more:has(.menu)')) return;
          containerRef.current?.focus({ preventScroll: true });
        },
        onDrawn: pageDrawn,
        onPage: (n) => {
          page.value = n;
          remember({ lastPage: n });
        },
        onScale: (scale, preset) => {
          zoom.value = scale;
          zoomSetting.value = preset && Number.isNaN(Number(preset)) ? preset : String(scale);
          remember(scalePatch(zoomSetting.value));
        },
        onFindResult: (current, total, notFound) => (matches.value = { current, total, notFound }),
      },
    );
    viewRef.current = view;
    page.value = doc.lastPage;
    view.onSelectNote = showNote;
    const stopDrawing = effect(() => view.setNotes(notes.value, activeNote.value));
    tool.value = highlighterOn() ? 'highlight' : 'none';
    const onPinch = (e: Event) => {
      const { factor, x, y } = (e as CustomEvent<Pinch>).detail;
      if (containerRef.current?.contains(document.elementFromPoint(x, y))) view.zoomBy(factor, x, y);
    };
    window.addEventListener('pinch', onPinch);
    return () => {
      window.removeEventListener('pinch', onPinch);
      stopDrawing();
      selectionMenu.value = null;
      viewRef.current = null;
      view.destroy();
    };
  }, [pdf]);

  useEffect(() => {
    // Each view mode has its own zoom.
    zoomSetting.value = scaleOf(doc);
    viewRef.current?.update({ viewMode: doc.viewMode, pageFlow: flowOf(doc), scale: scaleOf(doc) });
  }, [doc.viewMode, flowOf(doc)]);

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

  const askAbout = (site: Site) => {
    const text = (viewRef.current?.selection() ?? []).map((part) => part.text).join(' ');
    selectionMenu.value = null;
    void ask(site, text);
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
    zoomSetting.value = scale;
    remember(scalePatch(scale));
    viewRef.current?.update({ scale });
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
      if (mod && e.key === '9') return handled(), setScale('page-fit');
      if (e.key === 'F4' && !e.altKey && !mod) return handled(), void toggleSidebar();
      if (e.key === 'F11') return handled(), void setFullscreen(!fullscreen.value);
      if (e.key === 'Escape') {
        if (tool.value !== 'none' || selectionMenu.value) {
          setHighlighter(false);
          selectionMenu.value = null;
          return handled();
        }
        if (findOpen.value) return handled(), hideFind();
        if ((e.target as HTMLElement).closest('.toolbar, .panel, .side-panel')) {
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

  const toolbarClass = useComputed(() => `toolbar${revealed.value || moreOpen.value ? ' revealed' : ''}`);

  return (
    <div class={`reader mode-${doc.viewMode}${fullscreen.value ? ' is-fullscreen' : ''}`} onPointerMove={fullscreen.value ? onPointerMove : undefined}>
      <div ref={chromeRef} class={toolbarClass} role="toolbar" aria-label="Document">
        <button aria-label="Side panel" title="Pages and contents (F4)" aria-pressed={!!sidebar.value} onClick={toggleSidebar}>
          <Icon name="sidebar" />
        </button>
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

        <PageNav view={viewRef} pages={pdf.numPages} />
        <ZoomControl view={viewRef} onScale={setScale} />

        <ViewMenu doc={doc} onScale={setScale} />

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
            <button disabled={saving.value || !open.ready} onClick={() => void saveAs()}>Save as…</button>
            <button onClick={() => void printDocument()}>Print…</button>
            <button aria-pressed={askEnabled.value} onClick={() => setAskEnabled(!askEnabled.value)}>Offer Ask on selected text</button>
          </MoreMenu>
        </span>
      </div>

      {findOpen.value && <FindBar view={viewRef} query={query} onClose={hideFind} />}

      {fullscreen.value && <EdgeCue nearTop={nearTop} />}

      <div class="stage">
        {Side && <Side pdf={pdf} view={viewRef} page={page} />}
        <div class={`viewport tool-${tool.value}`}>
          <div ref={containerRef} class="viewer-container" onClick={onPageClick} onPointerUp={onSelectionEnd} onKeyUp={(e) => e.shiftKey && onSelectionEnd()} onScroll={onScroll} tabIndex={0} aria-label={`Pages of ${doc.name}`} role="region">
            <div class="pdfViewer" />
          </div>
          <SelectionMenu onMark={markSelection} onAsk={askAbout} />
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
          {fullscreen.value && <FullscreenPills pages={pdf.numPages} scrolling={scrolling} dismissed={pillDismissed} />}
        </div>
        {panel.value === 'notes' && <NotesPanel ready={open.ready} onReveal={reveal} onQuote={quoteSelection} onPage={(n) => viewRef.current?.goToPage(n)} />}
        {panel.value === 'comments' && <CommentsPanel ready={open.ready} onReveal={reveal} onCommentHere={() => void commentHere()} />}
      </div>
    </div>
  );
}
