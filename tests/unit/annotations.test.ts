import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readAnnotations, writeAnnotations } from '../../src/pdf-write/annotations';
import { parsePages, parseRanges } from '../../src/pdf-write/ranges';
import type { Note } from '../../src/pdf-write/types';
import { mergeLines } from '../../src/reader/anchors';

const sample = () => new Uint8Array(readFileSync('tests/fixtures/sample.pdf'));

const note = (over: Partial<Note>): Note => ({
  id: 'a1',
  kind: 'highlight',
  page: 1,
  rects: [[40, 500, 300, 512]],
  color: '#ffd54a',
  quote: 'quoted “text” — ünïcode',
  body: 'my note\nsecond line ✓',
  createdAt: 1,
  updatedAt: 2,
  ...over,
});

describe('annotations', () => {
  const notes = [
    note({}),
    note({ id: 'b2', kind: 'quote', page: 2, rects: [[40, 474, 200, 486], [40, 448, 120, 460]] }),
    note({ id: 'c3', kind: 'comment', page: 3, rects: [[100, 100, 120, 120]], quote: '' }),
  ];

  it('round-trips every field through the PDF', async () => {
    const report = await readAnnotations((await writeAnnotations(sample(), notes)).bytes);
    expect(report.notes).toEqual(notes);
    expect(report.annotationIds).toHaveLength(3);
    expect(report.encrypted).toBe(false);
    expect(report.signed).toBe(false);
  });

  it('writes ids from files so that they cannot break out, and standard dates', async () => {
    const made = Date.UTC(2027, 0, 1, 12);
    const odd = note({ id: 'x) /Evil (y(', createdAt: made, updatedAt: made });
    const { bytes } = await writeAnnotations(sample(), [odd]);
    expect((await readAnnotations(bytes)).notes).toEqual([odd]);
    const annot = (await PDFDocument.load(bytes)).getPage(0).node.Annots()!.lookup(0) as PDFDict;
    expect(annot.has(PDFName.of('Evil'))).toBe(false);
    expect((annot.get(PDFName.of('CreationDate')) as PDFString).decodeDate().getTime()).toBe(made);
  });

  it('refuses to go on when the written notes are damaged, rather than lose them', async () => {
    const { bytes } = await writeAnnotations(sample(), [], 'precious');
    const doc = await PDFDocument.load(bytes);
    doc.catalog.set(PDFName.of('FastReaderPad'), PDFName.of('Broken'));
    const damaged = await doc.save();
    await expect(readAnnotations(damaged)).rejects.toThrow('damaged');
    // A small entry that unpacks to far more than anyone writes.
    const packed = doc.context.flateStream(new Uint8Array(5 << 20));
    doc.catalog.set(PDFName.of('FastReaderPad'), doc.context.register(packed));
    await expect(readAnnotations(await doc.save())).rejects.toThrow('damaged');
    // So that is never written either.
    await expect(writeAnnotations(sample(), [], 'a'.repeat(5 << 20))).rejects.toThrow('too long');
  });

  it('replaces earlier app annotations instead of adding to them', async () => {
    const { bytes: once } = await writeAnnotations(sample(), notes);
    const { bytes: twice } = await writeAnnotations(once, notes.slice(0, 1));
    expect((await readAnnotations(twice)).notes).toEqual(notes.slice(0, 1));
    const { bytes: cleared } = await writeAnnotations(twice, []);
    expect((await readAnnotations(cleared)).notes).toEqual([]);
  });

  it('leaves annotations from other programs alone', async () => {
    const doc = await PDFDocument.load(sample());
    const page = doc.getPage(0);
    page.node.addAnnot(
      doc.context.register(
        doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [1, 1, 20, 20], Contents: PDFString.of('theirs') }),
      ),
    );
    const { bytes: out } = await writeAnnotations((await writeAnnotations(await doc.save(), notes)).bytes, []);
    const annots = (await PDFDocument.load(out)).getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    expect(annots.size()).toBe(1);
    expect(annots.lookup(0, PDFDict).lookup(PDFName.of('Contents'), PDFString).decodeText()).toBe('theirs');
  });
});

