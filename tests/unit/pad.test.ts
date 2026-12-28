import { describe, expect, it } from 'vitest';
import type { Note } from '../../src/pdf-write/types';
import { citationAt, citedPages, insertBlock, migrateNotes, quoteBlock } from '../../src/reader/pad';

const note = (change: Partial<Note>): Note => ({
  id: 'a', kind: 'highlight', page: 1, rects: [[0, 0, 10, 10]], color: '#ffd54a',
  quote: '', body: '', createdAt: 0, updatedAt: 0, ...change,
});

describe('the writing pad', () => {
  it('puts a quote on its own line where the cursor is', () => {
    expect(insertBlock('', 'Q').text).toBe('Q\n');
    expect(insertBlock('one', 'Q').text).toBe('one\nQ\n');
    expect(insertBlock('one\ntwo', 'Q', 4)).toEqual({ text: 'one\nQ\ntwo', cursor: 6 });
  });
  it('takes over text that earlier versions kept on quotes and highlights', () => {
    const moved = migrateNotes(
      [
        note({ id: 'b', page: 2, kind: 'quote', quote: 'later', body: 'why' }),
        note({ id: 'a', body: 'on a highlight', quote: 'first' }),
        note({ id: 'c', kind: 'comment', body: 'stays' }),
        note({ id: 'd', quote: 'plain' }),
      ],
      'mine',
    );
    expect(moved.pad).toBe(`mine\n${quoteBlock('first', 1)}\non a highlight\n${quoteBlock('later', 2)}\nwhy\n`);
    expect(moved.notes.map((n) => [n.id, n.kind, n.body])).toEqual([
      ['b', 'highlight', ''], ['a', 'highlight', ''], ['c', 'comment', 'stays'], ['d', 'highlight', ''],
    ]);
    // Running it again changes nothing.
    expect(migrateNotes(moved.notes, moved.pad).moved).toBe(false);
  });
});

describe('citations', () => {
  it('finds the pages referred to, and the one under the caret', () => {
    const text = 'see (p. 12) and (p. 3), again (p. 12)';
    expect(citedPages(text)).toEqual([3, 12]);
    expect(citationAt(text, 6)).toBe(12);
    expect(citationAt(text, 0)).toBeUndefined();
  });
});
