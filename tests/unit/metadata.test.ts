import { describe, expect, it } from 'vitest';
import { newDoc } from '../../src/db/db';
import { detailsFrom, findDoi, joined, merged, NO_DETAILS } from '../../src/library/metadata';

describe('details of a PDF', () => {
  it('takes them from the file and its first page', () => {
    const found = detailsFrom({
      info: { Title: ' On Lazy\u0000 Dogs ', Author: 'Ada Fox', CreationDate: 'D:20210304000000Z', Keywords: 'dogs, foxes; dogs' },
      xmp: { get: (name) => (name === 'prism:publicationname' ? 'J. Dogs' : null) },
      firstPage: 'See https://doi.org/10.1234/dogs.2021.7. Received',
    });
    expect(found).toEqual({ title: 'On Lazy Dogs', authors: 'Ada Fox', year: '2021', journal: 'J. Dogs', doi: '10.1234/dogs.2021.7', tags: ['dogs', 'foxes'] });
  });
  it('ignores titles that programs make up, and anything that is not text', () => {
    expect(detailsFrom({ info: { Title: 'Microsoft Word - draft3.doc', Author: 7, CreationDate: 'D:2020' }, firstPage: '' })).toEqual(NO_DETAILS);
  });
  it('ends a DOI where it ends', () => {
    expect(findDoi('(doi:10.1000/182)')).toBe('10.1000/182');
    expect(findDoi('10.1016/S0140-6736(20)30183-5, and')).toBe('10.1016/S0140-6736(20)30183-5');
    expect(findDoi('version 10.2 / 3')).toBe('');
  });
  it('never overwrites what was typed', () => {
    const doc = { details: { ...NO_DETAILS, title: 'Mine', authors: 'Guess' }, typed: ['title' as const] };
    const found = { ...NO_DETAILS, title: 'Theirs', authors: 'Right', year: '2020' };
    expect(merged(doc, found)).toMatchObject({ title: 'Mine', authors: 'Guess', year: '2020' });
    expect(merged(doc, found, true)).toMatchObject({ title: 'Mine', authors: 'Right', year: '2020' });
  });
  it('joins two records of one file without losing what was typed on either', () => {
    const a = { ...newDoc('/a', 'a'), details: { ...NO_DETAILS, title: 'A', year: '2001' }, typed: ['title' as const] };
    const b = { ...newDoc('/b', 'b'), details: { ...NO_DETAILS, title: 'B', year: '2002', doi: '10.1000/1' }, typed: ['title' as const, 'year' as const], zotero: 'K' };
    expect(joined(a, b)).toMatchObject({ details: { title: 'A', year: '2002', doi: '10.1000/1' }, typed: ['title', 'year'], zotero: 'K' });
  });
});