describe('annotation safety', () => {
  it('keeps an app annotation whose data another program removed', async () => {
    const { bytes } = await writeAnnotations(sample(), [note({})]);
    const doc = await PDFDocument.load(bytes);
    const annots = doc.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    annots.lookup(0, PDFDict).delete(PDFName.of('PDFR_Data'));
    const { bytes: out } = await writeAnnotations(await doc.save(), []);
    expect((await PDFDocument.load(out)).getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).size()).toBe(1);
  });

  it('reports notes that have no page to go on', async () => {
    const result = await writeAnnotations(sample(), [note({ page: 99 })]);
    expect(result.skipped).toBe(1);
  });

  it('gives duplicated annotations distinct ids', async () => {
    const { bytes } = await writeAnnotations(sample(), [note({}), note({ page: 2 })]);
    const ids = (await readAnnotations(bytes)).notes.map((n) => n.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('page ranges', () => {
  it('parses lists and open ranges', () => {
    expect(parsePages('1-3, 5, 6-', 7)).toEqual([1, 2, 3, 5, 6, 7]);
    expect(parseRanges('-2,7', 7)).toEqual([[1, 2], [7]]);
  });
  it.each(['', '0', '8', '3-1', 'a', '-'])('rejects "%s"', (spec) => {
    expect(() => parsePages(spec, 7)).toThrow();
  });
});

describe('selection boxes', () => {
  it('joins fragments on one line and keeps separate lines apart', () => {
    const merged = mergeLines([
      { left: 0, top: 0, right: 50, bottom: 10 },
      { left: 52, top: 1, right: 90, bottom: 11 },
      { left: 0, top: 20, right: 40, bottom: 30 },
    ]);
    expect(merged).toEqual([
      { left: 0, top: 0, right: 90, bottom: 11 },
      { left: 0, top: 20, right: 40, bottom: 30 },
    ]);
  });
});

describe('the writing pad in the file', () => {
  it('is written, read back, and removed when emptied', async () => {
    const blank = await PDFDocument.create();
    blank.addPage();
    const written = await writeAnnotations(await blank.save(), [], 'Ideas — ünïcode\nsecond line');
    expect((await readAnnotations(written.bytes)).pad).toBe('Ideas — ünïcode\nsecond line');
    const cleared = await writeAnnotations(written.bytes, [], '');
    expect((await readAnnotations(cleared.bytes)).pad).toBe('');
  });
});

describe('sharing and other readers', () => {
  const blank = async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    return doc.save();
  };
  const contains = async (bytes: Uint8Array, secret: string) => {
    const doc = await PDFDocument.load(bytes);
    return doc.context.enumerateIndirectObjects().some(([, object]) => {
      if (!(object instanceof PDFRawStream)) return false;
      return new TextDecoder().decode(decodePDFRawStream(object).decode()).includes(secret);
    });
  };

  it('keeps the pad compressed, and leaves none of it in a clean copy', async () => {
    const written = await writeAnnotations(await blank(), [], 'private thought '.repeat(20));
    expect(Buffer.from(written.bytes).includes('private thought')).toBe(false);
    expect(await contains(written.bytes, 'private thought')).toBe(true);
    const shared = await writeAnnotations(written.bytes, [note({ kind: 'comment', body: 'public' })], '');
    expect(await contains(shared.bytes, 'private thought')).toBe(false);
    expect((await readAnnotations(shared.bytes)).notes[0].body).toBe('public');
  });

  it('shows a comment’s passage to other readers without repeating it here', async () => {
    for (const body of ['Check this', '']) {
      const written = await writeAnnotations(await blank(), [note({ kind: 'comment', quote: 'the passage', body })]);
      const doc = await PDFDocument.load(written.bytes);
      const annot = doc.getPage(0).node.Annots()!.lookup(0) as PDFDict;
      expect((annot.lookup(PDFName.of('Contents')) as PDFHexString).decodeText()).toContain('“the passage”');
      expect((await readAnnotations(written.bytes)).notes[0].body).toBe(body);
    }
  });
});
