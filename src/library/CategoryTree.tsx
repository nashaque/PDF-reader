import { confirmAction, promptText } from '../ui/dialog';
import { dragging, startDrag } from './drag';
import { tree, type Selection } from './filter';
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

export function CategoryTree({ selected, onSelect }: { selected: Selection; onSelect: (s: Selection) => void }) {
  const over = dragging.value?.over;
  const item = (id: Selection, label: string) => (
    <button class="category-name" aria-current={selected === id ? 'true' : undefined} onClick={() => onSelect(id)}>
      {label}
    </button>
  );
  return (
    <nav class="categories" aria-label="Categories">
      <ul>
        <li data-drop="" class={over === '' ? 'drop' : ''}>{item('all', 'All documents')}</li>
        <li>{item('uncategorized', 'Uncategorized')}</li>
        {tree(categories.value).map((c) => (
          <li
            key={c.id}
            data-drop={c.id}
            class={over === c.id ? 'drop' : ''}
            style={{ paddingLeft: `${c.depth * 14}px` }}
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
              <button aria-label={`Rename ${c.name}`} title="Rename" onClick={() => void rename(c.id, c.name)}>✎</button>
              <button aria-label={`Delete ${c.name}`} title="Delete" onClick={() => void remove(c.id, c.name)}>×</button>
            </span>
          </li>
        ))}
      </ul>
      <button onClick={() => void add(null)}>New category</button>
    </nav>
  );
}
