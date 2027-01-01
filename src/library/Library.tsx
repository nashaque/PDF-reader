import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { openInReader } from '../app';
import { platform } from '../platform';
import { CategoryTree } from './CategoryTree';
import { DragLabel, startDrag } from './drag';
import type { DocRecord } from '../db/db';
import { allTags, filterEntries, tree, type Entry, type Selection, type Show, type Sort } from './filter';
import { addFiles, categories, entries, fillDetails, filling, forget, load, relocate, status, tag } from './store';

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

function Row({ entry, onDetails, onTag }: { entry: Entry; onDetails: () => void; onTag: (tag: string) => void }) {
  const { doc, missing } = entry;
  const all = tree(categories.value);
  const about = doc.details;
  const byline = [about?.authors, about?.year, about?.journal].filter(Boolean).join(' · ');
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
          {about?.title || doc.name}
          {doc.dirty && <span class="badge">unsaved</span>}
          {missing && <span class="badge warn">file missing</span>}
        </h3>
        {about?.title && <p class="file-name">{doc.name}</p>}
        {byline && <p class="byline">{byline}</p>}
        <p class="hint path">{doc.path}</p>
        <p class="summary">{summary(entry)}</p>
        <div class="chips">
          {assigned.map((c) => (
            <span class="chip" key={c.id}>
              {c.name}
              <button aria-label={`Remove ${doc.name} from ${c.name}`} onClick={() => void tag(doc.id, c.id, false)}>×</button>
            </span>
          ))}
          {about?.tags.map((t) => (
            <button key={t} class="tag" title="Show everything with this tag" onClick={() => onTag(t)}>#{t}</button>
          ))}
        </div>
      </div>
      <div class="doc-actions">
        {missing ? (
          <button onClick={() => void relocate(doc.id)}>Locate…</button>
        ) : (
          <button class="primary" aria-label={`Open ${doc.name}`} onClick={() => void openInReader(doc.path)}>Open</button>
        )}
        <button aria-label={`Details of ${doc.name}`} onClick={onDetails}>Details</button>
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
  const tagged = useSignal('');
  const editing = useSignal<DocRecord | null>(null);
  const DetailsForm = useSignal<typeof import('./Details').default | null>(null);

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
  const tags = useMemo(() => allTags(entries.value), [entries.value]);
  const unread = entries.value.filter((e) => !e.doc.looked && !e.missing).length;
  const edit = async (doc: DocRecord) => {
    const form = (await import('./Details')).default;
    DetailsForm.value = form;
    editing.value = doc;
  };
  const found = filterEntries(entries.value, categories.value, {
    text: text.value,
    selection: current,
    show: show.value,
    sort: sort.value,
    tag: tags.includes(tagged.value) ? tagged.value : '',
  });

  return (
    <div class="library">
      <CategoryTree selected={current} onSelect={(s) => (selection.value = s)} />
      <section class="documents" aria-label="Documents">
        <div class="toolbar">
          <button class="primary" onClick={async () => addFiles(await platform.pickPdfs(true), category)}>Add PDFs</button>
          <button onClick={async () => addFiles(await platform.pickFolder(), category)}>Add folder</button>
          <button onClick={async () => (await import('./zotero')).importZotero()}>Import from Zotero</button>
          {(unread > 0 || filling.value) && (
            <button title="Reads titles, authors and DOIs from the PDFs themselves" onClick={() => (filling.value ? (filling.value = false) : void fillDetails())}>
              {filling.value ? 'Stop reading' : `Fill in details (${unread})`}
            </button>
          )}
          <input
            type="search"
            class="search"
            placeholder="Search names, details and notes"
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
            <option value="name">Title</option>
            <option value="author">Author</option>
            <option value="year">Year, newest first</option>
          </select>
          {tags.length > 0 && (
            <select aria-label="Tag" value={tagged.value} onChange={(e) => (tagged.value = e.currentTarget.value)}>
              <option value="">All tags</option>
              {tags.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          )}
        </div>
        <p role="status" class="hint count">
          {plural(found.length, 'document')}. {status.value}
        </p>
        {entries.value.length === 0 ? (
          <p class="empty">Your library is empty. Add PDFs, or drop them onto this window.</p>
        ) : (
          <ul>
            {found.slice(0, limit.value).map((entry) => (
              <Row key={entry.doc.id} entry={entry} onDetails={() => void edit(entry.doc)} onTag={(t) => (tagged.value = t)} />
            ))}
          </ul>
        )}
        {found.length > limit.value && <button onClick={() => (limit.value += PAGE)}>Show more</button>}
      </section>
      {editing.value && DetailsForm.value && <DetailsForm.value key={editing.value.id} doc={editing.value} onClose={() => (editing.value = null)} />}
      <DragLabel />
    </div>
  );
}
