// Generates the PDFs used by tests.
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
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
