// A short, non-blocking message, optionally with one action such as Undo.
import { signal } from '@preact/signals';

interface Toast {
  message: string;
  action?: { label: string; run: () => void };
}

const current = signal<Toast | null>(null);
let timer: ReturnType<typeof setTimeout>;

export function showToast(toast: Toast, ms = 5000) {
  clearTimeout(timer);
  current.value = toast;
  timer = setTimeout(dismissToast, ms);
}

export function dismissToast() {
  current.value = null;
}

export function ToastHost() {
  const toast = current.value;
  return (
    <div class="toast-host" role="status">
      {toast && (
        <div class="toast">
          {toast.message}
          {toast.action && (
            <button
              onClick={() => {
                toast.action!.run();
                dismissToast();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
