import { useSignal } from '@preact/signals';
import { dragging, startDrag } from '../library/drag';
import { pdfTask } from '../pdf-write/client';
import type { PagePlan } from '../pdf-write/ops';
import { baseName } from '../platform';
import { run, saveResult, SourcePicker, Thumbnail, useDispose, type Source } from './shared';

export function Organize() {
  const source = useSignal<Source | null>(null);
  const plan = useSignal<PagePlan[]>([]);
  useDispose(source.value);

  const pick = (next: Source) => {
    source.value = next;
    plan.value = Array.from({ length: next.pdf.numPages }, (_, i) => ({ page: i + 1, turn: 0 }));
  };
  const change = (index: number, turn: number) =>
    (plan.value = plan.value.map((p, i) => (i === index ? { ...p, turn: (p.turn + turn + 360) % 360 } : p)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= plan.value.length) return;
    const next = [...plan.value];
    next.splice(to, 0, ...next.splice(from, 1));
    plan.value = next;
  };

  const save = () =>
    run(async () => {
      const { bytes, name } = source.value!;
      await saveResult(await pdfTask('organizePdf', bytes, plan.value), `${baseName(name)}-edited.pdf`);
    });

  const drag = dragging.value;
  return (
    <>
      <SourcePicker source={source.value} onPick={pick} />
      {source.value && (
        <>
          <p class="hint">Drag pages to reorder them, or use the arrow buttons. The original file is not changed.</p>
          <ol class="pages">
            {plan.value.map((p, i) => (
              <li
                key={p.page}
                data-drop={String(i)}
                class={drag?.over === String(i) ? 'drop' : ''}
                onPointerDown={(e) => startDrag(e, `Page ${p.page}`, (target) => target !== '' && move(i, Number(target)))}
              >
                <div class="thumb-frame">
                  <Thumbnail pdf={source.value!.pdf} page={p.page} turn={p.turn} />
                </div>
                <span>Page {p.page}</span>
                <div>
                  <button aria-label={`Move page ${p.page} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>←</button>
                  <button aria-label={`Rotate page ${p.page}`} title="Rotate clockwise" onClick={() => change(i, 90)}>↻</button>
                  <button
                    aria-label={`Delete page ${p.page}`}
                    disabled={plan.value.length === 1}
                    onClick={() => (plan.value = plan.value.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                  <button aria-label={`Move page ${p.page} later`} disabled={i === plan.value.length - 1} onClick={() => move(i, i + 1)}>→</button>
                </div>
              </li>
            ))}
          </ol>
          <div class="row">
            <button onClick={() => pick(source.value!)}>Reset</button>
            <button class="primary" onClick={save}>Save new PDF…</button>
          </div>
        </>
      )}
      {drag && (
        <div class="drag-label" style={{ left: `${drag.x + 12}px`, top: `${drag.y + 12}px` }}>
          {drag.label}
        </div>
      )}
    </>
  );
}
