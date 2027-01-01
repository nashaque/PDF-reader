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
    // Larger pictures are left blank rather than allowed to exhaust memory.
    maxImageSize: 1 << 28,
  };
}

export const fingerprintOf = (pdf: pdfjsLib.PDFDocumentProxy) => pdf.fingerprints[0] ?? '';

/** Also true for files that open without a password but restrict editing. */
export async function isEncrypted(pdf: pdfjsLib.PDFDocumentProxy) {
  const { info } = await pdf.getMetadata();
  return !!(info as { EncryptFilterName?: string }).EncryptFilterName;
}

/** No more than the shell returns from one read (see `read_range`). */
const PIECE = 8 << 20;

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
    this.readAll(begin, end - begin).then(
      (chunk) => this.onDataRange(begin, chunk),
      (error) => this.onFailure(error),
    );
  }

  /** One object, such as a scanned page, can exceed what a single read returns. */
  private async readAll(begin: number, length: number) {
    const out = new Uint8Array(length);
    for (let done = 0; done < length; done += PIECE) {
      const want = Math.min(PIECE, length - done);
      const piece = await this.read(begin + done, want);
      if (piece.length !== want) throw new Error('The file changed while it was being read.');
      out.set(piece, done);
    }
    return out;
  }

  /** Hands pdf.js everything, after which the file on disk is not read again. */
  async finish(pdf: pdfjsLib.PDFDocumentProxy, bytes: Uint8Array) {
    this.bytes = bytes;
    await pdf.getData();
    this.bytes = null;
  }
}

/** `quiet` fails on a protected file instead of asking for its password. */
export async function loadPdf(source: Uint8Array | FileSource, known?: string, quiet = false) {
  let cancelled = false;
  let password: string | undefined;
  // Destroying a task does not settle its promise, so a failed read needs its own.
  let fail: (error: unknown) => void = () => {};
  const readFailed = new Promise<never>((_, reject) => (fail = reject));
  const { data, ...options } = documentOptions(source instanceof FileSource ? new Uint8Array() : source);
  const task = pdfjsLib.getDocument(
    source instanceof FileSource
      ? { ...options, range: source, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20 }
      : { ...options, data },
  );
  if (source instanceof FileSource) {
    source.onFailure = (error) => {
      fail(error instanceof Error ? error : new Error(String(error)));
      void task.destroy();
    };
  }
  if (!quiet) task.onPassword = async (update: (p: string) => void, reason: number) => {
    // The remembered one is tried once; if the file has changed, ask.
    if (known !== undefined && reason === 1) {
      password = known;
      return update(known);
    }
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
    const pdf = await Promise.race([task.promise, readFailed]);
    return { pdf, password };
  } catch (error) {
    throw cancelled ? new CancelledError() : error;
  }
}
