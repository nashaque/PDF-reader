// Renders the chosen pages, with the current notes, into a print-only container.
import { pdfTask } from '../pdf-write/client';
import { parsePages } from '../pdf-write/ranges';
import { platform } from '../platform';
import { alertUser, promptText } from '../ui/dialog';
import { notes, pad } from './notes';
import { documentOptions, pdfjsLib } from './pdfjs';
import { exclusive, session } from './session';

const DPI = 150;

export async function printDocument() {
  // Printing before the notes have loaded would leave the highlights off.
  await exclusive(async () => {});
  const open = session.value;
  if (!open) return;
  const total = open.pdf.numPages;
  const spec = await promptText('Pages to print (for example 1-5, 8):', total > 1 ? `1-${total}` : '1');
  if (spec === null) return;
  const root = document.getElementById('print-root')!;
  const urls: string[] = [];
  const cleanUp = () => {
    urls.splice(0).forEach(URL.revokeObjectURL);
    root.replaceChildren();
  };
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | undefined;
  try {
    const pages = parsePages(spec, total);
    cleanUp();
    let pdf = open.pdf;
    // Unless the notes are loaded, rewriting would strip the file's own highlights.
    if (!open.encrypted && open.ready) {
      const { bytes } = await pdfTask('writeAnnotations', await platform.readFile(open.doc.path), notes.value, pad.value);
      loadingTask = pdfjsLib.getDocument(documentOptions(bytes));
      pdf = await loadingTask.promise;
    } else if (open.encrypted && notes.value.length) {
      await alertUser('Notes on password-protected PDFs cannot be printed. The pages will print without them.');
    }
    for (const number of pages) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: DPI / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('A page could not be rendered.');
      const img = new Image();
      img.alt = '';
      img.src = URL.createObjectURL(blob);
      urls.push(img.src);
      await img.decode();
      root.append(img);
    }
    window.addEventListener('afterprint', cleanUp, { once: true });
    await platform.print();
  } catch (error) {
    cleanUp();
    await alertUser(`Printing failed. ${error instanceof Error ? error.message : error}`);
  } finally {
    await loadingTask?.destroy();
  }
}
