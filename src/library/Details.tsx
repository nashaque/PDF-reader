// The form for what is known about one document.
import { useEffect, useRef } from 'preact/hooks';
import type { DocRecord } from '../db/db';
import { FIELDS, NO_DETAILS, splitTags, type Details as Values } from './metadata';
import { saveDetails } from './store';

const LABELS: Record<keyof Values, string> = {
  title: 'Title',
  authors: 'Authors',
  year: 'Year',
  journal: 'Journal or publisher',
  doi: 'DOI',
  tags: 'Tags (separate with commas)',
};

export default function Details({ doc, onClose }: { doc: DocRecord; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const now = { ...NO_DETAILS, ...doc.details };
  const shown = (field: keyof Values) => (field === 'tags' ? now.tags.join(', ') : now[field]);

  const submit = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const changed: Partial<Values> = {};
    for (const field of FIELDS) {
      const value = String(data.get(field) ?? '').trim();
      if (value === shown(field)) continue;
      if (field === 'tags') changed.tags = splitTags(value);
      else changed[field] = value;
    }
    if (Object.keys(changed).length) await saveDetails(doc.id, changed);
    onClose();
  };

  return (
    <dialog
      ref={ref}
      class="modal details"
      aria-labelledby="details-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
      >
        <h2 id="details-title">{doc.name}</h2>
        {FIELDS.map((field) => (
          <label key={field}>
            {LABELS[field]}
            <input name={field} defaultValue={shown(field)} />
          </label>
        ))}
        <div class="modal-buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" class="primary">Save details</button>
        </div>
      </form>
    </dialog>
  );
}
