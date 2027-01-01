// Takes over the Zotero app's library: its PDFs, their details and its
// collections. Run again, it updates what is there and keeps the user's edits.
import { docByPath, getDoc, listCategories, listDocs, newDoc, patchDoc, putCategory, putDoc, type DocRecord } from '../db/db';
import { fileName, platform, type ZoteroLibrary } from '../platform';
import { alertUser } from '../ui/dialog';
import { merged } from './metadata';
import { inTurn, refresh, status } from './store';

/** One category for each collection, found again by its key after renaming. */
async function categoriesFor(collections: ZoteroLibrary['collections']) {
  const ids = new Map((await listCategories()).flatMap((c) => (c.zotero ? [[c.zotero, c.id] as const] : [])));
  const fresh = collections.filter((c) => c.name && !ids.has(c.key));
  for (const c of fresh) ids.set(c.key, crypto.randomUUID());
  for (const c of fresh) {
    await putCategory({ id: ids.get(c.key)!, name: c.name, parentId: (c.parent && ids.get(c.parent)) || null, zotero: c.key });
  }
  return ids;
}

let running = false;

export async function importZotero() {
  if (running) return;
  running = true;
  try {
    await inTurn(run);
  } catch (error) {
    status.value = '';
    await refresh();
    await alertUser(error instanceof Error ? error.message : String(error));
  } finally {
    running = false;
  }
}

async function run() {
  status.value = 'Reading the Zotero library…';
  const library = await platform.zotero();
  const categories = await categoriesFor(library.collections);
  const known = new Map((await listDocs()).flatMap((d) => (d.zotero ? [[d.zotero, d.id] as const] : [])));
  let added = 0;
  for (const [i, item] of library.items.entries()) {
    if (i % 50 === 0) status.value = `Importing ${i + 1} of ${library.items.length}…`;
    const wanted = item.collections.flatMap((key) => categories.get(key) ?? []);
    const change = (doc: DocRecord): Partial<DocRecord> => ({
      path: item.path,
      name: fileName(item.path),
      zotero: item.key,
      details: merged(doc, { title: item.title, authors: item.authors, year: item.year, journal: item.journal, doi: item.doi, tags: item.tags }, true),
      // A category taken off by hand does not come back.
      categoryIds: [...new Set([...doc.categoryIds, ...wanted.filter((id) => !doc.zoteroPlaced?.includes(id))])],
      zoteroPlaced: [...new Set([...(doc.zoteroPlaced ?? []), ...wanted])],
    });
    const before = (await docByPath(item.path)) ?? (known.has(item.key) ? await getDoc(known.get(item.key)!) : undefined);
    if (before) {
      await patchDoc(before.id, change);
      if (before.path !== item.path) (await import('../reader/tabs')).renameTab(before.path, item.path);
    } else {
      const doc = newDoc(item.path, fileName(item.path));
      await putDoc({ ...doc, ...change(doc) });
      added++;
    }
  }
  await refresh();
  const updated = library.items.length - added;
  status.value =
    `Zotero: ${added} added, ${updated} updated.` +
    (library.absent ? ` ${library.absent} of its PDFs are not on this computer.` : '');
}
