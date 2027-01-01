// Pure logic for the library: category trees, note counts, search and sort.
import type { Category, DocRecord, StoredNote } from '../db/db';

export interface Counts {
  highlight: number;
  comment: number;
  quote: number;
}

export interface Entry {
  doc: DocRecord;
  counts: Counts;
  /** Lower-cased text of the document's notes, for search. */
  noteText: string;
  missing: boolean;
}

export type Show = 'all' | 'annotated' | 'commented' | 'unsaved' | 'missing';
export type Sort = 'recent' | 'name' | 'added' | 'author' | 'year';

/** A category id, or one of the two built-in views. */
export type Selection = 'all' | 'uncategorized' | string;

export interface Node extends Category {
  depth: number;
}

/** Categories in display order: each followed by its children. */
export function tree(categories: Category[]): Node[] {
  const sorted = [...categories].sort((a, b) => a.name.localeCompare(b.name));
  const known = new Set(categories.map((c) => c.id));
  const out: Node[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const c of sorted) {
      const parent = c.parentId && known.has(c.parentId) ? c.parentId : null;
      if (parent !== parentId) continue;
      out.push({ ...c, depth });
      visit(c.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

/** The category and everything nested inside it. */
export function withDescendants(categories: Category[], id: string): Set<string> {
  const found = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parentId && found.has(c.parentId) && !found.has(c.id)) {
        found.add(c.id);
        grew = true;
      }
    }
  }
  return found;
}

export function summarize(docs: DocRecord[], notes: StoredNote[], missing: Set<string>): Entry[] {
  const byDoc = new Map<string, StoredNote[]>();
  for (const note of notes) {
    const list = byDoc.get(note.docId);
    if (list) list.push(note);
    else byDoc.set(note.docId, [note]);
  }
  return docs.map((doc) => {
    const own = byDoc.get(doc.id) ?? [];
    const counts = { highlight: 0, comment: 0, quote: 0 };
    for (const note of own) counts[note.kind]++;
    return {
      doc,
      counts,
      noteText: [doc.pad ?? '', ...own.map((n) => `${n.quote} ${n.body}`)].join(' ').toLowerCase(),
      missing: missing.has(doc.id),
    };
  });
}

export interface Query {
  text: string;
  selection: Selection;
  show: Show;
  sort: Sort;
  /** Only documents with this tag; empty for all. */
  tag?: string;
}

/** Every tag in use, in alphabetical order. */
export const allTags = (entries: Entry[]) =>
  [...new Set(entries.flatMap((e) => e.doc.details?.tags ?? []))].sort((a, b) => a.localeCompare(b));

export function filterEntries(entries: Entry[], categories: Category[], query: Query): Entry[] {
  const known = new Set(categories.map((c) => c.id));
  const inside =
    query.selection === 'all' || query.selection === 'uncategorized'
      ? null
      : withDescendants(categories, query.selection);
  const words = query.text.toLowerCase().split(/\s+/).filter(Boolean);
  const names = new Map(categories.map((c) => [c.id, c.name.toLowerCase()]));

  const matches = ({ doc, counts, noteText, missing }: Entry) => {
    const hasNotes = !!doc.pad?.trim() || counts.highlight + counts.comment + counts.quote > 0;
    if (inside && !doc.categoryIds.some((id) => inside.has(id))) return false;
    if (query.selection === 'uncategorized' && doc.categoryIds.some((id) => known.has(id))) return false;
    if (query.show === 'annotated' && !hasNotes) return false;
    if (query.show === 'commented' && counts.comment === 0) return false;
    if (query.show === 'unsaved' && !doc.dirty) return false;
    if (query.show === 'missing' && !missing) return false;
    if (query.tag && !doc.details?.tags.includes(query.tag)) return false;
    const about = doc.details ? `${doc.details.title} ${doc.details.authors} ${doc.details.year} ${doc.details.journal} ${doc.details.doi} ${doc.details.tags.join(' ')}` : '';
    const haystack = `${doc.name} ${doc.path} ${about} ${doc.categoryIds.map((id) => names.get(id) ?? '').join(' ')}`.toLowerCase();
    return words.every((w) => haystack.includes(w) || noteText.includes(w));
  };

  /** What the list shows at the top of each entry. */
  const heading = (e: Entry) => e.doc.details?.title || e.doc.name;
  const byName = (a: Entry, b: Entry) =>
    heading(a).localeCompare(heading(b), undefined, { numeric: true }) || a.doc.name.localeCompare(b.doc.name, undefined, { numeric: true });
  /** Those without an author or a year go last. */
  const without = (x?: string, y?: string) => Number(!x) - Number(!y);
  const compare: Record<Sort, (a: Entry, b: Entry) => number> = {
    author: (a, b) => without(a.doc.details?.authors, b.doc.details?.authors) || (a.doc.details?.authors ?? '').localeCompare(b.doc.details?.authors ?? '') || byName(a, b),
    year: (a, b) => without(a.doc.details?.year, b.doc.details?.year) || (b.doc.details?.year ?? '').localeCompare(a.doc.details?.year ?? '') || byName(a, b),
    recent: (a, b) => (b.doc.openedAt || b.doc.addedAt) - (a.doc.openedAt || a.doc.addedAt),
    added: (a, b) => b.doc.addedAt - a.doc.addedAt,
    name: byName,
  };
  return entries.filter(matches).sort(compare[query.sort]);
}
