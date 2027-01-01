// Generates the PDFs used by tests.
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import { writeFileSync } from 'node:fs';

async function make(name, pages, { rotate = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([420, 595]);
    page.drawText(`${name} page ${i}`, { x: 40, y: 540, size: 22, font });
    for (let line = 0; line < 14; line++) {
      page.drawText(`Line ${line + 1} of page ${i}: the quick brown fox jumps over.`, {
        x: 40, y: 500 - line * 26, size: 12, font, color: rgb(0.1, 0.1, 0.1),
      });
    }
    if (rotate) page.setRotation(degrees(rotate));
  }
  writeFileSync(`tests/fixtures/${name}.pdf`, await doc.save());
}

await make('sample', 7);
await make('second', 3);
await make('rotated', 2, { rotate: 90 });
await make('large', 500);

/** A paper with a table of contents and the details a library index reads. */
async function makePaper() {
  const doc = await PDFDocument.load((await import('node:fs')).readFileSync('tests/fixtures/sample.pdf'));
  doc.setTitle('On Lazy Dogs');
  doc.setAuthor('Ada Fox; Ben Hound');
  doc.setKeywords(['dogs, foxes']);
  doc.setCreationDate(new Date(Date.UTC(2021, 2, 4)));
  doc.getPage(0).drawText('paper page 1. https://doi.org/10.1234/dogs.2021.7.', { x: 40, y: 60, size: 12 });
  const { context } = doc;
  const root = context.nextRef();
  const pages = doc.getPages().map((p) => p.ref);
  const entry = (title, page, parent, more = {}) => ({ Title: PDFString.of(title), Parent: parent, Dest: [pages[page - 1], PDFName.of('Fit')], ...more });
  const [one, sub, two] = [context.nextRef(), context.nextRef(), context.nextRef()];
  context.assign(one, context.obj(entry('1 Introduction', 1, root, { Next: two, First: sub, Last: sub, Count: -1 })));
  context.assign(sub, context.obj(entry('1.1 Background', 3, one)));
  context.assign(two, context.obj(entry('2 Results', 5, root, { Prev: one })));
  context.assign(root, context.obj({ Type: 'Outlines', First: one, Last: two, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), root);
  writeFileSync('tests/fixtures/paper.pdf', await doc.save());
}
await makePaper();
