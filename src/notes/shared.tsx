import type { ComponentChildren } from 'preact';
import type { Note } from '../pdf-write/types';
import { COLORS, editNote, panel } from '../reader/notes';
import { rememberedSize } from '../ui/drag-size';

const width = rememberedSize('panel-width', 320, 260, 640);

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

interface Props {
  title: string;
  status?: string;
  children: ComponentChildren;
}

export function SidePanel({ title, status, children }: Props) {
  const name = title.split(' ')[0];
  return (
    <>
      <div class="resize-x" {...width.handle('x', -1, `${name} panel width`)} />
      <aside class="panel" aria-label={name} style={{ width: `${width.size.value}px` }}>
        <div class="panel-head">
          <h2>{title}</h2>
          {status && <span class="save-state">{status}</span>}
          <button aria-label={`Close ${name.toLowerCase()} panel`} onClick={() => (panel.value = null)}>×</button>
        </div>
        {children}
      </aside>
    </>
  );
}
