import { describe, expect, it } from 'vitest';
import { newDoc, type Category, type StoredNote } from '../../src/db/db';
import { filterEntries, summarize, tree, withDescendants, type Query } from '../../src/library/filter';

const categories: Category[] = [
  { id: 'w', name: 'Work', parentId: null },
  { id: 'r', name: 'Reports', parentId: 'w' },
  { id: 'h', name: 'Home', parentId: null },
];
const docs = [
  { ...newDoc('/a/alpha.pdf', 'alpha.pdf'), id: '1', categoryIds: ['r'], addedAt: 1 },
  { ...newDoc('/a/beta.pdf', 'beta.pdf'), id: '2', categoryIds: ['h'], addedAt: 2 },
  { ...newDoc('/a/gamma.pdf', 'gamma.pdf'), id: '3', addedAt: 3, dirty: true },
];
const notes = [{ docId: '2', kind: 'comment', quote: '', body: 'Invoice total' }] as StoredNote[];
const entries = summarize(docs, notes, new Set(['1']));
const names = (query: Partial<Query>) =>
  filterEntries(entries, categories, { text: '', selection: 'all', show: 'all', sort: 'name', ...query }).map(
    (e) => e.doc.name,
  );

describe('library filtering', () => {
  it('nests categories under their parents', () => {
    expect(tree(categories).map((c) => [c.name, c.depth])).toEqual([['Home', 0], ['Work', 0], ['Reports', 1]]);
    expect([...withDescendants(categories, 'w')].sort()).toEqual(['r', 'w']);
  });
  it('includes subcategories when a parent is selected', () => {
    expect(names({ selection: 'w' })).toEqual(['alpha.pdf']);
    expect(names({ selection: 'uncategorized' })).toEqual(['gamma.pdf']);
  });
  it('searches names, category names and note text', () => {
    expect(names({ text: 'invoice' })).toEqual(['beta.pdf']);
    expect(names({ text: 'reports alpha' })).toEqual(['alpha.pdf']);
  });
  it('filters by state and sorts', () => {
    expect(names({ show: 'commented' })).toEqual(['beta.pdf']);
    expect(names({ show: 'unsaved' })).toEqual(['gamma.pdf']);
    expect(names({ show: 'missing' })).toEqual(['alpha.pdf']);
    expect(names({ sort: 'added' })).toEqual(['gamma.pdf', 'beta.pdf', 'alpha.pdf']);
  });
});
