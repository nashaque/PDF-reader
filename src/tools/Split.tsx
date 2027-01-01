import { useSignal } from '@preact/signals';
import { pdfTask } from '../pdf-write/client';
import { parsePages, parseRanges } from '../pdf-write/ranges';
import { baseName, platform } from '../platform';
import { result, run, saveResult, SourcePicker, useDispose, writeOutput, type Source } from './shared';

type Mode = 'extract' | 'ranges' | 'every';

export function Split() {
  const source = useSignal<Source | null>(null);
  const mode = useSignal<Mode>('extract');
  const spec = useSignal('');
  const every = useSignal(1);
  useDispose(source.value);

  const split = () =>
    run(async () => {
      const { bytes, name, pdf } = source.value!;
      const total = pdf.numPages;
      if (mode.value === 'extract') {
        const [out] = await pdfTask('splitPdf', bytes, [parsePages(spec.value, total)]);
        await saveResult(out, `${baseName(name)}-pages.pdf`, [source.value!.path]);
        return;
      }
      let groups: number[][];
      if (mode.value === 'ranges') groups = parseRanges(spec.value, total);
      else {
        const size = Math.floor(every.value);
        if (!(size >= 1)) throw new Error('Enter how many pages each file should have.');
        groups = Array.from({ length: Math.ceil(total / size) }, (_, i) =>
          Array.from({ length: Math.min(size, total - i * size) }, (_, j) => i * size + j + 1),
        );
      }
      const paths = await platform.pickOutputs(baseName(name), groups.length);
      if (!paths.length) return;
      const outputs = await pdfTask('splitPdf', bytes, groups);
      for (const [i, out] of outputs.entries()) await writeOutput(paths[i], out);
      result.value = { message: `Saved ${outputs.length} files.`, path: paths[0] };
    });

  return (
    <>
      <SourcePicker source={source.value} onPick={(s) => (source.value = s)} />
      <p class="hint">Bookmarks, fillable form fields and the written notes pad are not carried over to the new files.</p>
      <fieldset>
        <legend>How to split</legend>
        {(
          [
            ['extract', 'Extract pages into one new file'],
            ['ranges', 'One file for each range'],
            ['every', 'One file every few pages'],
          ] as const
        ).map(([value, label]) => (
          <label>
            <input type="radio" name="split-mode" checked={mode.value === value} onChange={() => (mode.value = value)} />
            {label}
          </label>
        ))}
      </fieldset>
      {mode.value === 'every' ? (
        <label class="row">
          Pages per file
          <input type="number" min={1} value={every.value} onInput={(e) => (every.value = Number(e.currentTarget.value))} />
        </label>
      ) : (
        <label class="row">
          Pages
          <input type="text" placeholder="1-3, 5, 8-" value={spec.value} onInput={(e) => (spec.value = e.currentTarget.value)} />
        </label>
      )}
      <div class="row">
        <button class="primary" disabled={!source.value} onClick={split}>Split and save…</button>
      </div>
    </>
  );
}
