// Writing notes into the PDF file.
import { signal } from '@preact/signals';
import { openInReader } from '../app';
import { docByPath, getDoc, newDoc, notesFor, patchDoc, putDoc, replaceNotes, type DocRecord } from '../db/db';
import { pdfTask } from '../pdf-write/client';
import { fileName, platform } from '../platform';
import { alertUser, choose, confirmAction } from '../ui/dialog';
import { flushPad, notes, pad, padTime } from './notes';
import { documentOptions, fingerprintOf, pdfjsLib } from './pdfjs';
import { exclusive, session, updateDoc, type Session } from './session';
import { renameTab, tabs } from './tabs';

export const saving = signal(false);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Protected files keep their notes only here, so any note at all counts. */
const holdsNotes = async (doc: DocRecord) => doc.dirty || !!doc.pad || (await notesFor(doc.id)).length > 0;

/** A file without an identifier gets a new fingerprint when rewritten. */
async function newFingerprint(bytes: Uint8Array) {
  const task = pdfjsLib.getDocument(documentOptions(bytes));
  try {
    return fingerprintOf(await task.promise);
  } finally {
    await task.destroy();
  }
}

async function writeNotes(from: string, to: string) {
  const snapshot = { notes: notes.value, pad: pad.value };
  const { bytes, skipped } = await pdfTask('writeAnnotations', await platform.readFile(from), snapshot.notes, snapshot.pad);
  const stamp = await platform.writeFile(to, bytes);
  if (skipped) {
    await alertUser(`${skipped} highlights or comments are on pages this file no longer has. They remain stored in the app.`);
  }
  // Edits made while writing are still unsaved.
  const unsaved = () => skipped > 0 || notes.value !== snapshot.notes || pad.value !== snapshot.pad;
  return { stamp, unsaved, fingerprint: await newFingerprint(bytes) };
}

/** Runs one save at a time, for the document that was open when it was asked. */
function saveOperation(work: (open: Session) => Promise<boolean>): Promise<boolean> {
  const asked = session.value;
  if (!asked || saving.value) return Promise.resolve(false);
  saving.value = true;
  return exclusive(async () => {
    const open = session.value;
    if (open?.doc.id !== asked.doc.id) return false;
    if (!open.ready) {
      await alertUser('The notes in this file could not be read, so it was not saved. Open it again.');
      return false;
    }
    try {
      return await work(open);
    } catch (error) {
      await alertUser(`Saving failed. ${message(error)} Your notes are still stored in the app.`);
      return false;
    }
  }).finally(() => (saving.value = false));
}

async function saveInPlace(open: Session): Promise<boolean> {
  if (open.encrypted) {
    await alertUser('This PDF is password-protected, so it cannot be rewritten. Your notes are kept in this app.');
    return false;
  }
  const current = await platform.statFile(open.doc.path);
  if (!current || current.readOnly) {
    const why = current ? 'read-only' : 'no longer at its location';
    if (!(await confirmAction(`The file is ${why}. Save a copy somewhere else?`, 'Save as…'))) return false;
    return saveCopy(open);
  }
  const known = open.doc.stamp;
  if (known && (known.size !== current.size || known.modifiedMs !== current.modifiedMs)) {
    const go = await confirmAction(
      'Another program changed this file since it was opened. Saving keeps those changes and replaces only the highlights, comments and notes made in this app.',
      'Save',
    );
    if (!go) return false;
  }
  if (open.signed) {
    const go = await confirmAction(
      'This PDF is digitally signed. Saving changes the file and will invalidate the signature.',
      'Save anyway',
    );
    if (!go) return false;
  }
  const { stamp, unsaved, fingerprint } = await writeNotes(open.doc.path, open.doc.path);
  updateDoc({ stamp, fingerprint, dirty: unsaved() });
  return true;
}

