import { choose, confirmAction, promptText } from '../ui/dialog';
import { dragging, startDrag } from './drag';
import { tree, withDescendants, type Selection } from './filter';
import { categories, createCategory, deleteCategory, updateCategory } from './store';

async function add(parentId: string | null) {
  const name = (await promptText(parentId ? 'Name of the subcategory:' : 'Name of the category:'))?.trim();
  if (name) await createCategory(name, parentId);
}

async function rename(id: string, current: string) {
  const name = (await promptText('New name:', current))?.trim();
  if (name) await updateCategory(id, { name });
}

async function remove(id: string, name: string) {
  const ok = await confirmAction(
    `Delete the category "${name}" and its subcategories? The documents stay in the library.`,
    'Delete',
  );
  if (ok) await deleteCategory(id);
}

/** The keyboard and touch equivalent of dragging a category. */
async function moveTo(id: string, name: string) {
  const inside = withDescendants(categories.value, id);
  const picked = await choose(`Move "${name}" into:`, [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Top level', value: 'top' },
    ...tree(categories.value)
      .filter((c) => !inside.has(c.id))
      .map((c) => ({ label: c.name, value: `id:${c.id}` })),
  ]);
  if (picked === 'top') await updateCategory(id, { parentId: null });
  else if (picked?.startsWith('id:')) await updateCategory(id, { parentId: picked.slice(3) });
}

export function CategoryTree({ selected, onSelect }: { selected: Selection; onSelect: (s: Selection) => void }) {
  const over = dragging.value?.over;
  const all = tree(categories.value);
  const item = (id: Selection, label: string) => (
    <button class="category-name" aria-current={selected === id ? 'true' : undefined} onClick={() => onSelect(id)}>
      {label}
    </button>
  );
  // Nested lists, so that assistive technology hears the hierarchy.
  const children = (depth: number, parentId: string | null): preact.ComponentChildren =>
    all
      .filter((c) => c.depth === depth && (depth === 0 || c.parentId === parentId))
      .map((c) => (
        <li key={c.id}>
          <div
            class={`category-row${over === c.id ? ' drop' : ''}`}
            data-drop={c.id}
            // Dropping on "All documents" moves a category to the top level.
            onPointerDown={(e) =>
              startDrag(e, c.name, (target) => {
                if (target !== c.id) void updateCategory(c.id, { parentId: target || null });
              })
            }
          >
            {item(c.id, c.name)}
            <span class="category-actions">
              <button aria-label={`Add subcategory to ${c.name}`} title="Add subcategory" onClick={() => void add(c.id)}>+</button>
              <button aria-label={`Move ${c.name}`} title="Move" onClick={() => void moveTo(c.id, c.name)}>⇄</button>
              <button aria-label={`Rename ${c.name}`} title="Rename" onClick={() => void rename(c.id, c.name)}>✎</button>
              <button aria-label={`Delete ${c.name}`} title="Delete" onClick={() => void remove(c.id, c.name)}>×</button>
            </span>
          </div>
          {all.some((child) => child.parentId === c.id) && <ul>{children(depth + 1, c.id)}</ul>}
        </li>
      ));

  return (
    <nav class="categories" aria-label="Categories">
      <ul>
        <li>
          <div class={`category-row${over === '' ? ' drop' : ''}`} data-drop="">{item('all', 'All documents')}</div>
        </li>
        <li>
          <div class="category-row">{item('uncategorized', 'Uncategorized')}</div>
        </li>
        {children(0, null)}
      </ul>
      <button onClick={() => void add(null)}>New category</button>
    </nav>
  );
}
