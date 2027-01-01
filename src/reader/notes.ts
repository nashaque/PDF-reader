// Notes of the open document. Every change is written to the database at once,
// so nothing is lost before the user saves into the PDF.
import { signal } from '@preact/signals';
import { deleteNote, patchDoc, putNote } from '../db/db';
import type { Note, NoteKind, Rect } from '../pdf-write/types';
import { insertBlock, quoteBlock } from './pad';
import { session, updateDoc } from './session';

export const COLORS = [
  ['#ffd54a', 'Yellow'],
  ['#8ee08a', 'Green'],
  ['#8cc8ff', 'Blue'],
  ['#ff9ec4', 'Pink'],
  ['#ffa64d', 'Orange'],
  ['#c4a1ff', 'Purple'],
];

export const notes = signal<Note[]>([]);
/** The document's free writing. */
export const pad = signal('');
/** When it was last written in, if that is known. */
export const padTime = signal(0);
export const activeNote = signal<string | null>(null);
const lastPanel = localStorage.getItem('panel');
/** Which side panel is open. A narrow window starts without one over the page. */
export const panel = signal<'notes' | 'comments' | null>(
  innerWidth >= 760 && (lastPanel === 'notes' || lastPanel === 'comments') ? lastPanel : null,
);
panel.subscribe((open) => localStorage.setItem('panel', open ?? ''));

/** A comment just placed and not yet left: Esc takes it back. */
export const freshComment = { id: '' };

/** Where quotes go in the pad; the end when the user has not placed a cursor. */
export const padCursor = { at: undefined as number | undefined };

const stored = localStorage.getItem('highlight-color');
export const color = signal(COLORS.some(([c]) => c === stored) ? stored! : COLORS[0][0]);

export function setColor(value: string) {
  color.value = value;
  localStorage.setItem('highlight-color', value);
}

function changed() {
  if (!session.value?.doc.dirty) updateDoc({ dirty: true });
}

/** True between a keystroke and the draft reaching the database. */
export const padPending = signal(false);
let draft: { id: string; text: string; at: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Writes any waiting draft now. Call before leaving the document or the app. */
export async function flushPad() {
  clearTimeout(timer);
  const waiting = draft;
  draft = undefined;
  if (waiting) await patchDoc(waiting.id, { pad: waiting.text, padUpdatedAt: waiting.at });
  if (!draft) padPending.value = false;
}

export function editPad(text: string) {
  pad.value = text;
  padTime.value = Date.now();
  draft = { id: session.value!.doc.id, text, at: padTime.value };
  padPending.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => void flushPad(), 500);
  changed();
}

export function insertQuote(quote: string, page: number) {
  const next = insertBlock(pad.value, quoteBlock(quote, page), padCursor.at);
  if (padCursor.at !== undefined) padCursor.at = next.cursor;
  editPad(next.text);
}

export function addNote(kind: NoteKind, page: number, rects: Rect[], quote = ''): Note {
  const now = Date.now();
  const note: Note = {
    id: crypto.randomUUID(),
    kind,
    page,
    rects,
    color: color.value,
    quote,
    body: '',
    createdAt: now,
    updatedAt: now,
  };
  notes.value = [...notes.value, note];
  void putNote({ ...note, docId: session.value!.doc.id });
  changed();
  if (kind === 'comment') freshComment.id = note.id;
  return note;
}

export function editNote(id: string, change: Partial<Pick<Note, 'body' | 'color'>>) {
  const docId = session.value!.doc.id;
  notes.value = notes.value.map((n) => {
    if (n.id !== id) return n;
    const next = { ...n, ...change, updatedAt: Date.now() };
    void putNote({ ...next, docId });
    return next;
  });
  changed();
}

/** Puts back a note that was just deleted from the same document. */
export function restoreNote(note: Note) {
  if (notes.value.some((n) => n.id === note.id)) return;
  notes.value = [...notes.value, note];
  void putNote({ ...note, docId: session.value!.doc.id });
  changed();
}

export function removeNote(id: string) {
  notes.value = notes.value.filter((n) => n.id !== id);
  void deleteNote(session.value!.doc.id, id);
  changed();
}
