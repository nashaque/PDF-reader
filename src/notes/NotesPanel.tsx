import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Note } from '../pdf-write/types';
import { activeNote, editPad, flushPad, notes, pad, padCursor, padPending, removeNote, restoreNote } from '../reader/notes';
import { citedPages, citationAt, inReadingOrder } from '../reader/pad';
import { exportPad, saveCleanCopy } from '../reader/save';
import { session } from '../reader/session';
import { rememberedSize } from '../ui/drag-size';
import { showToast } from '../ui/toast';
import { ColorSelect, SidePanel } from './shared';

const height = rememberedSize('pad-height', 260, 120, 900);

function deleteHighlight(note: Note) {
  const document_ = session.value?.doc.id;
  removeNote(note.id);
  document.querySelector<HTMLElement>('.panel-head button')?.focus();
  showToast({
    message: 'Highlight deleted.',
    action: { label: 'Undo', run: () => session.value?.doc.id === document_ && restoreNote(note) },
  });
}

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
        <button aria-label={`Delete highlight on page ${note.page}`} onClick={() => deleteHighlight(note)}>Delete</button>
      </div>
      {note.quote && <blockquote>{note.quote}</blockquote>}
    </li>
  );
}

function saveState() {
  const open = session.value;
  if (!open?.ready) return '';
  if (padPending.value) return 'Unsaved changes';
  if (open.encrypted) return 'Kept in this app';
  return open.doc.dirty ? 'Draft saved locally' : 'Saved to PDF';
}

interface Props {
  ready: boolean;
  onReveal: (note: Note) => void;
  onQuote: () => void;
  onPage: (page: number) => void;
}

export function NotesPanel({ ready, onReveal, onQuote, onPage }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const highlights = notes.value.filter((n) => n.kind !== 'comment').sort(inReadingOrder);
  const text = pad.value;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  // A quote inserted by a button leaves the caret after it.
  useLayoutEffect(() => {
    const el = area.current;
    if (el && padCursor.at !== undefined && el.selectionStart !== padCursor.at) {
      el.setSelectionRange(padCursor.at, padCursor.at);
    }
  }, [text]);

  const remember = () => {
    padCursor.at = area.current?.selectionStart;
  };

  return (
    <SidePanel title="Notes" status={saveState()}>
      <div class="panel-actions">
        {/* Keeps the text selection while the button is pressed. */}
        <button disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={onQuote}>Quote selection</button>
      </div>
      <textarea
        ref={area}
        class="pad"
        style={{ height: `${height.size.value}px` }}
        aria-label="Notes for this PDF"
        placeholder={ready ? 'Select text and press Q to quote it here' : 'Loading your notes…'}
        disabled={!ready}
        value={text}
        onInput={(e) => {
          remember();
          editPad(e.currentTarget.value);
        }}
        onKeyUp={remember}
        onPointerUp={remember}
        onBlur={() => void flushPad()}
        onClick={(e) => {
          // Ctrl+click on a citation goes to its page.
          if (!e.ctrlKey && !e.metaKey) return;
          const page = citationAt(e.currentTarget.value, e.currentTarget.selectionStart);
          if (page) onPage(page);
        }}
      />
      <div class="resize-y" {...height.handle('y', 1, 'Writing area height')} />
      {citedPages(text).length > 0 && (
        <div class="citations" role="group" aria-label="Cited pages">
          Go to
          {citedPages(text).map((page) => (
            <button key={page} onClick={() => onPage(page)}>p. {page}</button>
          ))}
        </div>
      )}
      <div class="pad-foot">
        <span class="hint">{words} {words === 1 ? 'word' : 'words'} · {text.length} characters</span>
        <span class="group">
          <button disabled={!ready || !text} onClick={() => void exportPad('txt')}>Export .txt</button>
          <button disabled={!ready || !text} onClick={() => void exportPad('md')}>Export .md</button>
        </span>
        <button disabled={!ready} onClick={() => void saveCleanCopy()}>Save copy without notes pad</button>
      </div>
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