async function saveCopy(open: Session): Promise<boolean> {
  if (open.encrypted) {
    await alertUser('Saving notes into password-protected PDFs is not supported.');
    return false;
  }
  const path = await platform.pickSavePath(open.doc.name);
  if (!path) return false;
  if (path === open.doc.path) return saveInPlace(open);
  const existing = await docByPath(path);
  if (existing && (await holdsNotes(existing))) {
    const go = await confirmAction(
      `${existing.name} has highlights or notes of its own. Replacing the file discards them.`,
      'Replace',
    );
    if (!go) return false;
  }
  const { stamp, unsaved, fingerprint } = await writeNotes(open.doc.path, path);
  // The new file takes over; the original keeps what it had on disk.
  const latest = session.value!.doc;
  const stored = await getDoc(open.doc.id);
  const doc: DocRecord = {
    ...(existing ?? newDoc(path, fileName(path))),
    // It is the same document, so what was typed about it goes along.
    ...(!existing?.details && { details: stored?.details, typed: stored?.typed, looked: stored?.looked }),
    categoryIds: existing?.categoryIds ?? latest.categoryIds,
    fingerprint,
    viewMode: latest.viewMode,
    pageFlow: latest.pageFlow,
    scale: latest.scale,
    bookFlow: latest.bookFlow,
    bookScale: latest.bookScale,
    gridScale: latest.gridScale,
    lastPage: latest.lastPage,
    openedAt: Date.now(),
    stamp,
    pad: pad.value,
    padUpdatedAt: padTime.value,
    // Includes anything typed while the copy was being written.
    dirty: unsaved(),
  };
  await putDoc(doc);
  await replaceNotes(doc.id, notes.value);
  await replaceNotes(open.doc.id, []);
  await patchDoc(open.doc.id, { dirty: false, stamp: null, pad: '' });
  renameTab(open.doc.path, path);
  session.value = { ...session.value!, doc };
  return true;
}

/** A copy for sharing: highlights and comments, but not the notes pad. */
async function cleanCopy(open: Session): Promise<boolean> {
  if (open.encrypted) {
    await alertUser('Password-protected PDFs cannot be rewritten.');
    return false;
  }
  const path = await platform.pickSavePath(open.doc.name.replace(/\.pdf$/i, '') + '-shared.pdf');
  if (!path) return false;
  if (path === open.doc.path) {
    await alertUser('Choose another name: this copy must not replace the file that holds your notes.');
    return false;
  }
  const existing = await docByPath(path);
  if (existing && (await holdsNotes(existing))) {
    const go = await confirmAction(`${existing.name} has its own notes. Replacing the file discards them.`, 'Replace');
    if (!go) return false;
  }
  const { bytes } = await pdfTask('writeAnnotations', await platform.readFile(open.doc.path), notes.value, '');
  await platform.writeFile(path, bytes);
  if (existing) {
    // The next open reads the new file afresh.
    await replaceNotes(existing.id, []);
    await patchDoc(existing.id, { pad: '', dirty: false, stamp: null });
  }
  return true;
}

export const saveCleanCopy = () => saveOperation(cleanCopy);

export async function exportPad(extension: 'txt' | 'md') {
  const open = session.value;
  if (!open) return;
  try {
    await platform.exportText(`${open.doc.name.replace(/\.pdf$/i, '')}-notes.${extension}`, pad.value);
  } catch (error) {
    await alertUser(`Exporting failed. ${message(error)}`);
  }
}

export const save = () => saveOperation(saveInPlace);
export const saveAs = () => saveOperation(saveCopy);

/** Asked before the window closes, about every tab and not only the one in front. */
export async function mayClose(): Promise<boolean> {
  await flushPad();
  const unsaved = tabs.value.filter((t) => t.dirty);
  if (!unsaved.length) return true;
  const what =
    unsaved.length === 1
      ? `${unsaved[0].name} has notes or highlights that are not yet written into the PDF.`
      : `${unsaved.length} open PDFs have notes or highlights that are not yet written into them: ${unsaved.map((t) => t.name).join(', ')}.`;
  const picked = await choose(`${what} They stay in the app either way.`, [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Close without saving', value: 'close' },
    { label: 'Save and close', value: 'save', primary: true },
  ]);
  if (picked !== 'save') return picked === 'close';
  // One at a time, each in front; stop at the first that is not saved.
  for (const { path } of unsaved) {
    if (!(await openInReader(path)) || !(await save())) return false;
  }
  return true;
}
