// Small promise-based modal dialogs. Native window.confirm/prompt are not
// reliable inside system webviews.
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

interface Request {
  message: string;
  buttons: { label: string; value: string; primary?: boolean }[];
  input?: { value: string; type: 'text' | 'password' };
  resolve: (result: { button: string; input: string } | null) => void;
}

const current = signal<Request | null>(null);
const queue: Request[] = [];

function show(request: Omit<Request, 'resolve'>) {
  return new Promise<{ button: string; input: string } | null>((resolve) => {
    const full = { ...request, resolve };
    if (current.value) queue.push(full);
    else current.value = full;
  });
}

export async function choose(message: string, buttons: Request['buttons']) {
  return (await show({ message, buttons }))?.button ?? null;
}

export async function confirmAction(message: string, label: string) {
  const picked = await choose(message, [
    { label: 'Cancel', value: 'no' },
    { label, value: 'yes', primary: true },
  ]);
  return picked === 'yes';
}

export async function alertUser(message: string) {
  await choose(message, [{ label: 'OK', value: 'ok', primary: true }]);
}

export async function promptText(message: string, value = '', type: 'text' | 'password' = 'text') {
  const result = await show({
    message,
    input: { value, type },
    buttons: [
      { label: 'Cancel', value: 'no' },
      { label: 'OK', value: 'yes', primary: true },
    ],
  });
  return result?.button === 'yes' ? result.input : null;
}

export function DialogHost() {
  const ref = useRef<HTMLDialogElement>(null);
  const request = current.value;

  useEffect(() => {
    const dialog = ref.current;
    if (request && dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('input, button.primary')?.focus();
    }
  }, [request]);

  if (!request) return null;

  const finish = (button: string | null) => {
    const input = ref.current?.querySelector('input')?.value ?? '';
    ref.current?.close();
    current.value = queue.shift() ?? null;
    request.resolve(button === null ? null : { button, input });
  };

  return (
    <dialog
      ref={ref}
      class="modal"
      aria-labelledby="dialog-message"
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          finish(request.buttons.find((b) => b.primary)?.value ?? null);
        }}
      >
        <p id="dialog-message">{request.message}</p>
        {request.input && (
          <input type={request.input.type as 'password'} defaultValue={request.input.value} aria-labelledby="dialog-message" />
        )}
        <div class="modal-buttons">
          {request.buttons.map((b) => (
            <button type={b.primary ? 'submit' : 'button'} class={b.primary ? 'primary' : ''} onClick={b.primary ? undefined : () => finish(b.value)}>
              {b.label}
            </button>
          ))}
        </div>
      </form>
    </dialog>
  );
}
