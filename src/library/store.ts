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
  setDocCategory,
  type Category,
} from '../db/db';
import { pdfTask } from '../pdf-write/client';
import { fileName, platform } from '../platform';
import { confirmAction } from '../ui/dialog';
import { summarize, withDescendants, type Entry } from './filter';
import { joined, NO_DETAILS, type Details, type Field } from './metadata';

export const entries = signal<Entry[]>([]);
export const categories = signal<Category[]>([]);
export const status = signal('');

const missing = new Set<string>();

/** Asks the disk which files are gone, a few at a time. */
async function checkFiles() {
  const docs = await listDocs();
  missing.clear();
  for (let i = 0; i < docs.length; i += 20) {
    await Promise.all(
      docs.slice(i, i + 20).map(async (doc) => {
        // An error is not proof that a file is gone.
        if ((await platform.statFile(doc.path).catch(() => true)) === null) missing.add(doc.id);
      }),
    );
  }
}

export async function refresh() {
  const [docs, notes, cats] = await Promise.all([listDocs(), allNotes(), listCategories()]);
  categories.value = cats;
  entries.value = summarize(docs, notes, missing);
}

/** Shows what is stored at once, then marks missing files. */
export async function load() {
  // Search must see what was just typed.
  await (await import('../reader/notes')).flushPad();
  await refresh();
  await checkFiles();
  await refresh();
}

/** Picks up highlights and comments already inside a newly added file. */
async function importNotes(id: string, path: string) {
  try {
    const report = await pdfTask('readAnnotations', await platform.readFile(path));
    const doc = await getDoc(id);
    // Leave it alone if it has been opened in the meantime.
    if (doc && !doc.openedAt) {
      await replaceNotes(id, report.notes);
      await patchDoc(id, { pad: report.pad });
    }
  } catch {
    // Unreadable or protected files are still listed.
  }
}

let adding: Promise<unknown> = Promise.resolve();

/** One batch at a time, so two drops cannot both insert the same path. */
export const addFiles = (paths: string[], categoryId?: string) => inTurn(() => addBatch(paths, categoryId));

/** Runs work that adds documents after any that is still going on. */
export function inTurn<T>(work: () => Promise<T>) {
  const run = adding.then(work);
  adding = run.catch(() => {});
  return run;
}

async function addBatch(paths: string[], categoryId?: string) {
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
  const summaryText = status.value;
  for (const [i, [id, path]] of added.entries()) {
    status.value = `Reading notes ${i + 1} of ${added.length}…`;
    await importNotes(id, path);
  }
  status.value = summaryText;
  if (added.length) await refresh();
}

/** Only what was changed is written: the rest may have been filled in meanwhile. */
export async function saveDetails(id: string, changed: Partial<Details>) {
  await patchDoc(id, (doc) => ({
    details: { ...NO_DETAILS, ...doc.details, ...changed },
    typed: [...new Set([...(doc.typed ?? []), ...(Object.keys(changed) as Field[])])],
  }));
  await refresh();
}

/** True while details are being looked for; setting it to false stops that. */
export const filling = signal(false);

/** Reads the details of every document not looked at yet, one at a time. */
export async function fillDetails() {
  if (filling.value) return;
  filling.value = true;
  const waiting = (await listDocs()).filter((d) => !d.looked && !missing.has(d.id));
  let done = 0;
  try {
    const [{ FileSource, loadPdf }, { learn }] = await Promise.all([import('../reader/pdfjs'), import('./metadata')]);
    for (const doc of waiting) {
      if (!filling.value) break;
      status.value = `Reading details ${done + 1} of ${waiting.length}…`;
      try {
        const stamp = await platform.statFile(doc.path);
        if (!stamp) continue;
        const source = new FileSource(stamp.size, (offset, length) => platform.readRange(doc.path, offset, length));
        const { pdf } = await loadPdf(source, undefined, true);
        try {
          await learn(pdf, doc.id);
        } finally {
          await pdf.loadingTask.destroy();
        }
      } catch {
        // Protected or damaged: not tried again, but still editable by hand.
        await patchDoc(doc.id, { looked: true });
      }
      if (++done % 20 === 0) await refresh();
    }
  } finally {
    filling.value = false;
    await refresh();
    status.value = `Read the details of ${done} ${done === 1 ? 'document' : 'documents'}.`;
  }
}

export async function tag(docId: string, categoryId: string, on: boolean) {
  await setDocCategory(docId, categoryId, on);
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
  const entry = entries.value.find((e) => e.doc.id === docId);
  if (!entry) return;
  const { highlight, comment, quote } = entry.counts;
  const count = highlight + comment + quote;
  const written = count > 0 || !!entry.doc.pad;
  const warning = entry.doc.dirty
    ? ` Its notes that were never saved into the PDF will be permanently lost.`
    : written
      ? ' Notes saved in the PDF stay there; any kept only in this app are lost.'
      : '';
  if ((written || entry.doc.dirty) && !(await confirmAction(`Remove ${entry.doc.name} from the library?${warning}`, 'Remove'))) return;
  const { closeDocument, session } = await import('../reader/session');
  const { dropTab, forgetClosed } = await import('../reader/tabs');
  if (session.value?.doc.id === docId) await closeDocument();
  dropTab(entry.doc.path);
  forgetClosed([entry.doc.path]);
  await removeDoc(docId);
  missing.delete(docId);
  await refresh();
}

/** Points a record at the file's new location, keeping notes and categories. */
export async function relocate(docId: string) {
  const [path] = await platform.pickPdfs(false);
  const doc = await getDoc(docId);
  if (!path || !doc) return;
  const other = await docByPath(path);
  if (other && other.id !== docId && (other.openedAt || other.dirty)) {
    status.value = 'That file is already in the library.';
    return;
  }
  const { loadPdf, fingerprintOf } = await import('../reader/pdfjs');
  let fingerprint: string;
  try {
    const { pdf } = await loadPdf(await platform.readFile(path));
    fingerprint = fingerprintOf(pdf);
    await pdf.loadingTask.destroy();
  } catch {
    status.value = 'That file could not be read.';
    return;
  }
  if (fingerprint !== doc.fingerprint) {
    const ok = await confirmAction(
      `${fileName(path)} could not be confirmed to be the same document as ${doc.name}. Attach its notes and categories to this file?`,
      'Use this file',
    );
    if (!ok) return;
  }
  const categoryIds = [...new Set([...doc.categoryIds, ...(other?.categoryIds ?? [])])];
  // A copy added before being located was never opened, so only its details are its own.
  const copy = other && other.id !== docId ? other : undefined;
  if (copy) await removeDoc(copy.id);
  await patchDoc(docId, (now) => ({ ...(copy && joined(now, copy)), path, name: fileName(path), categoryIds }));
  const { renameTab } = await import('../reader/tabs');
  renameTab(doc.path, path);
  missing.delete(docId);
  await refresh();
}
