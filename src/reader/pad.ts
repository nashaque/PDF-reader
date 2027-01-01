// Pure text handling for the writing pad.
import type { Note } from '../pdf-write/types';
import { madeAndEdited } from '../ui/time';

/** Reading order: by page, then from the top of the page. */
export const inReadingOrder = (a: Note, b: Note) => a.page - b.page || b.rects[0][3] - a.rects[0][3];

export const quoteBlock = (quote: string, page: number) => `“${quote}” (p. ${page})`;

/** Puts `block` on its own line at `at`; returns the text and where to go on writing. */
export function insertBlock(text: string, block: string, at = text.length) {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const head = before && !before.endsWith('\n') ? `${before}\n` : before;
  const next = `${head}${block}\n`;
  return { text: next + after.replace(/^\n/, ''), cursor: next.length };
}

/**
 * Earlier versions attached text to quotes and highlights. It moves into the
 * pad, leaving a plain highlight behind, so none of it goes out of sight.
 */
export function migrateNotes(notes: Note[], pad: string) {
  const old = notes.filter((n) => n.kind !== 'comment' && (n.kind === 'quote' || n.body));
  if (!old.length) return { notes, pad, moved: false };
  let text = pad;
  for (const n of [...old].sort(inReadingOrder)) {
    const block = [n.quote && quoteBlock(n.quote, n.page), n.body].filter(Boolean).join('\n');
    if (block) text = insertBlock(text, block).text;
  }
  const next = notes.map((n) => (old.includes(n) ? { ...n, kind: 'highlight' as const, body: '' } : n));
  return { notes: next, pad: text, moved: true };
}

const CITATION = /\(p\. (\d+)\)/g;

/** The pages the pad refers to, in order. */
export const citedPages = (text: string) =>
  [...new Set([...text.matchAll(CITATION)].map((m) => Number(m[1])))].sort((a, b) => a - b);

/** The page of the `(p. N)` reference under the caret, if any. */
export const citationAt = (text: string, at: number) =>
  [...text.matchAll(CITATION)]
    .filter((m) => at >= m.index && at <= m.index + m[0].length)
    .map((m) => Number(m[1]))[0];

export interface NotedDocument {
  name: string;
  pad: string;
  notes: Note[];
}

/** Notes as a file to keep: Markdown, or the same laid out as plain text. */
export function notesDocument(documents: NotedDocument[], format: 'md' | 'txt') {
  const md = format === 'md';
  const heading = (level: number, text: string) => (md ? `${'#'.repeat(level)} ${text}` : level === 1 ? `${text}\n${'='.repeat(text.length)}` : `${text}:`);
  return documents
    .map(({ name, pad, notes }) => {
      const dated = (n: Note) => (madeAndEdited(n) ? ` (${madeAndEdited(n)})` : '');
      const sorted = [...notes].sort(inReadingOrder);
      const highlights = sorted.filter((n) => n.kind !== 'comment');
      const comments = sorted.filter((n) => n.kind === 'comment');
      const parts = [heading(1, name)];
      if (pad.trim()) parts.push(heading(2, 'Notes'), pad.trim());
      if (highlights.length) {
        parts.push(heading(2, 'Highlights'), highlights.map((n) => `- ${quoteBlock(n.quote, n.page)}${dated(n)}`).join('\n'));
      }
      if (comments.length) {
        const item = (n: Note) =>
          [`- p. ${n.page}${dated(n)}: ${n.body.trim().replace(/\n/g, '\n  ')}`.trimEnd(), n.quote && `  ${md ? '> ' : ''}“${n.quote}”`]
            .filter(Boolean)
            .join('\n');
        parts.push(heading(2, 'Comments'), comments.map(item).join('\n'));
      }
      return parts.join('\n\n');
    })
    .join(md ? '\n\n---\n\n' : '\n\n\n')
    .concat('\n');
}
