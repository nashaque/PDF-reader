import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { FileStamp } from '../platform';
import type { Note } from '../pdf-write/types';
import type { Details, Field } from '../library/metadata';

/** One page across, two like a book, or as many as fit. */
export type ViewMode = 'reader' | 'book' | 'grid';
export type PageFlow = 'continuous' | 'single';

export interface DocRecord {
  id: string;
  path: string;
  name: string;
  fingerprint: string;
  addedAt: number;
  openedAt: number;
  categoryIds: string[];
  viewMode: ViewMode;
  pageFlow: PageFlow;
  scale: string;
  /** Two pages turn one spread at a time unless asked to scroll. */
  bookFlow?: PageFlow;
  bookScale?: string;
  gridScale?: string;
  lastPage: number;
  /** Free writing about the document. */
  pad?: string;
  padUpdatedAt?: number;
  /** True while notes differ from what is written in the file. */
  dirty: boolean;
  /** The file as last read or written by the app. */
  stamp: FileStamp | null;
  /** Title, authors and so on. */
  details?: Details;
  /** Set once the file itself has been searched for them. */
  looked?: boolean;
  /** Details the user wrote, which nothing overwrites. */
  typed?: Field[];
  /** Its key in Zotero, and the categories an import has already put it in. */
  zotero?: string;
  zoteroPlaced?: string[];
}

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  /** The Zotero collection it came from. */
  zotero?: string;
}

export type StoredNote = Note & { docId: string };

interface Schema extends DBSchema {
  docs: { key: string; value: DocRecord; indexes: { path: string; fingerprint: string } };
  notes: { key: [string, string]; value: StoredNote; indexes: { docId: string } };
  categories: { key: string; value: Category };
}

let pending: Promise<IDBPDatabase<Schema>> | undefined;

function db() {
  // The name predates "Fast Reader"; changing it would orphan existing libraries.
  return (pending ??= openDB<Schema>('pdf-reader', 1, {
    upgrade(database) {
      const docs = database.createObjectStore('docs', { keyPath: 'id' });
      docs.createIndex('path', 'path', { unique: true });
      docs.createIndex('fingerprint', 'fingerprint');
      // Keyed per document: copies of a PDF carry the same note ids.
      database.createObjectStore('notes', { keyPath: ['docId', 'id'] }).createIndex('docId', 'docId');
      database.createObjectStore('categories', { keyPath: 'id' });
    },
  }));
}

export const newDoc = (path: string, name: string): DocRecord => ({
  id: crypto.randomUUID(),
  path,
  name,
  fingerprint: '',
  addedAt: Date.now(),
  openedAt: 0,
  categoryIds: [],
  viewMode: 'reader',
  pageFlow: 'continuous',
  scale: 'auto',
  lastPage: 1,
  dirty: false,
  stamp: null,
});

export const listDocs = async () => (await db()).getAll('docs');
export const getDoc = async (id: string) => (await db()).get('docs', id);
export const docByPath = async (path: string) => (await db()).getFromIndex('docs', 'path', path);
export const docsByFingerprint = async (fp: string) => (await db()).getAllFromIndex('docs', 'fingerprint', fp);
export const putDoc = async (doc: DocRecord) => void (await (await db()).put('docs', doc));

/** Changes some fields without overwriting concurrent changes to others. */
export async function patchDoc(id: string, patch: Partial<DocRecord> | ((current: DocRecord) => Partial<DocRecord>)) {
  const tx = (await db()).transaction('docs', 'readwrite');
  const current = await tx.store.get(id);
  if (current) await tx.store.put({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) });
  await tx.done;
}

/** Adds or removes one tag in a single transaction. */
export async function setDocCategory(docId: string, categoryId: string, on: boolean) {
  const tx = (await db()).transaction('docs', 'readwrite');
  const doc = await tx.store.get(docId);
  if (doc) {
    const ids = new Set(doc.categoryIds);
    if (on) ids.add(categoryId);
    else ids.delete(categoryId);
    await tx.store.put({ ...doc, categoryIds: [...ids] });
  }
  await tx.done;
}

/** Removes a document from the library. The PDF file itself is not touched. */
export async function removeDoc(id: string) {
  const tx = (await db()).transaction(['docs', 'notes'], 'readwrite');
  await tx.objectStore('docs').delete(id);
  const notes = tx.objectStore('notes');
  for (const key of await notes.index('docId').getAllKeys(id)) await notes.delete(key);
  await tx.done;
}

export const notesFor = async (docId: string) => (await db()).getAllFromIndex('notes', 'docId', docId);
export const allNotes = async () => (await db()).getAll('notes');
export const putNote = async (note: StoredNote) => void (await (await db()).put('notes', note));
export const deleteNote = async (docId: string, id: string) => (await db()).delete('notes', [docId, id]);

export async function replaceNotes(docId: string, next: Note[]) {
  const tx = (await db()).transaction('notes', 'readwrite');
  for (const key of await tx.store.index('docId').getAllKeys(docId)) await tx.store.delete(key);
  for (const note of next) await tx.store.put({ ...note, docId });
  await tx.done;
}

/** Notes and pad change together, so a crash cannot keep one and lose the other. */
export async function storeNotes(docId: string, next: Note[], pad: string) {
  const tx = (await db()).transaction(['notes', 'docs'], 'readwrite');
  const notes = tx.objectStore('notes');
  for (const key of await notes.index('docId').getAllKeys(docId)) await notes.delete(key);
  for (const note of next) await notes.put({ ...note, docId });
  const doc = await tx.objectStore('docs').get(docId);
  if (doc) await tx.objectStore('docs').put({ ...doc, pad });
  await tx.done;
}

export const listCategories = async () => (await db()).getAll('categories');
export const putCategory = async (c: Category) => void (await (await db()).put('categories', c));

/** Deletes categories and untags them from every document. */
export async function deleteCategories(ids: string[]) {
  const gone = new Set(ids);
  const tx = (await db()).transaction(['categories', 'docs'], 'readwrite');
  for (const id of ids) await tx.objectStore('categories').delete(id);
  for (const doc of await tx.objectStore('docs').getAll()) {
    const kept = doc.categoryIds.filter((c) => !gone.has(c));
    if (kept.length !== doc.categoryIds.length) await tx.objectStore('docs').put({ ...doc, categoryIds: kept });
  }
  await tx.done;
}
