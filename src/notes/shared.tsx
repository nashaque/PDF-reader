import type { ComponentChildren } from 'preact';
import type { Note } from '../pdf-write/types';
import { COLORS, editNote, panel } from '../reader/notes';
import { rememberedSize } from '../ui/drag-size';
import { madeAndEdited } from '../ui/time';

const width = rememberedSize('panel-width', 320, 260, 640);

interface SwatchProps {
  onPick: (color: string) => void;
  pressed: (color: string) => boolean;
  disabled?: boolean;
  label?: string;
}

export function Swatches({ onPick, pressed, disabled, label = 'Highlight color' }: SwatchProps) {
  return (
    <span class="group swatches" role="group" aria-label={label}>
      {COLORS.map(([value, name]) => (
        <button
          class="swatch"
          style={{ backgroundColor: value }}
          aria-label={name}
          title={name}
          aria-pressed={pressed(value)}
          disabled={disabled}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(value)}
        />
      ))}
    </span>
  );
}

/** The colour of one highlight or comment. */
export const NoteColor = ({ note }: { note: Note }) => (
  <Swatches
    label={`Color of ${note.kind === 'comment' ? 'comment' : 'highlight'} on page ${note.page}`}
    pressed={(c) => note.color === c}
    onPick={(color) => editNote(note.id, { color })}
  />
);

/** When the note was made, at the foot of its card. */
export const NoteTime = ({ note }: { note: Note }) => <span class="note-time">{madeAndEdited(note)}</span>;

export const focusPanelClose = () => document.querySelector<HTMLElement>('.panel-close')?.focus();

interface Props {
  title: string;
  status?: string;
  /** Buttons beside the close button. */
  actions?: ComponentChildren;
  children: ComponentChildren;
}

export function SidePanel({ title, status, actions, children }: Props) {
  const name = title.split(' ')[0];
  return (
    <>
      <div class="resize-x" {...width.handle('x', -1, `${name} panel width`)} />
      <aside class="panel" aria-label={name} style={{ width: `${width.size.value}px` }}>
        <div class="panel-head">
          <div class="panel-title">
            <h2>{title}</h2>
            {status && <span class="save-state">{status}</span>}
          </div>
          {actions}
          <button class="panel-close" aria-label={`Close ${name.toLowerCase()} panel`} onClick={() => (panel.value = null)}>×</button>
        </div>
        {children}
      </aside>
    </>
  );
}
