import type { ComponentChildren } from 'preact';
import type { Note } from '../pdf-write/types';
import { COLORS, editNote, panel, removeNote } from '../reader/notes';
import { confirmAction } from '../ui/dialog';

export async function remove(note: Note) {
  if (note.body && !(await confirmAction('Delete this comment and its text?', 'Delete'))) return;
  removeNote(note.id);
  document.querySelector<HTMLElement>('.panel-head button')?.focus();
}

export function ColorSelect({ note }: { note: Note }) {
  return (
    <select
      aria-label={`Color of ${note.kind} on page ${note.page}`}
      value={note.color}
      onChange={(e) => editNote(note.id, { color: e.currentTarget.value })}
    >
      {COLORS.map(([value, name]) => (
        <option value={value}>{name}</option>
      ))}
    </select>
  );
}

export function SidePanel({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <aside class="panel" aria-label={title}>
      <div class="panel-head">
        <h2>{title}</h2>
        <button aria-label={`Close ${title.split(' ')[0].toLowerCase()} panel`} onClick={() => (panel.value = null)}>×</button>
      </div>
      {children}
    </aside>
  );
}
