import { useEffect, useRef } from 'preact/hooks';
import type { Note } from '../pdf-write/types';
import { activeNote, editNote, freshComment, notes, removeNote } from '../reader/notes';
import { inReadingOrder } from '../reader/pad';
import { confirmAction } from '../ui/dialog';
import { focusPanelClose, NoteColor, NoteTime, SidePanel } from './shared';

const focusViewer = () => document.querySelector<HTMLElement>('.viewer-container')?.focus({ preventScroll: true });

async function remove(note: Note) {
  if (note.body && !(await confirmAction('Delete this comment and its text?', 'Delete'))) return;
  removeNote(note.id);
  focusPanelClose();
}

function Comment({ note, active, onReveal }: { note: Note; active: boolean; onReveal: (n: Note) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  /** The text as it was when editing began, for Esc. */
  const before = useRef(note.body);
  const edit = () => ref.current?.querySelector('textarea')?.focus({ preventScroll: true });

  useEffect(() => {
    if (!active) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    // Activating a comment on the page moves the keyboard to its text.
    edit();
  }, [active]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      focusViewer();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // A comment just placed is taken back; an older one gets its text back.
      if (freshComment.id === note.id) removeNote(note.id);
      else if (note.body !== before.current) editNote(note.id, { body: before.current });
      activeNote.value = null;
      focusViewer();
    }
  };

  return (
    <li ref={ref} class={`note card${active ? ' active' : ''}`} style={{ borderLeftColor: note.color }}>
      <div class="note-head">
        <button onClick={() => onReveal(note)}>Page {note.page}</button>
        <NoteColor note={note} />
      </div>
      {note.quote && <blockquote class="snippet">{note.quote}</blockquote>}
      <textarea
        rows={2}
        aria-label={`Comment on page ${note.page}`}
        placeholder="Write a comment… (Ctrl+Enter to finish)"
        value={note.body}
        onFocus={() => {
          before.current = note.body;
          activeNote.value = note.id;
        }}
        onKeyDown={onKey}
        onBlur={() => {
          if (freshComment.id === note.id) freshComment.id = '';
        }}
        onInput={(e) => editNote(note.id, { body: e.currentTarget.value })}
      />
      <div class="card-foot">
        <NoteTime note={note} />
        <div class="card-actions">
        <button aria-label={`Jump to comment on page ${note.page}`} onClick={() => onReveal(note)}>Jump</button>
        <button aria-label={`Edit comment on page ${note.page}`} onClick={edit}>Edit</button>
        <button aria-label={`Delete comment on page ${note.page}`} onClick={() => void remove(note)}>Delete</button>
        </div>
      </div>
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
