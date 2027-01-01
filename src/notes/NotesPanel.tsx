import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Note } from '../pdf-write/types';
import { activeNote, editPad, flushPad, notes, pad, padCursor, padPending, padTime, removeNote, restoreNote } from '../reader/notes';
import { citedPages, citationAt, inReadingOrder } from '../reader/pad';
import { exportPad, saveCleanCopy } from '../reader/save';
import { session } from '../reader/session';
import { rememberedSize } from '../ui/drag-size';
import { when } from '../ui/time';
import { MoreMenu } from '../ui/menu';
import { showToast } from '../ui/toast';
import { focusPanelClose, NoteColor, NoteTime, SidePanel } from './shared';

const height = rememberedSize('pad-height', 260, 120, 900);

function deleteHighlight(note: Note) {
  const document_ = session.value?.doc.id;
  removeNote(note.id);
  focusPanelClose();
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
    <li ref={ref} class={`note card${active ? ' active' : ''}`} style={{ borderLeftColor: note.color }}>
      <div class="note-head">
        <button onClick={() => onReveal(note)}>Page {note.page}</button>
        <NoteColor note={note} />
      </div>
      {note.quote && <blockquote>{note.quote}</blockquote>}
      <div class="card-foot">
        <NoteTime note={note} />
        <div class="card-actions">
          <button aria-label={`Delete highlight on page ${note.page}`} onClick={() => deleteHighlight(note)}>Delete</button>
        </div>
      </div>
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
  const menu = useSignal(false);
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
    <SidePanel
      title="Notes"
      status={saveState()}
      actions={
        <>
          {/* Keeps the text selection while the button is pressed. */}
          <button class="icon-button" aria-label="Quote selection" title="Quote selection (Q)" disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={onQuote}>
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 7h5v6c0 3-2 4-4 4M14 7h5v6c0 3-2 4-4 4M5 7v6h5M14 7v6h5" />
            </svg>
          </button>
          <MoreMenu open={menu} label="Note actions">
            <button disabled={!ready || !text} onClick={() => void exportPad('txt')}>Export as .txt</button>
            <button disabled={!ready || !text} onClick={() => void exportPad('md')}>Export as .md</button>
            <button disabled={!ready} onClick={() => void saveCleanCopy()}>Save copy without notes pad</button>
          </MoreMenu>
        </>
      }
    >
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
        {text && when(padTime.value) && <span class="note-time">Edited {when(padTime.value)}</span>}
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
