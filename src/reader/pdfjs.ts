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

/**
 * Feeds pdf.js from the disk a piece at a time, so the first page does not wait
 * for the whole file. Once `bytes` is set, requests are served from memory.
 */
export class FileSource extends pdfjsLib.PDFDataRangeTransport {
  bytes: Uint8Array | null = null;
  onFailure: (error: unknown) => void = () => {};

  constructor(
    length: number,
    private read: (offset: number, length: number) => Promise<Uint8Array>,
  ) {
    super(length, null);
  }

  requestDataRange(begin: number, end: number) {
    // pdf.js takes ownership of each chunk, so it must be a copy.
    if (this.bytes) return this.onDataRange(begin, this.bytes.slice(begin, end));
    this.read(begin, end - begin).then(
      (chunk) => this.onDataRange(begin, chunk),
      (error) => this.onFailure(error),
    );
  }

  /** Hands pdf.js everything, after which the file on disk is not read again. */
  async finish(pdf: pdfjsLib.PDFDocumentProxy, bytes: Uint8Array) {
    this.bytes = bytes;
    await pdf.getData();
    this.bytes = null;
  }
}

export async function loadPdf(source: Uint8Array | FileSource) {
  let cancelled = false;
  let password: string | undefined;
  let failure: unknown;
  const { data, ...options } = documentOptions(source instanceof FileSource ? new Uint8Array() : source);
  const task = pdfjsLib.getDocument(
    source instanceof FileSource
      ? { ...options, range: source, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20 }
      : { ...options, data },
  );
  if (source instanceof FileSource) {
    source.onFailure = (error) => {
      failure = error;
      void task.destroy();
    };
  }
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
    throw cancelled ? new CancelledError() : (failure ?? error);
  }
}
