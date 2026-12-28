// Pointer-based drag and drop. HTML5 drag and drop does not work in Tauri on
// Windows while native file dropping is enabled.
import { signal } from '@preact/signals';

export const dragging = signal<{ label: string; x: number; y: number; over: string | null } | null>(null);

export function startDrag(event: PointerEvent, label: string, drop: (target: string) => void) {
  if (event.button !== 0 || event.pointerType === 'touch') return;
  // Category names are buttons that can also be dragged.
  const control = (event.target as Element).closest('button, input, summary, label, a, select');
  if (control && !control.classList.contains('category-name')) return;
  const start = { x: event.clientX, y: event.clientY };
  const controller = new AbortController();
  const { signal: abort } = controller;

  const targetAt = (e: PointerEvent) =>
    document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null;
  const stop = () => {
    controller.abort();
    dragging.value = null;
  };

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!dragging.value && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      dragging.value = { label, x: e.clientX, y: e.clientY, over: targetAt(e) };
    },
    { signal: abort },
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      const target = dragging.value ? targetAt(e) : null;
      stop();
      if (target !== null) drop(target);
    },
    { signal: abort },
  );
  window.addEventListener('pointercancel', stop, { signal: abort });
  window.addEventListener('keydown', (e) => e.key === 'Escape' && stop(), { signal: abort });
}

/** Follows the pointer. A separate component so only it redraws while dragging. */
export function DragLabel() {
  const drag = dragging.value;
  if (!drag) return null;
  return (
    <div class="drag-label" style={{ left: `${drag.x + 12}px`, top: `${drag.y + 12}px` }}>
      {drag.label}
    </div>
  );
}
