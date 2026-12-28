// pdf-lib work runs in a worker that is only loaded when first needed.
import type { operations } from './worker';

type Operations = typeof operations;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function start() {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error !== undefined) job?.reject(new Error(data.error));
    else job?.resolve(data.result);
  };
  w.onerror = () => failAll('The PDF worker stopped unexpectedly.');
  return w;
}

function failAll(reason: string) {
  for (const job of waiting.values()) job.reject(new Error(reason));
  waiting.clear();
  worker?.terminate();
  worker = undefined;
}

/** Gives up on a task that has stalled; the next one starts a fresh worker. */
export const resetPdfWorker = () => failAll('The PDF took too long to process.');

export function pdfTask<K extends keyof Operations>(
  op: K,
  ...args: Parameters<Operations[K]>
): ReturnType<Operations[K]> {
  worker ??= start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, op, args });
  }) as ReturnType<Operations[K]>;
}
