// Writing notes into the PDF file.
import { signal } from '@preact/signals';
import { docByPath, newDoc, patchDoc, putDoc, replaceNotes, type DocRecord } from '../db/db';
import { pdfTask } from '../pdf-write/client';
import { fileName, platform } from '../platform';
import { alertUser, confirmAction } from '../ui/dialog';
import { notes } from './notes';
import { session, updateDoc } from './session';

export const saving = signal(false);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function saveTo(path: string) {
  const open = session.value!;
  const snapshot = notes.value;
  const bytes = await platform.readFile(open.doc.path);
  const output = await pdfTask('writeAnnotations', bytes, snapshot);
  const stamp = await platform.writeFile(path, output);
  return { stamp, snapshot };
}

export async function save(): Promise<boolean> {
  const open = session.value;
  if (!open || saving.value) return false;
  if (open.encrypted) {
    await alertUser('This PDF is password-protected, so it cannot be rewritten. Your notes are kept in this app.');
    return false;
  }
  saving.value = true;
  try {
    const current = await platform.statFile(open.doc.path);
    if (!current || current.readOnly) {
      saving.value = false;
      const why = current ? 'read-only' : 'no longer at its location';
      if (!(await confirmAction(`The file is ${why}. Save a copy somewhere else?`, 'Save as…'))) return false;
      return saveAs();
    }
    const known = open.doc.stamp;
    if (known && (known.size !== current.size || known.modifiedMs !== current.modifiedMs)) {
      const go = await confirmAction(
        'Another program changed this file since it was opened. Saving keeps those changes and replaces only the highlights and comments made in this app.',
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
    const { stamp, snapshot } = await saveTo(open.doc.path);
    // Edits made while writing are still unsaved.
    updateDoc({ stamp, dirty: notes.value !== snapshot });
    return true;
  } catch (error) {
    await alertUser(`Saving failed. ${message(error)} Your notes are still stored in the app.`);
    return false;
  } finally {
    saving.value = false;
  }
}

export async function saveAs(): Promise<boolean> {
  const open = session.value;
  if (!open || saving.value) return false;
  if (open.encrypted) {
    await alertUser('Saving notes into password-protected PDFs is not supported.');
    return false;
  }
  const path = await platform.pickSavePath(open.doc.name);
  if (!path) return false;
  if (path === open.doc.path) return save();
  saving.value = true;
  try {
    const { stamp, snapshot } = await saveTo(path);
    // The new file takes over; the original keeps what it had on disk.
    const existing = await docByPath(path);
    const doc: DocRecord = {
      ...(existing ?? newDoc(path, fileName(path))),
      categoryIds: existing?.categoryIds ?? open.doc.categoryIds,
      fingerprint: open.doc.fingerprint,
      viewMode: open.doc.viewMode,
      pageFlow: open.doc.pageFlow,
      scale: open.doc.scale,
      bookScale: open.doc.bookScale,
      lastPage: open.doc.lastPage,
      openedAt: Date.now(),
      stamp,
      dirty: false,
    };
    await putDoc(doc);
    // Note ids are database keys, so the copies need their own.
    const copies = snapshot.map((n) => ({ ...n, id: crypto.randomUUID() }));
    await replaceNotes(doc.id, copies);
    await platform.writeFile(path, await pdfTask('writeAnnotations', await platform.readFile(path), copies));
    doc.stamp = await platform.statFile(path);
    await putDoc(doc);
    await replaceNotes(open.doc.id, []);
    await patchDoc(open.doc.id, { dirty: false, stamp: null });
    notes.value = copies;
    session.value = { ...open, doc };
    return true;
  } catch (error) {
    await alertUser(`Saving failed. ${message(error)}`);
    return false;
  } finally {
    saving.value = false;
  }
}

/** Asked before the window closes. */
export async function mayClose(): Promise<boolean> {
  const open = session.value;
  if (!open?.doc.dirty || open.encrypted) return true;
  const { choose } = await import('../ui/dialog');
  const picked = await choose(
    `${open.doc.name} has highlights or comments that are not yet written into the PDF. They stay in the app either way.`,
    [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Close without saving', value: 'close' },
      { label: 'Save and close', value: 'save', primary: true },
    ],
  );
  if (picked === 'save') return save();
  return picked === 'close';
}
