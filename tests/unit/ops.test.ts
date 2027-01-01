import { degrees, PDFArray, PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { mergePdfs, organizePdf, signPdf, splitPdf } from '../../src/pdf-write/ops';

const load = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}.pdf`));
const dir = mkdtempSync(join(tmpdir(), 'pdfr-ops-'));

/** Parses with pdf.js (an independent reader) and, if present, checks with qpdf. */
async function inspect(bytes: Uint8Array) {
  const file = join(dir, `${crypto.randomUUID()}.pdf`);
  writeFileSync(file, bytes);
  try {
    execFileSync('qpdf', ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const ops = await page.getOperatorList();
    pages.push({
      title: (content.items[0] as { str: string }).str,
      rotate: page.rotate,
      images: ops.fnArray.filter((f) => f === OPS.paintImageXObject).length,
    });
  }
  await pdf.loadingTask.destroy();
  return pages;
}

// A 1x1 black PNG.
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

describe('document tools', () => {
  it('merges in order', async () => {
    const out = await mergePdfs([
      { name: 'second.pdf', bytes: load('second') },
      { name: 'sample.pdf', bytes: load('sample') },
    ]);
    const titles = (await inspect(out)).map((p) => p.title);
    expect(titles).toHaveLength(10);
    expect([titles[0], titles[3]]).toEqual(['second page 1', 'sample page 1']);
  });

  it('leaves pictures of removed pages out, even when pages share one list', async () => {
    const doc = await PDFDocument.load(load('sample'));
    const list = doc.context.obj({});
    const images = [await doc.embedPng(PNG), await doc.embedPng(PNG)];
    images.forEach((image, i) => {
      list.set(PDFName.of(`Im${i}`), image.ref);
      const page = doc.getPage(i);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: list }));
      page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(`q 9 0 0 9 0 0 cm /Im${i} Do Q`)));
    });
    const shared = await doc.save();
    // A name with an accent may be spelled otherwise in the list: all stay.
    const accented = await PDFDocument.load(shared);
    accented.getPage(0).node.set(PDFName.of('Contents'), accented.context.register(accented.context.flateStream(Uint8Array.from('/Im0 Do /Bild\u00e9 Do', (c) => c.charCodeAt(0)))));
    const [whole] = await splitPdf(await accented.save(), [[1]]);
    expect((await PDFDocument.load(whole)).getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(2);

    const [one] = await splitPdf(shared, [[1]]);
    const out = await PDFDocument.load(one);
    const kept = out.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    expect(kept.keys().map(String)).toEqual(['/Im0']);
    // Each picture brings its transparency, stored as a second one.
    const inside = (file: PDFDocument) =>
      file.context.enumerateIndirectObjects().filter(([, o]) => 'dict' in o && (o.dict as PDFDict).get(PDFName.of('Subtype')) === PDFName.of('Image')).length;
    expect([inside(doc), inside(out)]).toEqual([4, 2]);
  });

  it('splits into one file per group', async () => {
    const outputs = await splitPdf(load('sample'), [[2, 3], [7]]);
    const titles = await Promise.all(outputs.map(async (o) => (await inspect(o)).map((p) => p.title)));
    expect(titles).toEqual([['sample page 2', 'sample page 3'], ['sample page 7']]);
  });

  it('reorders, rotates and deletes pages', async () => {
    const out = await organizePdf(load('rotated'), [
      { page: 2, turn: 0 },
      { page: 1, turn: 270 },
    ]);
    expect((await inspect(out)).map((p) => [p.title, p.rotate])).toEqual([
      ['rotated page 2', 90],
      ['rotated page 1', 0],
    ]);
    await expect(organizePdf(load('sample'), [])).rejects.toThrow('at least one page');
  });

  it('leaves no trace of dropped pages, even through links', async () => {
    const doc = await PDFDocument.create();
    const [one, two, three] = [doc.addPage(), doc.addPage(), doc.addPage()];
    two.drawText('SECRET');
    for (const goal of [two, three]) {
      one.node.addAnnot(
        doc.context.register(
          doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], P: one.ref, Dest: [goal.ref, 'Fit'] }),
        ),
      );
    }
    const bytes = await doc.save();
    for (const out of [(await splitPdf(bytes, [[1, 3]]))[0], await organizePdf(bytes, [{ page: 1, turn: 0 }, { page: 3, turn: 0 }])]) {
      const result = await PDFDocument.load(out);
      const pageObjects = result.context
        .enumerateIndirectObjects()
        .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page'));
      expect(pageObjects).toHaveLength(2);
      // The link to a kept page still works.
      const kept = result.getPage(0).node.Annots()!.lookup(1, PDFDict).lookup(PDFName.of('Dest'), PDFArray);
      expect(kept.get(0)).toBe(result.getPage(1).ref);
    }
  });

  it('puts a signature on the chosen page only', async () => {
    const out = await signPdf(load('sample'), PNG, { page: 2, x: 0.5, y: 0.8, width: 0.3, height: 0.1 });
    expect((await inspect(out)).map((p) => p.images)).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it.each([0, 90, 180, 270])('places it where shown on a page rotated %i degrees', async (angle) => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]).setRotation(degrees(angle));
    const signed = await signPdf(await doc.save(), PNG, { page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.1 });
    const pdf = await getDocument({ data: signed }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    // Follow the transforms in force when the image is painted.
    const multiply = (m: number[], n: number[]) => [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];
    let corners: number[][] = [];
    ops.fnArray.forEach((fn, i) => {
      if (fn === OPS.save) stack.push(matrix);
      else if (fn === OPS.restore) matrix = stack.pop()!;
      else if (fn === OPS.transform) matrix = multiply(matrix, ops.argsArray[i] as number[]);
      else if (fn === OPS.paintImageXObject) {
        corners = [[0, 0], [1, 1]].map(([x, y]) =>
          viewport.convertToViewportPoint(
            matrix[0] * x + matrix[2] * y + matrix[4],
            matrix[1] * x + matrix[3] * y + matrix[5],
          ),
        );
      }
    });
    const [[ax, ay], [bx, by]] = corners;
    expect(Math.min(ax, bx) / viewport.width).toBeCloseTo(0.1, 3);
    expect(Math.min(ay, by) / viewport.height).toBeCloseTo(0.2, 3);
    expect(Math.abs(bx - ax) / viewport.width).toBeCloseTo(0.3, 3);
    expect(Math.abs(by - ay) / viewport.height).toBeCloseTo(0.1, 3);
    await pdf.loadingTask.destroy();
  });

  it('refuses password-protected input with a clear message', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.encrypt({ userPassword: 'secret', ownerPassword: 'owner' });
    await expect(mergePdfs([{ name: 'locked.pdf', bytes: await doc.save() }])).rejects.toThrow('password-protected');
  });
});
