// The document currently open in the reader.
import { signal } from '@preact/signals';
import { docByPath, docsByFingerprint, newDoc, patchDoc, putDoc, type DocRecord } from '../db/db';
import { fileName, platform } from '../platform';
import { alertUser } from '../ui/dialog';
import { CancelledError, loadPdf, type PDFDocumentProxy } from './pdfjs';

export interface Session {
  doc: DocRecord;
  pdf: PDFDocumentProxy;
  password?: string;
}

export const session = signal<Session | null>(null);
export const loading = signal(false);

/** Finds the library record for a file, following it if it was moved. */
async function recordFor(path: string, fingerprint: string): Promise<DocRecord> {
  const known = await docByPath(path);
  if (known) return known;
  for (const candidate of await docsByFingerprint(fingerprint)) {
    const stillThere = await platform.statFile(candidate.path).catch(() => null);
    if (!stillThere) return { ...candidate, path, name: fileName(path) };
  }
  return newDoc(path, fileName(path));
}

export async function openDocument(path: string): Promise<boolean> {
  if (session.value?.doc.path === path) return true;
  loading.value = true;
  try {
    const stamp = await platform.statFile(path);
    if (!stamp) throw new Error('The file no longer exists at this location.');
    const bytes = await platform.readFile(path);
    const { pdf, password } = await loadPdf(bytes);
    const fingerprint = pdf.fingerprints[0] ?? '';
    const record = await recordFor(path, fingerprint);
    const doc: DocRecord = { ...record, fingerprint, openedAt: Date.now(), stamp: record.dirty ? record.stamp : stamp };
    await putDoc(doc);
    await closeDocument();
    session.value = { doc, pdf, password };
    return true;
  } catch (error) {
    if (!(error instanceof CancelledError)) {
      await alertUser(`Could not open ${fileName(path)}. ${error instanceof Error ? error.message : error}`);
    }
    return false;
  } finally {
    loading.value = false;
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
