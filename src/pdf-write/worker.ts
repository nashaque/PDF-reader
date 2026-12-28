import { readAnnotations, writeAnnotations } from './annotations';

export const operations = { readAnnotations, writeAnnotations };

self.onmessage = async (e: MessageEvent<{ id: number; op: keyof typeof operations; args: unknown[] }>) => {
  const { id, op, args } = e.data;
  try {
    const run = operations[op] as (...a: unknown[]) => Promise<unknown>;
    self.postMessage({ id, result: await run(...args) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
