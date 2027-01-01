// What a PDF says about itself: title, authors, year and so on. Nothing is
// looked up online.
import { getDoc, patchDoc, type DocRecord } from '../db/db';
import type { PDFDocumentProxy } from '../reader/pdfjs';

export interface Details {
  title: string;
  authors: string;
  year: string;
  journal: string;
  doi: string;
  tags: string[];
}
export type Field = keyof Details;
export const FIELDS: Field[] = ['title', 'authors', 'year', 'journal', 'doi', 'tags'];
export const NO_DETAILS: Details = { title: '', authors: '', year: '', journal: '', doi: '', tags: [] };

/** File contents are untrusted: keep them short and on one line. */
const clean = (value: unknown, longest = 500) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, longest) : '';

/** Titles that programs fill in by themselves say nothing. */
const JUNK = /^(untitled|title|document\d*|microsoft (word|powerpoint|excel)\b.*|.*\.(docx?|pdf|tex|dvi|indd|pptx?|rtf|qxd))$/i;

export const splitTags = (text: string) => [...new Set(text.split(/[,;]/).map((t) => clean(t, 60)).filter(Boolean))].slice(0, 30);

const DOI = /\b10\.\d{4,9}\/[^\s"<>]{1,200}/;
export function findDoi(text: string) {
  const found = DOI.exec(text)?.[0].replace(/[.,;:'”’]+$/, '') ?? '';
  // A closing bracket belongs to the sentence unless it was opened in the DOI.
  return /[)\]]$/.test(found) && !/[([]/.test(found) ? found.slice(0, -1) : found;
}

interface About {
  info: Record<string, unknown>;
  /** The XMP record, if the file has one. */
  xmp?: { get(name: string): unknown } | null;
  firstPage: string;
}

export function detailsFrom({ info, xmp, firstPage }: About): Details {
  const more = (name: string) => {
    const value = xmp?.get(name);
    return clean(Array.isArray(value) ? value.join('; ') : value);
  };
  const given = clean(info.Title) || more('dc:title');
  const title = JUNK.test(given) ? '' : given;
  const authors = clean(info.Author) || more('dc:creator');
  return {
    title,
    authors,
    // PDF dates read "D:20210304…". On a file that names neither title nor
    // author, it only says when some program made it.
    year: !title && !authors ? '' : /^D?:?((?:19|20)\d\d)/.exec(clean(info.CreationDate))?.[1] ?? '',
    journal: more('prism:publicationname'),
    doi: findDoi(more('prism:doi')) || findDoi(more('dc:identifier')) || findDoi(firstPage.slice(0, 20_000)),
    tags: splitTags(clean(info.Keywords, 1000)).slice(0, 10),
  };
}

export async function readDetails(pdf: PDFDocumentProxy): Promise<Details> {
  const [{ info, metadata }, page] = await Promise.all([pdf.getMetadata(), pdf.getPage(1)]);
  const { items } = await page.getTextContent();
  return detailsFrom({
    info: info as Record<string, unknown>,
    xmp: metadata as About['xmp'],
    firstPage: items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(' '),
  });
}

const empty = (value: string | string[] | undefined) => !value?.length;

/**
 * Puts found details beside what is there. What the user typed always stays;
 * `replace` lets a better source, such as Zotero, correct what was guessed.
 */
export function merged(doc: Pick<DocRecord, 'details' | 'typed'>, found: Details, replace = false): Details {
  const now = { ...NO_DETAILS, ...doc.details };
  const next: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const keep = doc.typed?.includes(field) || empty(found[field]) || (!replace && !empty(now[field]));
    next[field] = keep ? now[field] : found[field];
  }
  return next as unknown as Details;
}

/** Fills in what is still unknown about a document that is open anyway. */
export async function learn(pdf: PDFDocumentProxy, id: string) {
  if ((await getDoc(id))?.looked) return;
  const found = await readDetails(pdf);
  await patchDoc(id, (doc) => ({ details: merged(doc, found), looked: true }));
}

/** Two records of one file become one; what was typed on either is kept. */
export function joined(doc: DocRecord, other: DocRecord): Partial<DocRecord> {
  const typed = new Set([...(doc.typed ?? []), ...(other.typed ?? [])]);
  const theirs = { ...NO_DETAILS, ...other.details };
  const details: Details = merged(doc, theirs);
  for (const field of other.typed ?? []) if (!doc.typed?.includes(field)) Object.assign(details, { [field]: theirs[field] });
  return {
    details,
    typed: [...typed],
    looked: doc.looked || other.looked,
    zotero: doc.zotero ?? other.zotero,
    zoteroPlaced: [...new Set([...(doc.zoteroPlaced ?? []), ...(other.zoteroPlaced ?? [])])],
  };
}
