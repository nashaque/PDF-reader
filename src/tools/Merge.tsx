import { useSignal } from '@preact/signals';
import { pdfTask } from '../pdf-write/client';
import { fileName, platform } from '../platform';
import { loadPdf } from '../reader/pdfjs';
import { confirmIfSigned, run, saveResult } from './shared';

export function Merge() {
  const files = useSignal<{ key: string; path: string }[]>([]);

  const add = async () => {
    const paths = await platform.pickPdfs(true);
    files.value = [...files.value, ...paths.map((path) => ({ key: crypto.randomUUID(), path }))];
  };

  const move = (index: number, by: number) => {
    const next = [...files.value];
    next.splice(index + by, 0, ...next.splice(index, 1));
    files.value = next;
  };

  const merge = () =>
    run(async () => {
      const inputs = await Promise.all(
        files.value.map(async ({ path }) => ({ name: fileName(path), bytes: await platform.readFile(path) })),
      );
      for (const { name, bytes } of inputs) {
        const { pdf } = await loadPdf(bytes);
        const go = await confirmIfSigned(pdf, name);
        await pdf.loadingTask.destroy();
        if (!go) return;
      }
      await saveResult(await pdfTask('mergePdfs', inputs), 'merged.pdf', files.value.map((f) => f.path));
    });

  return (
    <>
      <p class="hint">Files are joined from top to bottom. Bookmarks, fillable form fields and the written notes pad are not carried over.</p>
      <ol class="file-list">
        {files.value.map((file, i) => {
          const name = fileName(file.path);
          return (
            <li key={file.key}>
              <span>{name}</span>
              <button aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button aria-label={`Move ${name} down`} disabled={i === files.value.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button aria-label={`Remove ${name}`} onClick={() => (files.value = files.value.filter((f) => f !== file))}>×</button>
            </li>
          );
        })}
      </ol>
      <div class="row">
        <button onClick={add}>Add PDFs</button>
        <button class="primary" disabled={files.value.length < 2} onClick={merge}>Merge and save…</button>
      </div>
    </>
  );
}
