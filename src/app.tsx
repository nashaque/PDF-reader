import { signal } from '@preact/signals';
import { lazy } from './ui/lazy';
import { platform } from './platform';
import { DialogHost } from './ui/dialog';
import { ToastHost } from './ui/toast';

export type Route = 'library' | 'notes' | 'reader' | 'tools';
export const route = signal<Route>('library');

const Library = lazy(() => import('./library/Library'));
const AllNotes = lazy(() => import('./notes/AllNotes'));
const Reader = lazy(() => import('./reader/Reader'));
const Tools = lazy(() => import('./tools/Tools'));

export const fullscreen = signal(false);

export async function setFullscreen(on: boolean) {
  fullscreen.value = on;
  await platform.setFullscreen(on);
}

export async function openInReader(path: string, page?: number) {
  const { openDocument, updateDoc } = await import('./reader/session');
  if (!(await openDocument(path))) return;
  // The reader starts at the last page read, so that is how to send it somewhere.
  if (page) updateDoc({ lastPage: page });
  route.value = 'reader';
}

const TABS: [Route, string][] = [
  ['library', 'Library'],
  ['notes', 'All notes'],
  ['reader', 'Reader'],
  ['tools', 'Tools'],
];

export function App() {
  const current = route.value;
  return (
    <>
      {!fullscreen.value && (
        <nav class="tabs" aria-label="Sections">
          {TABS.map(([id, label]) => (
            <button aria-current={current === id ? 'page' : undefined} onClick={() => (route.value = id)}>
              {label}
            </button>
          ))}
        </nav>
      )}
      <main>
          {current === 'library' && <Library />}
          {current === 'notes' && <AllNotes />}
          {current === 'reader' && <Reader />}
          {current === 'tools' && <Tools />}
      </main>
      <DialogHost />
      <ToastHost />
    </>
  );
}
