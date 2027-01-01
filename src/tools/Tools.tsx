import { useSignal } from '@preact/signals';
import { Markdown } from './Markdown';
import { Merge } from './Merge';
import { Organize } from './Organize';
import { busy, Result, result } from './shared';
import { Sign } from './Sign';
import { Split } from './Split';

const TOOLS = [
  ['merge', 'Merge', Merge],
  ['split', 'Split', Split],
  ['organize', 'Organize pages', Organize],
  ['sign', 'Sign', Sign],
  ['markdown', 'To Markdown', Markdown],
] as const;

export default function Tools() {
  const active = useSignal<(typeof TOOLS)[number][0]>('merge');
  const [, label, Tool] = TOOLS.find(([id]) => id === active.value)!;
  return (
    <div class="tools">
      <nav aria-label="Document tools" class="row">
        {TOOLS.map(([id, name]) => (
          <button aria-pressed={active.value === id} disabled={busy.value} onClick={() => ((active.value = id), (result.value = null))}>
            {name}
          </button>
        ))}
      </nav>
      <section class="tool" aria-label={label}>
        <h2>{label}</h2>
        <Tool key={active.value} />
        <Result />
      </section>
    </div>
  );
}
