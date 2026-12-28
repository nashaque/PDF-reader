import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Note } from '../pdf-write/types';
import { activeNote, editPad, notes, pad, padCursor } from '../reader/notes';
import { inReadingOrder } from '../reader/pad';
import { ColorSelect, remove, SidePanel } from './shared';

function Highlight({ note, active, onReveal }: { note: Note; active: boolean; onReveal: (n: Note) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <li ref={ref} class={`note${active ? ' active' : ''}`} style={{ borderLeftColor: note.color }}>
      <div class="note-head">
        <button onClick={() => onReveal(note)}>Page {note.page}</button>
        <ColorSelect note={note} />
        <button aria-label={`Delete highlight on page ${note.page}`} onClick={() => void remove(note)}>Delete</button>
      </div>
      {note.quote && <blockquote>{note.quote}</blockquote>}
    </li>
  );
}

interface Props {
  ready: boolean;
  onReveal: (note: Note) => void;
  onQuote: () => void;
}

export function NotesPanel({ ready, onReveal, onQuote }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const highlights = notes.value.filter((n) => n.kind !== 'comment').sort(inReadingOrder);

  // A quote inserted by a button leaves the caret after it.
  useLayoutEffect(() => {
    const el = area.current;
    if (el && padCursor.at !== undefined && el.selectionStart !== padCursor.at) {
      el.setSelectionRange(padCursor.at, padCursor.at);
    }
  }, [pad.value]);

  const remember = () => {
    padCursor.at = area.current?.selectionStart;
  };

  return (
    <SidePanel title="Notes">
      <div class="panel-actions">
        {/* Keeps the text selection while the button is pressed. */}
        <button disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={onQuote}>Quote selection</button>
      </div>
      <textarea
        ref={area}
        class="pad"
        aria-label="Notes for this PDF"
        placeholder={ready ? 'Write anything about this PDF…' : 'Loading your notes…'}
        disabled={!ready}
        value={pad.value}
        onInput={(e) => {
          remember();
          editPad(e.currentTarget.value);
        }}
        onKeyUp={remember}
        onPointerUp={remember}
      />
      <h3>Highlights ({highlights.length})</h3>
      {highlights.length === 0 && <p class="hint">Select text to highlight or quote it.</p>}
      <ul>
        {highlights.map((note) => (
          <Highlight key={note.id} note={note} active={activeNote.value === note.id} onReveal={onReveal} />
        ))}
      </ul>
    </SidePanel>
  );
}
