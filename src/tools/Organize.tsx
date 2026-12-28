import { useSignal } from '@preact/signals';
import { DragLabel, dragging, startDrag } from '../library/drag';
import { pdfTask } from '../pdf-write/client';
import type { PagePlan } from '../pdf-write/ops';
import { baseName } from '../platform';
import { run, saveResult, SourcePicker, Thumbnail, useDispose, type Source } from './shared';

export function Organize() {
  const source = useSignal<Source | null>(null);
  const plan = useSignal<PagePlan[]>([]);
  const announce = useSignal('');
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
    const label = to < from ? 'earlier' : 'later';
    announce.value = `Page ${next[to].page} moved to position ${to + 1} of ${next.length}.`;
    focusOn(next[to].page, label);
  };
  /** Removing or moving a button would otherwise drop keyboard focus. */
  const focusOn = (page: number, preferred: string) =>
    requestAnimationFrame(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-page="${page}"] button:not(:disabled)`)];
      (buttons.find((b) => b.dataset.role === preferred) ?? buttons[0])?.focus();
    });
  const remove = (index: number) => {
    const gone = plan.value[index].page;
    plan.value = plan.value.filter((_, j) => j !== index);
    announce.value = `Page ${gone} deleted. ${plan.value.length} pages left.`;
    focusOn(plan.value[Math.min(index, plan.value.length - 1)].page, 'delete');
  };

  const save = () =>
    run(async () => {
      const { bytes, name } = source.value!;
      await saveResult(await pdfTask('organizePdf', bytes, plan.value), `${baseName(name)}-edited.pdf`, [source.value!.path]);
    });

  const drag = dragging.value;
  return (
    <>
      <SourcePicker source={source.value} onPick={pick} />
      {source.value && (
        <>
          <p class="hint">
            Drag pages to reorder them, or use the arrow buttons. The original file is not changed. Bookmarks, fillable
            form fields and the written notes pad are not carried over.
          </p>
          <p class="visually-hidden" role="status">{announce.value}</p>
          <ol class="pages">
            {plan.value.map((p, i) => (
              <li
                key={p.page}
                data-page={p.page}
                data-drop={String(i)}
                class={drag?.over === String(i) ? 'drop' : ''}
                onPointerDown={(e) => startDrag(e, `Page ${p.page}`, (target) => target !== '' && move(i, Number(target)))}
              >
                <div class="thumb-frame">
                  <Thumbnail pdf={source.value!.pdf} page={p.page} turn={p.turn} />
                </div>
                <span>Page {p.page}</span>
                <div>
                  <button data-role="earlier" aria-label={`Move page ${p.page} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>←</button>
                  <button aria-label={`Rotate page ${p.page}`} title="Rotate clockwise" onClick={() => change(i, 90)}>↻</button>
                  <button
                    data-role="delete"
                    aria-label={`Delete page ${p.page}`}
                    disabled={plan.value.length === 1}
                    onClick={() => remove(i)}
                  >
                    ×
                  </button>
                  <button data-role="later" aria-label={`Move page ${p.page} later`} disabled={i === plan.value.length - 1} onClick={() => move(i, i + 1)}>→</button>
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
      <DragLabel />
    </>
  );
}
