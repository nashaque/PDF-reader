// Notes of the open document. Every change is written to the database at once,
// so nothing is lost before the user saves into the PDF.
import { signal } from '@preact/signals';
import { deleteNote, putNote } from '../db/db';
import type { Note, NoteKind, Rect } from '../pdf-write/types';
import { session, updateDoc } from './session';

export const COLORS = [
  ['#ffd54a', 'Yellow'],
  ['#8ee08a', 'Green'],
  ['#8cc8ff', 'Blue'],
  ['#ff9ec4', 'Pink'],
];

export const notes = signal<Note[]>([]);
export const activeNote = signal<string | null>(null);
export const panelOpen = signal(false);

const stored = localStorage.getItem('highlight-color');
export const color = signal(COLORS.some(([c]) => c === stored) ? stored! : COLORS[0][0]);

export function setColor(value: string) {
  color.value = value;
  localStorage.setItem('highlight-color', value);
}

function changed() {
  if (!session.value?.doc.dirty) updateDoc({ dirty: true });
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

export function removeNote(id: string) {
  notes.value = notes.value.filter((n) => n.id !== id);
  void deleteNote(session.value!.doc.id, id);
  changed();
}
