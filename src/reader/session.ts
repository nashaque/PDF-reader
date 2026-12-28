// The document currently open in the reader.
import { signal } from '@preact/signals';
import { docByPath, docsByFingerprint, newDoc, notesFor, patchDoc, putDoc, replaceNotes, type DocRecord } from '../db/db';
import { pdfTask } from '../pdf-write/client';
import type { Note } from '../pdf-write/types';
import { fileName, platform } from '../platform';
import { alertUser } from '../ui/dialog';
import { activeNote, notes } from './notes';
import { CancelledError, loadPdf, type PDFDocumentProxy } from './pdfjs';

export interface Session {
  doc: DocRecord;
  pdf: PDFDocumentProxy;
  password?: string;
  /** Password-protected files are never rewritten. */
  encrypted: boolean;
  signed: boolean;
  /** The app's own annotations in the loaded file, which the viewer hides. */
  hidden: string[];
}

export const session = signal<Session | null>(null);
export const loading = signal(false);

/** Finds the library record for a file, following it if it was moved. */
async function recordFor(path: string, fingerprint: string): Promise<DocRecord> {
  const known = await docByPath(path);
  if (known) return known;
  for (const candidate of await docsByFingerprint(fingerprint)) {
    // An error is not proof that the file is gone.
    const stillThere = await platform.statFile(candidate.path).catch(() => true);
    if (!stillThere) return { ...candidate, path, name: fileName(path) };
  }
  return newDoc(path, fileName(path));
}

/**
 * The file is the source of truth for saved notes; the database holds changes
 * that have not been saved into it yet.
 */
async function loadNotes(doc: DocRecord, bytes: Uint8Array, password: string | undefined, fileChanged: boolean) {
  const local: Note[] = (await notesFor(doc.id)).map(({ docId: _, ...note }) => note);
  try {
    const report = await pdfTask('readAnnotations', bytes, password);
    // Never discard stored notes just because the file was replaced by a copy
    // without them: keep them and mark them as not yet saved.
    const lost = fileChanged && !report.notes.length && local.length > 0;
    const useLocal = doc.dirty || report.encrypted || lost;
    if (!useLocal) await replaceNotes(doc.id, report.notes);
    return { ...report, notes: useLocal ? local : report.notes, dirty: doc.dirty || (lost && !report.encrypted) };
  } catch (error) {
    console.warn('Could not read annotations:', error);
    return { notes: local, annotationIds: [], encrypted: password !== undefined, signed: false, dirty: doc.dirty };
  }
}

let latestRequest = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Opens one at a time; a newer request supersedes any that is waiting. */
export function openDocument(path: string): Promise<boolean> {
  const request = ++latestRequest;
  const run = queue.then(() => (request === latestRequest ? open(path) : false));
  queue = run;
  return run;
}

async function open(path: string): Promise<boolean> {
  if (session.value?.doc.path === path) return true;
  loading.value = true;
  let abandoned: PDFDocumentProxy | undefined;
  try {
    const stamp = await platform.statFile(path);
    if (!stamp) throw new Error('The file no longer exists at this location.');
    const bytes = await platform.readFile(path);
    const { pdf, password } = await loadPdf(bytes);
    abandoned = pdf;
    const fingerprint = pdf.fingerprints[0] ?? '';
    const record = await recordFor(path, fingerprint);
    const fileChanged =
      !!record.stamp && (record.stamp.size !== stamp.size || record.stamp.modifiedMs !== stamp.modifiedMs);
    const base: DocRecord = { ...record, fingerprint, openedAt: Date.now() };
    await putDoc(base);
    const found = await loadNotes(base, bytes, password, fileChanged);
    // While notes are unsaved, keep the old stamp so saving can warn about
    // changes made by other programs.
    const doc: DocRecord = { ...base, dirty: found.dirty, stamp: found.dirty && record.stamp ? record.stamp : stamp };
    await putDoc(doc);
    await closeDocument();
    abandoned = undefined;
    notes.value = found.notes;
    activeNote.value = null;
    session.value = {
      doc,
      pdf,
      password,
      encrypted: found.encrypted,
      signed: found.signed,
      hidden: found.annotationIds,
    };
    return true;
  } catch (error) {
    if (!(error instanceof CancelledError)) {
      await alertUser(`Could not open ${fileName(path)}. ${error instanceof Error ? error.message : error}`);
    }
    return false;
  } finally {
    loading.value = false;
    await abandoned?.loadingTask.destroy();
  }
}

export async function closeDocument() {
  const open = session.value;
  if (!open) return;
  session.value = null;
  await open.pdf.loadingTask.destroy();
}

export function updateDoc(change: Partial<DocRecord>) {
  const open = session.value;
  if (!open) return;
  session.value = { ...open, doc: { ...open.doc, ...change } };
  void patchDoc(open.doc.id, change);
}
