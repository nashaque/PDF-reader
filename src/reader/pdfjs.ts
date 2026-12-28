// The one place that loads pdf.js. The "legacy" build is used because system
// webviews lag behind the newest JavaScript.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { promptText } from '../ui/dialog';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
// The viewer components look the library up on the global object.
(globalThis as Record<string, unknown>).pdfjsLib = pdfjsLib;

export { pdfjsLib };
export type PDFDocumentProxy = pdfjsLib.PDFDocumentProxy;

const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

export class CancelledError extends Error {}

/** Shared by every place that parses a PDF, so none misses a decoder or font. */
export function documentOptions(data: Uint8Array) {
  return {
    // pdf.js transfers the buffer to its worker, so hand it a copy.
    data: data.slice(),
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
  };
}

export const fingerprintOf = (pdf: pdfjsLib.PDFDocumentProxy) => pdf.fingerprints[0] ?? '';

/** Also true for files that open without a password but restrict editing. */
export async function isEncrypted(pdf: pdfjsLib.PDFDocumentProxy) {
  const { info } = await pdf.getMetadata();
  return !!(info as { EncryptFilterName?: string }).EncryptFilterName;
}

export async function loadPdf(data: Uint8Array) {
  let cancelled = false;
  let password: string | undefined;
  const task = pdfjsLib.getDocument(documentOptions(data));
  task.onPassword = async (update: (p: string) => void, reason: number) => {
    const message = reason === 2 ? 'Incorrect password. Try again:' : 'This PDF is protected. Enter its password:';
    const entered = await promptText(message, '', 'password');
    if (entered === null) {
      cancelled = true;
      void task.destroy();
    } else {
      password = entered;
      update(entered);
    }
  };
  try {
    const pdf = await task.promise;
    return { pdf, password };
  } catch (error) {
    throw cancelled ? new CancelledError() : error;
  }
}
