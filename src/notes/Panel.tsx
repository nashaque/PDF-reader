import type { Note } from '../pdf-write/types';
import { activeNote, COLORS, editNote, notes, panelOpen, removeNote } from '../reader/notes';
import { useEffect, useRef } from 'preact/hooks';
import { confirmAction } from '../ui/dialog';

const KIND = { highlight: 'Highlight', comment: 'Comment', quote: 'Quote' } as const;

/** Reading order: by page, then from the top of the page. */
export const inReadingOrder = (a: Note, b: Note) => a.page - b.page || b.rects[0][3] - a.rects[0][3];

async function remove(note: Note) {
  if (note.body && !(await confirmAction('Delete this note and its text?', 'Delete'))) return;
  removeNote(note.id);
  document.querySelector<HTMLElement>('.panel-head button')?.focus();
}

function NoteItem({ note, active, onReveal }: { note: Note; active: boolean; onReveal: (n: Note) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!active) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    // Activating a comment on the page moves the keyboard to its text.
    if (note.kind === 'comment') ref.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [active]);

  return (
    <li ref={ref} class={`note${active ? ' active' : ''}`} style={{ borderLeftColor: note.color }}>
      <div class="note-head">
        <button onClick={() => onReveal(note)}>
          {KIND[note.kind]} · page {note.page}
        </button>
        <select
          aria-label={`Color of ${KIND[note.kind].toLowerCase()} on page ${note.page}`}
          value={note.color}
          onChange={(e) => editNote(note.id, { color: e.currentTarget.value })}
        >
          {COLORS.map(([value, name]) => (
            <option value={value}>{name}</option>
          ))}
        </select>
        <button aria-label={`Delete ${KIND[note.kind].toLowerCase()} on page ${note.page}`} onClick={() => void remove(note)}>
          Delete
        </button>
      </div>
      {note.quote && <blockquote>{note.quote}</blockquote>}
      <textarea
        rows={2}
        aria-label={`Note for ${KIND[note.kind].toLowerCase()} on page ${note.page}`}
        placeholder="Add a note…"
        value={note.body}
        onFocus={() => (activeNote.value = note.id)}
        onInput={(e) => editNote(note.id, { body: e.currentTarget.value })}
      />
    </li>
  );
}

interface Props {
  onReveal: (note: Note) => void;
  onQuote: () => void;
  onCommentHere: () => void;
}

export function NotePanel({ onReveal, onQuote, onCommentHere }: Props) {
  const list = [...notes.value].sort(inReadingOrder);
  return (
    <aside class="panel" aria-label="Notes">
      <div class="panel-head">
        <h2>Notes ({list.length})</h2>
        <button aria-label="Close notes panel" onClick={() => (panelOpen.value = false)}>×</button>
      </div>
      <div class="panel-actions">
        {/* Keeps the text selection while the button is pressed. */}
        <button onPointerDown={(e) => e.preventDefault()} onClick={onQuote}>Quote selection</button>
        <button onClick={onCommentHere}>Comment on this page</button>
      </div>
      {list.length === 0 && <p class="hint">Select text to highlight or quote it, or place a comment on a page.</p>}
      <ul>
        {list.map((note) => (
          <NoteItem key={note.id} note={note} active={activeNote.value === note.id} onReveal={onReveal} />
        ))}
      </ul>
    </aside>
  );
}
