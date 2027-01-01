import { readAnnotations, writeAnnotations } from './annotations';
import { mergePdfs, organizePdf, signPdf, splitPdf } from './ops';

export const operations = { readAnnotations, writeAnnotations, mergePdfs, splitPdf, organizePdf, signPdf };

/** The memory behind every byte array in a result, each listed once. */
function buffersIn(value: unknown, out = new Set<ArrayBuffer>()) {
  if (value instanceof Uint8Array) out.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) buffersIn(item, out);
  return out;
}

self.onmessage = async (e: MessageEvent<{ id: number; op: keyof typeof operations; args: unknown[] }>) => {
  const { id, op, args } = e.data;
  try {
    const run = operations[op] as (...a: unknown[]) => Promise<unknown>;
    const result = await run(...args);
    // Transferred, so a large PDF is not held twice while it crosses over.
    self.postMessage({ id, result }, { transfer: [...buffersIn(result)] });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
