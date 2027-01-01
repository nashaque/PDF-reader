// Dates as people read them, in the computer's own language.
let format: Intl.DateTimeFormat | undefined;

/** Empty when the time was never recorded, or a file holds nonsense. */
export function when(ms: number | undefined) {
  if (!ms || !(ms > 0 && ms < 8.64e15)) return '';
  format ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return format.format(ms);
}

/** When something was made and, if it was changed later, when that was. */
export function madeAndEdited({ createdAt, updatedAt }: { createdAt: number; updatedAt: number }) {
  const made = when(createdAt);
  // Writing a comment straight after placing it is not an edit.
  const edited = updatedAt - createdAt > 60_000 ? when(updatedAt) : '';
  return edited && edited !== made ? (made ? `${made} · edited ${edited}` : `Edited ${edited}`) : made;
}
