import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { openInReader } from '../app';
import { platform } from '../platform';
import { CategoryTree } from './CategoryTree';
import { DragLabel, startDrag } from './drag';
import { filterEntries, tree, type Entry, type Selection, type Show, type Sort } from './filter';
import { addFiles, categories, entries, forget, load, relocate, status, tag } from './store';

/** Rows shown at once; "Show more" reveals the rest. */
const PAGE = 100;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function summary({ counts, doc }: Entry) {
  const parts = [
    counts.highlight && plural(counts.highlight, 'highlight'),
    counts.comment && plural(counts.comment, 'comment'),
    counts.quote && plural(counts.quote, 'quote'),
    !!doc.pad?.trim() && 'written notes',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No notes';
}

function Row({ entry }: { entry: Entry }) {
  const { doc, missing } = entry;
  const all = tree(categories.value);
  const assigned = all.filter((c) => doc.categoryIds.includes(c.id));
  return (
    <li
      class="doc"
      onPointerDown={(e) =>
        startDrag(e, doc.name, (target) => {
          if (target) void tag(doc.id, target, true);
        })
      }
    >
      <div class="doc-main">
        <h3>
          {doc.name}
          {doc.dirty && <span class="badge">unsaved</span>}
          {missing && <span class="badge warn">file missing</span>}
        </h3>
        <p class="hint path">{doc.path}</p>
        <p class="summary">{summary(entry)}</p>
        <div class="chips">
          {assigned.map((c) => (
            <span class="chip" key={c.id}>
              {c.name}
              <button aria-label={`Remove ${doc.name} from ${c.name}`} onClick={() => void tag(doc.id, c.id, false)}>×</button>
            </span>
          ))}
        </div>
      </div>
      <div class="doc-actions">
        {missing ? (
          <button onClick={() => void relocate(doc.id)}>Locate…</button>
        ) : (
          <button class="primary" aria-label={`Open ${doc.name}`} onClick={() => void openInReader(doc.path)}>Open</button>
        )}
        <details>
          <summary aria-label={`Categories of ${doc.name}`}>Categories</summary>
          <div class="menu">
            {all.length === 0 && <p class="hint">No categories yet.</p>}
            {all.map((c) => (
              <label key={c.id} style={{ paddingLeft: `${c.depth * 14}px` }}>
                <input
                  type="checkbox"
                  checked={doc.categoryIds.includes(c.id)}
                  onChange={(e) => void tag(doc.id, c.id, e.currentTarget.checked)}
                />
                {c.name}
              </label>
            ))}
          </div>
        </details>
        <button aria-label={`Remove ${doc.name} from library`} title="The file itself is not deleted" onClick={() => void forget(doc.id)}>
          Remove
        </button>
      </div>
    </li>
  );
}

export default function Library() {
  const text = useSignal('');
  const selection = useSignal<Selection>('all');
  const show = useSignal<Show>('all');
  const sort = useSignal<Sort>('recent');
  const limit = useSignal(PAGE);

  useEffect(() => {
    status.value = '';
    void load();
    // Category menus close like other menus: Escape, or a click elsewhere.
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      for (const menu of document.querySelectorAll<HTMLDetailsElement>('.doc details[open]')) {
        if (e instanceof KeyboardEvent || !menu.contains(e.target as Node)) menu.open = false;
      }
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, []);

  // A deleted category cannot stay selected.
  const current =
    selection.value === 'all' || selection.value === 'uncategorized' || categories.value.some((c) => c.id === selection.value)
      ? selection.value
      : 'all';
  const category = current === 'all' || current === 'uncategorized' ? undefined : current;
  const found = filterEntries(entries.value, categories.value, {
    text: text.value,
    selection: current,
    show: show.value,
    sort: sort.value,
  });

  return (
    <div class="library">
      <CategoryTree selected={current} onSelect={(s) => (selection.value = s)} />
      <section class="documents" aria-label="Documents">
        <div class="toolbar">
          <button class="primary" onClick={async () => addFiles(await platform.pickPdfs(true), category)}>Add PDFs</button>
          <button onClick={async () => addFiles(await platform.pickFolder(), category)}>Add folder</button>
          <input
            type="search"
            class="search"
            placeholder="Search names and notes"
            aria-label="Search library"
            value={text.value}
            onInput={(e) => (text.value = e.currentTarget.value)}
          />
          <select aria-label="Filter" value={show.value} onChange={(e) => (show.value = e.currentTarget.value as Show)}>
            <option value="all">Everything</option>
            <option value="annotated">With notes</option>
            <option value="commented">With comments</option>
            <option value="unsaved">Unsaved changes</option>
            <option value="missing">Missing files</option>
          </select>
          <select aria-label="Sort by" value={sort.value} onChange={(e) => (sort.value = e.currentTarget.value as Sort)}>
            <option value="recent">Recently used</option>
            <option value="added">Recently added</option>
            <option value="name">Name</option>
          </select>
        </div>
        <p role="status" class="hint count">
          {plural(found.length, 'document')}. {status.value}
        </p>
        {entries.value.length === 0 ? (
          <p class="empty">Your library is empty. Add PDFs, or drop them onto this window.</p>
        ) : (
          <ul>
            {found.slice(0, limit.value).map((entry) => (
              <Row key={entry.doc.id} entry={entry} />
            ))}
          </ul>
        )}
        {found.length > limit.value && <button onClick={() => (limit.value += PAGE)}>Show more</button>}
      </section>
      <DragLabel />
    </div>
  );
}
