// The PDFs open in the reader. Only the one in front is loaded; the others are
// just a name and a path, and are read again when switched to. Nothing here is
// kept after the app closes.
import { effect, signal } from '@preact/signals';
import { docByPath } from '../db/db';
import { fileName } from '../platform';
import { choose } from '../ui/dialog';
import { flushPad } from './notes';
import { closeDocument, forgetPassword, openDocument, session, updateDoc } from './session';

export interface Tab {
  path: string;
  name: string;
  /** Has notes or highlights not yet written into the file. */
  dirty: boolean;
}

export const tabs = signal<Tab[]>([]);
/** The tab being switched to, until its document is shown. */
export const switching = signal<string | null>(null);

/** Closed tabs, newest first; tabs closed together are one entry. Survives a restart. */
const CLOSED = 'closed-tabs';
const MAX_CLOSED = 20;
function storedClosed(): string[][] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? '[]');
    if (!Array.isArray(found)) return [];
    return found.filter((g) => Array.isArray(g) && g.length && g.every((p) => typeof p === 'string')).slice(0, MAX_CLOSED);
  } catch {
    return [];
  }
}
export const closed = signal(storedClosed());

function setClosed(groups: string[][]) {
  closed.value = groups.filter((g) => g.length).slice(0, MAX_CLOSED);
  localStorage.setItem(CLOSED, JSON.stringify(closed.value));
}

/** Takes files out of the list: reopened, or removed from the library. */
export const forgetClosed = (paths: string[]) => setClosed(closed.peek().map((g) => g.filter((p) => !paths.includes(p))));

const rememberClosed = (paths: string[]) => {
  forgetClosed(paths);
  setClosed([paths, ...closed.peek()]);
};

/** Brings back what was closed last, or the file asked for. */
export async function reopenTab(path?: string) {
  const paths = path ? [path] : closed.peek()[0];
  if (!paths?.length) return;
  forgetClosed(paths);
  addTabs(paths);
  await activate(paths[0]);
}

export const activePath = () => switching.value ?? session.value?.doc.path;

const patch = (path: string, change: Partial<Tab>) => {
  const old = tabs.peek().find((t) => t.path === path);
  if (!old || Object.entries(change).every(([key, value]) => old[key as keyof Tab] === value)) return;
  tabs.value = tabs.peek().map((t) => (t === old ? { ...t, ...change } : t));
};

// The open document's tab follows its unsaved state.
effect(() => {
  const open = session.value;
  if (open) patch(open.doc.path, { dirty: open.doc.dirty && !open.encrypted });
});

/** Adds tabs for files that have none yet, without loading them. */
export function addTabs(paths: string[]) {
  if (closed.peek().some((g) => g.some((p) => paths.includes(p)))) forgetClosed(paths);
  for (const path of paths) {
    if (tabs.peek().some((t) => t.path === path)) continue;
    tabs.value = [...tabs.peek(), { path, name: fileName(path), dirty: false }];
    // Work left unsaved earlier shows before the tab is visited.
    void docByPath(path).then((doc) => doc?.dirty && patch(path, { dirty: true }));
  }
}

let latest = 0;

/** Shows a file in its tab. False if it could not be shown or something newer was asked for. */
export async function activate(path: string, page?: number) {
  addTabs([path]);
  const request = ++latest;
  switching.value = path;
  const shown = await openDocument(path);
  if (request !== latest) return false;
  switching.value = null;
  // A failed retry leaves the pages on screen, so their tab stays too.
  if (!shown) {
    if (session.peek()?.doc.path !== path) dropTab(path);
  }
  // The reader starts at the last page read, so that is how to send it somewhere.
  else if (page) updateDoc({ lastPage: page });
  return shown;
}

/** Removes a tab whose document is gone, without asking anything. */
export function dropTab(path: string) {
  forgetPassword(path);
  tabs.value = tabs.peek().filter((t) => t.path !== path);
}

/** The document now lives in another file: "Save as", or found after a move. */
export function renameTab(from: string, to: string) {
  if (from === to || !tabs.peek().some((t) => t.path === from)) return;
  forgetPassword(from);
  tabs.value = tabs.peek().flatMap((t) => (t.path === to ? [] : t.path === from ? [{ ...t, path: to, name: fileName(to) }] : [t]));
}

/** Closes a tab, first asking about work not yet written into its file. */
export async function closeTab(path: string) {
  await flushPad();
  const tab = tabs.peek().find((t) => t.path === path);
  if (!tab) return;
  if (tab.dirty) {
    const picked = await choose(
      `${tab.name} has notes or highlights that are not yet written into the PDF. They stay in the app either way.`,
      [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Close without saving', value: 'close' },
        { label: 'Save and close', value: 'save', primary: true },
      ],
    );
    if (picked === 'save') {
      if (!(await activate(path))) return;
      const { save, saving } = await import('./save');
      if (saving.value || !(await save())) return;
      // Saving may have moved the document to another file.
      path = session.value?.doc.path ?? path;
    } else if (picked !== 'close') return;
  }
  const index = tabs.peek().findIndex((t) => t.path === path);
  if (index < 0) return;
  const front = activePath() === path;
  dropTab(path);
  rememberClosed([path]);
  if (!front) return;
  latest++;
  switching.value = null;
  await closeDocument();
  // The neighbour takes its place.
  const next = tabs.peek()[Math.min(index, tabs.peek().length - 1)];
  if (next) await activate(next.path);
}

/** Closes every tab, first asking once about all unsaved work. */
export async function closeAllTabs() {
  const { mayClose } = await import('./save');
  if (!(await mayClose())) return;
  const paths = tabs.peek().map((t) => t.path);
  if (!paths.length) return;
  latest++;
  switching.value = null;
  for (const path of paths) dropTab(path);
  rememberClosed(paths);
  await closeDocument();
}

/** The next or previous tab, going round at the ends. */
export function stepTab(by: 1 | -1) {
  const list = tabs.peek();
  if (!list.length) return;
  const at = list.findIndex((t) => t.path === activePath());
  const next = list[(at + by + list.length) % list.length];
  if (next.path !== activePath()) void activate(next.path);
}
