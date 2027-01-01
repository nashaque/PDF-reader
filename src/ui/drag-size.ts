// Sizes the user can drag or nudge with the arrow keys, remembered between runs.
import { signal } from '@preact/signals';

export function rememberedSize(key: string, initial: number, min: number, max: number) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  const stored = Number(localStorage.getItem(key));
  const size = signal(stored ? clamp(stored) : initial);
  const set = (n: number) => {
    size.value = clamp(n);
    localStorage.setItem(key, String(size.value));
  };

  /** Props for a separator that grows the size along `axis`, or against it when `sign` is -1. */
  const handle = (axis: 'x' | 'y', sign: 1 | -1, label: string) => ({
    role: 'separator' as const,
    tabIndex: 0,
    'aria-label': label,
    'aria-orientation': axis === 'x' ? ('vertical' as const) : ('horizontal' as const),
    'aria-valuenow': size.value,
    'aria-valuemin': min,
    'aria-valuemax': max,
    onPointerDown: (e: PointerEvent) => {
      e.preventDefault();
      const target = e.currentTarget as HTMLElement;
      const from = axis === 'x' ? e.clientX : e.clientY;
      const start = size.value;
      target.setPointerCapture(e.pointerId);
      const move = (m: PointerEvent) => set(start + sign * ((axis === 'x' ? m.clientX : m.clientY) - from));
      target.addEventListener('pointermove', move);
      target.addEventListener('lostpointercapture', () => target.removeEventListener('pointermove', move), { once: true });
    },
    onKeyDown: (e: KeyboardEvent) => {
      const [less, more] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (e.key !== less && e.key !== more) return;
      e.preventDefault();
      e.stopPropagation();
      set(size.value + sign * (e.key === more ? 20 : -20));
    },
  });
  return { size, handle };
}
