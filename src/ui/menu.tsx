import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** A "⋯" button, or one with another face, that shows the less-used actions. Choosing one closes it. */
export function MoreMenu({ open, label = 'More actions', face, children }: { open: Signal<boolean>; label?: string; face?: ComponentChildren; children: ComponentChildren }) {
  const ref = useRef<HTMLSpanElement>(null);
  const button = () => ref.current!.querySelector('button')!;

  // A layout effect, so that Esc works from the moment the menu is on screen.
  useLayoutEffect(() => {
    if (!open.value) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) open.value = false;
    };
    // Esc closes the menu before it does anything else, wherever the focus is.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      open.value = false;
      button().focus();
    };
    document.addEventListener('keydown', escape, true);
    // Pressing elsewhere or tabbing away closes it.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open.value]);

  return (
    <span class="more" ref={ref}>
      <button aria-label={label} title={label} aria-expanded={open.value} onClick={() => (open.value = !open.value)}>
        {face ?? (
          <svg class="icon dots" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h.01M12 12h.01M19 12h.01" />
          </svg>
        )}
      </button>
      {open.value && (
        <div
          class="menu"
          onClick={(e) => {
            if (!(e.target as Element).closest('button')) return;
            // The chosen item is about to disappear; keep the keyboard nearby. The
            // whole bar may be gone already, when the choice finished its work.
            const had = ref.current?.contains(document.activeElement);
            open.value = false;
            if (had) button().focus();
          }}
        >
          {children}
        </div>
      )}
    </span>
  );
}
