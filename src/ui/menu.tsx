import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

/** A "⋯" button that shows the less-used actions. Choosing one closes it. */
export function MoreMenu({ open, children }: { open: Signal<boolean>; children: ComponentChildren }) {
  const ref = useRef<HTMLSpanElement>(null);
  const button = () => ref.current!.querySelector('button')!;

  useEffect(() => {
    if (!open.value) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) open.value = false;
    };
    // Pressing elsewhere or tabbing away closes it.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open.value]);

  return (
    <span class="more" ref={ref}>
      <button aria-label="More actions" title="More actions" aria-expanded={open.value} onClick={() => (open.value = !open.value)}>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h.01M12 12h.01M19 12h.01" />
        </svg>
      </button>
      {open.value && (
        <div
          class="menu"
          onClick={(e) => {
            if (!(e.target as Element).closest('button')) return;
            // The chosen item is about to disappear; keep the keyboard nearby.
            const had = ref.current!.contains(document.activeElement);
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
