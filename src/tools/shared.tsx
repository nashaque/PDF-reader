// Pieces used by several document tools.
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { openInReader } from '../app';
import { fileName, platform } from '../platform';
import { loadPdf, type PDFDocumentProxy } from '../reader/pdfjs';
import { closeDocument, session } from '../reader/session';
import { alertUser } from '../ui/dialog';

export const busy = signal(false);
export const result = signal<{ message: string; path?: string } | null>(null);

export async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  result.value = null;
  try {
    await work();
  } catch (error) {
    await alertUser(error instanceof Error ? error.message : String(error));
  } finally {
    busy.value = false;
  }
}

/** Writes a tool's output, closing the reader first if it shows that file. */
export async function writeOutput(path: string, bytes: Uint8Array) {
  if (session.value?.doc.path === path) await closeDocument();
  await platform.writeFile(path, bytes);
}

export async function saveResult(bytes: Uint8Array, defaultName: string) {
  const path = await platform.pickSavePath(defaultName);
  if (!path) return;
  await writeOutput(path, bytes);
  result.value = { message: `Saved ${fileName(path)}.`, path };
}

export function Result() {
  const done = result.value;
  return (
    <p role="status" class="result">
      {busy.value ? 'Working…' : done?.message}
      {!busy.value && done?.path && <button onClick={() => void openInReader(done.path!)}>Open result</button>}
    </p>
  );
}

export interface Source {
  path: string;
  name: string;
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
}

export async function loadSource(path: string): Promise<Source> {
  const bytes = await platform.readFile(path);
  const { pdf, password } = await loadPdf(bytes);
  if (password !== undefined) {
    await pdf.loadingTask.destroy();
    throw new Error('Password-protected PDFs are not supported by these tools.');
  }
  return { path, name: fileName(path), bytes, pdf };
}

export function SourcePicker({ source, onPick }: { source: Source | null; onPick: (s: Source) => void }) {
  const choose = (path: string | undefined) => path && void run(async () => onPick(await loadSource(path)));
  const open = session.value;
  return (
    <div class="row">
      <button class="primary" onClick={async () => choose((await platform.pickPdfs(false))[0])}>Choose PDF</button>
      {open && <button onClick={() => choose(open.doc.path)}>Use {open.doc.name}</button>}
      {source && (
        <span>
          <strong>{source.name}</strong> · {source.pdf.numPages} pages
        </span>
      )}
      {open?.doc.dirty && source?.path === open.doc.path && (
        <span class="hint">Highlights not yet saved into the file are not included.</span>
      )}
    </div>
  );
}

/** A page preview, rendered only once it scrolls near the viewport. */
export function Thumbnail({ pdf, page, turn = 0, width = 120 }: { pdf: PDFDocumentProxy; page: number; turn?: number; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | undefined;
    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        try {
          const loaded = await pdf.getPage(page);
          if (cancelled) return;
          const rotation = (loaded.rotate + turn + 360) % 360;
          const base = loaded.getViewport({ scale: 1, rotation });
          const viewport = loaded.getViewport({ scale: (width * devicePixelRatio) / base.width, rotation });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          task = loaded.render({ canvas, viewport });
          await task.promise;
          canvas.dataset.rendered = 'true';
        } catch {
          // Cancelled, or the document was closed.
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(canvas);
    return () => {
      cancelled = true;
      observer.disconnect();
      task?.cancel();
    };
  }, [pdf, page, turn, width]);
  return <canvas ref={ref} class="thumb" style={{ width: `${width}px` }} aria-hidden="true" />;
}

/** Frees a tool's preview document when it is replaced or the tool closes. */
export function useDispose(source: Source | null) {
  useEffect(() => () => void source?.pdf.loadingTask.destroy(), [source]);
}
