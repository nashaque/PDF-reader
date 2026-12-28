import { signal } from '@preact/signals';
import {
  allNotes,
  deleteCategories,
  docByPath,
  getDoc,
  listCategories,
  listDocs,
  newDoc,
  patchDoc,
  putCategory,
  putDoc,
  removeDoc,
  replaceNotes,
  type Category,
} from '../db/db';
import { pdfTask } from '../pdf-write/client';
import { fileName, platform } from '../platform';
import { summarize, withDescendants, type Entry } from './filter';

export const entries = signal<Entry[]>([]);
export const categories = signal<Category[]>([]);
export const status = signal('');

export async function refresh() {
  const [docs, notes, cats] = await Promise.all([listDocs(), allNotes(), listCategories()]);
  const missing = new Set<string>();
  await Promise.all(
    docs.map(async (doc) => {
      // An error is not proof that a file is gone.
      if ((await platform.statFile(doc.path).catch(() => true)) === null) missing.add(doc.id);
    }),
  );
  categories.value = cats;
  entries.value = summarize(docs, notes, missing);
}

/** Picks up highlights and comments already inside a newly added file. */
async function importNotes(id: string, path: string) {
  try {
    const report = await pdfTask('readAnnotations', await platform.readFile(path));
    const doc = await getDoc(id);
    // Leave it alone if it has been opened in the meantime.
    if (doc && !doc.openedAt) await replaceNotes(id, report.notes);
  } catch {
    // Unreadable or protected files are still listed.
  }
}

export async function addFiles(paths: string[], categoryId?: string) {
  const added: [string, string][] = [];
  for (const path of paths) {
    const existing = await docByPath(path);
    if (existing) {
      if (categoryId) await tag(existing.id, categoryId, true);
      continue;
    }
    const doc = { ...newDoc(path, fileName(path)), categoryIds: categoryId ? [categoryId] : [] };
    await putDoc(doc);
    added.push([doc.id, path]);
  }
  await refresh();
  if (!paths.length) return;
  status.value = `Added ${added.length} ${added.length === 1 ? 'document' : 'documents'}.`;
  for (const [id, path] of added) await importNotes(id, path);
  if (added.length) await refresh();
}

export async function tag(docId: string, categoryId: string, on: boolean) {
  const doc = await getDoc(docId);
  if (!doc) return;
  const ids = new Set(doc.categoryIds);
  if (on) ids.add(categoryId);
  else ids.delete(categoryId);
  await patchDoc(docId, { categoryIds: [...ids] });
  await refresh();
}

export async function createCategory(name: string, parentId: string | null) {
  await putCategory({ id: crypto.randomUUID(), name, parentId });
  await refresh();
}

export async function updateCategory(id: string, change: Partial<Category>) {
  const current = categories.value.find((c) => c.id === id);
  if (!current) return;
  // A category cannot be moved inside itself.
  if (change.parentId && withDescendants(categories.value, id).has(change.parentId)) return;
  await putCategory({ ...current, ...change });
  await refresh();
}

export async function deleteCategory(id: string) {
  await deleteCategories([...withDescendants(categories.value, id)]);
  await refresh();
}

export async function forget(docId: string) {
  await removeDoc(docId);
  await refresh();
}

/** Points a record at the file's new location, keeping notes and categories. */
export async function relocate(docId: string) {
  const [path] = await platform.pickPdfs(false);
  if (!path) return;
  const other = await docByPath(path);
  if (other && other.id !== docId) {
    status.value = 'That file is already in the library.';
    return;
  }
  await patchDoc(docId, { path, name: fileName(path) });
  await refresh();
}
