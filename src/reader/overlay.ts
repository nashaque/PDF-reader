// Draws notes over rendered pages. Positions are percentages of the page, so
// zooming needs no recalculation.
import type { Note } from '../pdf-write/types';

export interface PageViewLike {
  id: number;
  div: HTMLDivElement;
  viewport: {
    width: number;
    height: number;
    convertToViewportPoint(x: number, y: number): number[];
    convertToPdfPoint(x: number, y: number): number[];
  };
}

export function drawNotes(pageView: PageViewLike, notes: Note[], active: string | null, onSelect: (id: string) => void) {
  const old = pageView.div.querySelector(':scope > .pdfr-layer');
  const focused = old?.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.note : undefined;
  old?.remove();
  const mine = notes.filter((n) => n.page === pageView.id);
  if (!mine.length) return;
  const { viewport } = pageView;
  const layer = document.createElement('div');
  layer.className = 'pdfr-layer';
  for (const note of mine) {
    for (const rect of note.rects) {
      const [ax, ay] = viewport.convertToViewportPoint(rect[0], rect[1]);
      const [bx, by] = viewport.convertToViewportPoint(rect[2], rect[3]);
      const comment = note.kind === 'comment';
      const el = document.createElement(comment ? 'button' : 'div');
      el.className = `${comment ? 'pin' : 'mark'}${note.id === active ? ' active' : ''}`;
      el.dataset.note = note.id;
      el.style.left = `${(Math.min(ax, bx) / viewport.width) * 100}%`;
      el.style.top = `${(Math.min(ay, by) / viewport.height) * 100}%`;
      el.style.backgroundColor = note.color;
      if (comment) {
        el.textContent = '✎';
        el.setAttribute('aria-label', `Comment on page ${note.page}: ${note.body || 'empty'}`);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelect(note.id);
        });
      } else {
        el.style.width = `${(Math.abs(bx - ax) / viewport.width) * 100}%`;
        el.style.height = `${(Math.abs(by - ay) / viewport.height) * 100}%`;
      }
      layer.append(el);
    }
  }
  pageView.div.append(layer);
  if (focused) layer.querySelector<HTMLElement>(`[data-note="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
