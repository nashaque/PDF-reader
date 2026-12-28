// The document currently open in the reader.
import { signal } from '@preact/signals';
import { docByPath, docsByFingerprint, newDoc, notesFor, patchDoc, putDoc, replaceNotes, type DocRecord } from '../db/db';
import type { AnnotationReport } from '../pdf-write/annotations';
import { pdfTask } from '../pdf-write/client';
import type { Note } from '../pdf-write/types';
import { fileName, platform } from '../platform';
import { alertUser, choose } from '../ui/dialog';
import { activeNote, notes } from './notes';
import { CancelledError, fingerprintOf, isEncrypted, loadPdf, type PDFDocumentProxy } from './pdfjs';

export interface Session {
  doc: DocRecord;
  pdf: PDFDocumentProxy;
  /** Password-protected files are never rewritten. */
  encrypted: boolean;
  signed: boolean;
  /** The app's own annotations in the loaded file, which the viewer hides. */
  hidden: string[];
}

export const session = signal<Session | null>(null);
export const loading = signal(false);

let queue: Promise<unknown> = Promise.resolve();

/**
 * Opening, closing and saving run one at a time, so the open document cannot
 * change under a save that is waiting on a dialog or the disk.
 */
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}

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
async function loadNotes(
  doc: DocRecord,
  report: AnnotationReport | null,
  encrypted: boolean,
  fileChanged: boolean,
  differentContent: boolean,
) {
  const local: Note[] = (await notesFor(doc.id)).map(({ docId: _, ...note }) => note);
  if (!report) return { notes: local, annotationIds: [], signed: false, dirty: doc.dirty };

  // Never discard stored notes just because the file was replaced by a copy
  // without them: keep them and mark them as not yet saved.
  const lost = fileChanged && !report.notes.length && local.length > 0;
  let useLocal = encrypted ? local.length > 0 : doc.dirty || lost;
  if (useLocal && !encrypted && differentContent) {
    const picked = await choose(
      `The file at this location has different contents from the one your ${local.length} unsaved notes were made on. Put them on this file?`,
      [
        { label: 'Discard them', value: 'discard' },
        { label: 'Keep them', value: 'keep', primary: true },
      ],
    );
    useLocal = picked !== 'discard';
  }
  if (!useLocal) await replaceNotes(doc.id, report.notes);
  return {
    ...report,
    notes: useLocal ? local : report.notes,
    dirty: useLocal && !encrypted ? true : false,
  };
}

let latestRequest = 0;

/** A newer request supersedes any that is still waiting its turn. */
export function openDocument(path: string): Promise<boolean> {
  const request = ++latestRequest;
  return exclusive(async () => (request === latestRequest ? open(path) : false));
}

async function open(path: string): Promise<boolean> {
  if (session.value?.doc.path === path) return true;
  loading.value = true;
  let abandoned: PDFDocumentProxy | undefined;
  try {
    const stamp = await platform.statFile(path);
    if (!stamp) throw new Error('The file no longer exists at this location.');
    const bytes = await platform.readFile(path);
    // Read the app's annotations while pdf.js parses, not after it.
    const early = pdfTask('readAnnotations', bytes).catch(() => null);
    const { pdf, password } = await loadPdf(bytes);
    abandoned = pdf;
    const encrypted = password !== undefined || (await isEncrypted(pdf));
    const fingerprint = fingerprintOf(pdf);
    const record = await recordFor(path, fingerprint);
    const fileChanged =
      !!record.stamp && (record.stamp.size !== stamp.size || record.stamp.modifiedMs !== stamp.modifiedMs);
    const differentContent = fileChanged && !!record.fingerprint && record.fingerprint !== fingerprint;
    const openedAt = Date.now();
    // Only write the fields that opening changes: the library may be editing others.
    if (record.openedAt || (await docByPath(path))) await patchDoc(record.id, { path, name: record.name, openedAt });
    else await putDoc({ ...record, openedAt });
    const reading = encrypted
      ? pdfTask('readAnnotations', bytes, password ?? '').catch(() => null)
      : early;
    const found = await loadNotes(record, await reading, encrypted, fileChanged, differentContent);
    const change = {
      fingerprint,
      dirty: found.dirty,
      // While notes are unsaved, keep the old stamp so saving can warn about
      // changes made by other programs.
      stamp: found.dirty && record.stamp ? record.stamp : stamp,
    };
    await patchDoc(record.id, change);
    const doc: DocRecord = { ...record, ...change, openedAt };
    await close();
    abandoned = undefined;
    notes.value = found.notes;
    activeNote.value = null;
    session.value = { doc, pdf, encrypted, signed: found.signed, hidden: found.annotationIds };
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

async function close() {
  const current = session.value;
  if (!current) return;
  session.value = null;
  await current.pdf.loadingTask.destroy();
}

export const closeDocument = () => exclusive(close);

export function updateDoc(change: Partial<DocRecord>) {
  const current = session.value;
  if (!current) return;
  session.value = { ...current, doc: { ...current.doc, ...change } };
  void patchDoc(current.doc.id, change);
}
