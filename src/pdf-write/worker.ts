import { readAnnotations, writeAnnotations } from './annotations';
import { mergePdfs, organizePdf, signPdf, splitPdf } from './ops';

export const operations = { readAnnotations, writeAnnotations, mergePdfs, splitPdf, organizePdf, signPdf };

self.onmessage = async (e: MessageEvent<{ id: number; op: keyof typeof operations; args: unknown[] }>) => {
  const { id, op, args } = e.data;
  try {
    const run = operations[op] as (...a: unknown[]) => Promise<unknown>;
    self.postMessage({ id, result: await run(...args) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
