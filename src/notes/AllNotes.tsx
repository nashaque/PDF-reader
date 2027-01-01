// Every document's written notes, highlights and comments in one place.
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { openInReader } from '../app';
import { allNotes, listDocs, type DocRecord } from '../db/db';
import type { Note } from '../pdf-write/types';
import { platform } from '../platform';
import { inReadingOrder, notesDocument, type NotedDocument } from '../reader/pad';
import { alertUser } from '../ui/dialog';
import { when } from '../ui/time';
import { NoteTime } from './shared';

/** Documents that have anything written or marked, by name. */
async function collect(): Promise<(NotedDocument & { doc: DocRecord })[]> {
  // What was just typed must be listed too.
  await (await import('../reader/notes')).flushPad();
  const [docs, notes] = await Promise.all([listDocs(), allNotes()]);
  const byDoc = new Map<string, Note[]>();
  for (const { docId, ...note } of notes) byDoc.set(docId, [...(byDoc.get(docId) ?? []), note]);
  return docs
    .map((doc) => ({ doc, name: doc.name, pad: doc.pad?.trim() ?? '', notes: (byDoc.get(doc.id) ?? []).sort(inReadingOrder) }))
    .filter((d) => d.pad || d.notes.length)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function exportDocuments(documents: NotedDocument[], name: string, extension: 'md' | 'txt') {
  try {
    await platform.exportText(`${name}.${extension}`, notesDocument(documents, extension));
  } catch (error) {
    await alertUser(`Exporting failed. ${error instanceof Error ? error.message : String(error)}`);
  }
}

const matches = (note: Note, query: string) => `${note.quote}\n${note.body}`.toLowerCase().includes(query);

export default function AllNotes() {
  const documents = useSignal<Awaited<ReturnType<typeof collect>> | null>(null);
  const search = useSignal('');
  useEffect(() => {
    void collect().then((found) => (documents.value = found));
  }, []);

  const all = documents.value;
  if (!all) return <p class="empty">Loading your notes…</p>;
  const query = search.value.trim().toLowerCase();
  // A document matching by name or writing shows everything; otherwise only the matches.
  const shown = all.flatMap((d) => {
    if (!query || d.name.toLowerCase().includes(query)) return [{ ...d, listed: d.notes }];
    const listed = d.notes.filter((n) => matches(n, query));
    return listed.length || d.pad.toLowerCase().includes(query) ? [{ ...d, listed }] : [];
  });

  return (
    <div class="all-notes">
      <div class="all-notes-bar">
        <input type="search" aria-label="Search all notes" placeholder="Search all notes" value={search.value} onInput={(e) => (search.value = e.currentTarget.value)} />
        <button disabled={!all.length} onClick={() => void exportDocuments(all, 'All notes', 'md')}>Export all as .md</button>
        <button disabled={!all.length} onClick={() => void exportDocuments(all, 'All notes', 'txt')}>Export all as .txt</button>
      </div>
      {all.length === 0 && <p class="hint">Nothing yet. Highlights, comments and written notes from your PDFs will appear here.</p>}
      {all.length > 0 && shown.length === 0 && <p class="hint">No notes match.</p>}
      {shown.map((d) => (
        <section key={d.doc.id} aria-label={d.name}>
          <div class="all-notes-head">
            <h2>{d.name}</h2>
            <button onClick={() => void openInReader(d.doc.path)}>Open</button>
            <button aria-label={`Export ${d.name} notes as .md`} onClick={() => void exportDocuments([d], `${d.name.replace(/\.pdf$/i, '')}-notes`, 'md')}>.md</button>
            <button aria-label={`Export ${d.name} notes as .txt`} onClick={() => void exportDocuments([d], `${d.name.replace(/\.pdf$/i, '')}-notes`, 'txt')}>.txt</button>
          </div>
          {d.pad && <p class="written">{d.pad}</p>}
          {d.pad && when(d.doc.padUpdatedAt) && <p class="note-time">Edited {when(d.doc.padUpdatedAt)}</p>}
          <ul>
            {d.listed.map((note) => (
              <li key={note.id}>
                <button class="entry" style={{ borderLeftColor: note.color }} onClick={() => void openInReader(d.doc.path, note.page)}>
                  <span class="where">{note.kind === 'comment' ? 'Comment' : 'Highlight'} · p. {note.page}</span>
                  {note.quote && <q>{note.quote}</q>}
                  {note.body && <span class="body">{note.body}</span>}
                  <NoteTime note={note} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
