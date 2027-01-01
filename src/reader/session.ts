// The document currently open in the reader.
import { signal } from '@preact/signals';
import { docByPath, docsByFingerprint, newDoc, notesFor, patchDoc, putDoc, storeNotes, type DocRecord } from '../db/db';
import type { AnnotationReport } from '../pdf-write/annotations';
import { pdfTask, resetPdfWorker } from '../pdf-write/client';
import type { Note } from '../pdf-write/types';
import { fileName, platform } from '../platform';
import { alertUser, choose } from '../ui/dialog';
import { activeNote, flushPad, notes, pad, padCursor, padTime } from './notes';
import { migrateNotes } from './pad';
import { CancelledError, FileSource, fingerprintOf, isEncrypted, loadPdf, type PDFDocumentProxy } from './pdfjs';

export interface Session {
  doc: DocRecord;
  pdf: PDFDocumentProxy;
  /** Password-protected files are never rewritten. */
  encrypted: boolean;
  signed: boolean;
  /** The app's own annotations in the loaded file, which the viewer hides. */
  hidden: string[];
  /** False while the file's notes are still being read; nothing can be edited. */
  ready: boolean;
  /** Reading them failed; opening again retries. */
  failed?: boolean;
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
  const localPad = doc.pad ?? '';
  if (!report) {
    const moved = migrateNotes(local, localPad);
    await storeNotes(doc.id, moved.notes, moved.pad);
    return { notes: moved.notes, pad: moved.pad, annotationIds: [], signed: false, dirty: doc.dirty };
  }

  // Never discard stored notes or writing just because the file was replaced by
  // a copy without them: keep them and mark them as not yet saved.
  const lostNotes = fileChanged && !report.notes.length && local.length > 0;
  const lostPad = fileChanged && !report.pad && localPad !== '';
  const stored = local.length > 0 || localPad !== '';
  let keepNotes = encrypted ? stored : doc.dirty || lostNotes;
  let keepPad = encrypted ? stored : doc.dirty || lostPad;
  if ((keepNotes || keepPad) && !encrypted && differentContent) {
    const picked = await choose(
      'The file at this location has different contents from the one your unsaved notes and highlights were made on. Put them on this file?',
      [
        { label: 'Discard them', value: 'discard' },
        { label: 'Keep them', value: 'keep', primary: true },
      ],
    );
    if (picked === 'discard') keepNotes = keepPad = false;
  }
  const moved = migrateNotes(keepNotes ? local : report.notes, keepPad ? localPad : report.pad);
  await storeNotes(doc.id, moved.notes, moved.pad);
  return {
    ...report,
    notes: moved.notes,
    pad: moved.pad,
    dirty: (keepNotes || keepPad || moved.moved) && !encrypted,
  };
}

/** Longest the notes of a file may take to load before offering a retry. */
const PATIENCE = 90_000;

function within<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      resetPdfWorker();
      reject(new Error('This is taking too long.'));
    }, PATIENCE);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let drawn = () => {};
/** The viewer reports its first drawn page. */
export const pageDrawn = () => drawn();

/** Reading a big file whole keeps the window busy, so the first page goes first. */
const firstPage = () =>
  new Promise<void>((resolve) => {
    drawn = resolve;
    setTimeout(resolve, 5000);
  });

let latestRequest = 0;

/** Passwords of open tabs, so switching back does not ask again. Memory only. */
const passwords = new Map<string, string>();
export const forgetPassword = (path: string) => void passwords.delete(path);

/**
 * Resolves as soon as the pages can be shown; reading the notes carries on in
 * the same turn of the queue. A newer request supersedes any still waiting.
 */
export function openDocument(path: string): Promise<boolean> {
  const request = ++latestRequest;
  return new Promise((shown) => {
    void exclusive(async () => {
      if (request !== latestRequest) return shown(false);
      await open(path, shown);
    });
  });
}

