import { useEffect, useRef } from 'preact/hooks';
import type { Note } from '../pdf-write/types';
import { activeNote, editNote, notes } from '../reader/notes';
import { inReadingOrder } from '../reader/pad';
import { ColorSelect, remove, SidePanel } from './shared';

function Comment({ note, active, onReveal }: { note: Note; active: boolean; onReveal: (n: Note) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!active) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    // Activating a comment on the page moves the keyboard to its text.
    ref.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [active]);
  return (
    <li ref={ref} class={`note${active ? ' active' : ''}`} style={{ borderLeftColor: note.color }}>
      <div class="note-head">
        <button onClick={() => onReveal(note)}>Page {note.page}</button>
        <ColorSelect note={note} />
        <button aria-label={`Delete comment on page ${note.page}`} onClick={() => void remove(note)}>Delete</button>
      </div>
      {note.quote && <blockquote>{note.quote}</blockquote>}
      <textarea
        rows={2}
        aria-label={`Comment on page ${note.page}`}
        placeholder="Write a comment…"
        value={note.body}
        onFocus={() => (activeNote.value = note.id)}
        onInput={(e) => editNote(note.id, { body: e.currentTarget.value })}
      />
    </li>
  );
}

interface Props {
  ready: boolean;
  onReveal: (note: Note) => void;
  onCommentHere: () => void;
}

export function CommentsPanel({ ready, onReveal, onCommentHere }: Props) {
  const list = notes.value.filter((n) => n.kind === 'comment').sort(inReadingOrder);
  return (
    <SidePanel title={`Comments (${list.length})`}>
      <div class="panel-actions">
        <button disabled={!ready} onClick={onCommentHere}>Comment on this page</button>
      </div>
      {list.length === 0 && <p class="hint">{ready ? 'No comments yet.' : 'Loading your comments…'}</p>}
      <ul>
        {list.map((note) => (
          <Comment key={note.id} note={note} active={activeNote.value === note.id} onReveal={onReveal} />
        ))}
      </ul>
    </SidePanel>
  );
}
