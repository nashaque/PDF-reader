import { useSignal } from '@preact/signals';
import { baseName, platform } from '../platform';
import type { PDFDocumentProxy } from '../reader/pdfjs';
import { result, run, SourcePicker, useDispose, type Source } from './shared';
import { toMarkdown, type Run } from './to-markdown';

async function textRuns(pdf: PDFDocumentProxy) {
  const pages: Run[][] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    result.value = { message: `Reading page ${number} of ${pdf.numPages}…` };
    const page = await pdf.getPage(number);
    const [a, b, c, d, e, f] = page.getViewport({ scale: 1 }).transform;
    const { items } = await page.getTextContent();
    pages.push(
      items.flatMap((item) => {
        if (!('str' in item)) return [];
        const [ta, tb, tc, td, tx, ty] = item.transform as number[];
        return [{
          text: item.str,
          // Into the page as it is shown, so turned pages read the right way.
          x: a * tx + c * ty + e,
          y: b * tx + d * ty + f,
          width: item.width,
          size: Math.hypot(tc, td) || Math.hypot(ta, tb),
        }];
      }),
    );
  }
  return pages;
}

export function Markdown() {
  const source = useSignal<Source | null>(null);
  useDispose(source.value);

  const convert = () =>
    run(async () => {
      const { pdf, name } = source.value!;
      const { markdown, empty } = toMarkdown(await textRuns(pdf));
      result.value = null;
      if (empty.length === pdf.numPages) {
        throw new Error('This PDF has no text to convert. Its pages are probably scanned images.');
      }
      if (!(await platform.exportText(`${baseName(name)}.md`, markdown))) return;
      const skipped = empty.length
        ? ` ${empty.length} ${empty.length === 1 ? 'page has' : 'pages have'} no text and ${empty.length === 1 ? 'was' : 'were'} left out.`
        : '';
      result.value = { message: `Saved the Markdown file.${skipped}` };
    });

  return (
    <>
      <SourcePicker source={source.value} onPick={(s) => (source.value = s)} />
      <p class="hint">
        Keeps headings, paragraphs and lists, judged from the layout, so check the result. Tables come out as plain lines,
        images and scanned pages are not converted, and pages with several columns may come out in the wrong order.
      </p>
      <button class="primary" disabled={!source.value} onClick={convert}>Save as Markdown</button>
    </>
  );
}