async function open(path: string, shown: (ok: boolean) => void): Promise<void> {
  if (session.value?.doc.path === path && session.value.ready) return shown(true);
  loading.value = true;
  let abandoned: PDFDocumentProxy | undefined;
  let visible = false;
  try {
    const stamp = await platform.statFile(path);
    if (!stamp) throw new Error('The file no longer exists at this location.');
    const source = new FileSource(stamp.size, (offset, length) => platform.readRange(path, offset, length));
    const { pdf, password } = await loadPdf(source, passwords.get(path));
    abandoned = pdf;
    const encrypted = password !== undefined || (await isEncrypted(pdf));
    const fingerprint = fingerprintOf(pdf);
    const record = await recordFor(path, fingerprint);
    const openedAt = Date.now();
    // Only write the fields that opening changes: the library may be editing others.
    if (record.openedAt || (await docByPath(path))) await patchDoc(record.id, { path, name: record.name, openedAt });
    else await putDoc({ ...record, openedAt });
    await close();
    abandoned = undefined;
    if (password !== undefined) passwords.set(path, password);
    notes.value = [];
    pad.value = '';
    padTime.value = 0;
    padCursor.at = undefined;
    activeNote.value = null;
    session.value = { doc: { ...record, openedAt }, pdf, encrypted, signed: false, hidden: [], ready: false };
    loading.value = false;
    const waited = firstPage();
    visible = true;
    shown(true);

    await waited;
    const bytes = await within(platform.readFile(path));
    const now = await platform.statFile(path);
    if (!now || now.size !== stamp.size || now.modifiedMs !== stamp.modifiedMs || bytes.length !== stamp.size) {
      throw new Error('The file changed while it was being opened.');
    }
    let report: AnnotationReport | null = null;
    try {
      report = await within(pdfTask('readAnnotations', bytes, encrypted ? (password ?? '') : undefined));
    } catch (error) {
      // A protected file is never written, so going without its notes is safe.
      // Any other file stays read-only: saving unread could erase what is in it.
      if (!encrypted) throw error;
    }
    await within(source.finish(pdf, bytes));
    const fileChanged =
      !!record.stamp && (record.stamp.size !== stamp.size || record.stamp.modifiedMs !== stamp.modifiedMs);
    const differentContent = fileChanged && !!record.fingerprint && record.fingerprint !== fingerprint;
    const found = await loadNotes(record, report, encrypted, fileChanged, differentContent);
    const change = {
      fingerprint,
      pad: found.pad,
      dirty: found.dirty,
      // While notes are unsaved, keep the old stamp so saving can warn about
      // changes made by other programs.
      stamp: found.dirty && record.stamp ? record.stamp : stamp,
    };
    await patchDoc(record.id, change);
    const current = session.value!;
    notes.value = found.notes;
    pad.value = found.pad;
    padTime.value = found.pad && found.pad === record.pad ? (record.padUpdatedAt ?? 0) : 0;
    session.value = {
      ...current,
      doc: { ...current.doc, ...change },
      signed: found.signed,
      hidden: found.annotationIds,
      ready: true,
    };
    void import('../library/metadata').then((m) => m.learn(pdf, record.id)).catch(() => {});
  } catch (error) {
    if (visible && session.value) {
      // The pages stay readable; the reader offers to try again.
      session.value = { ...session.value, failed: true };
    } else if (!(error instanceof CancelledError)) {
      await alertUser(`Could not open ${fileName(path)}. ${error instanceof Error ? error.message : error}`);
    }
    shown(false);
  } finally {
    loading.value = false;
    await abandoned?.loadingTask.destroy();
  }
}

async function close() {
  const current = session.value;
  if (!current) return;
  await flushPad();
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

/**
 * Stores where the reader is without announcing a change: it happens at every
 * page turn and zoom step, and nothing on screen reads it from here.
 */
export function remember(change: Partial<Pick<DocRecord, 'lastPage' | 'scale' | 'bookScale' | 'gridScale'>>) {
  const current = session.value;
  if (!current) return;
  Object.assign(current.doc, change);
  void patchDoc(current.doc.id, change);
}
