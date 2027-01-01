// Reads and writes this app's highlights and comments as standard PDF
// annotations. Annotations made by other programs are never touched.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  PDFRawStream,
  type PDFPage,
} from '@cantoo/pdf-lib';
import type { Note, NoteKind, Rect } from './types';

const OWNER = 'pdfr:';
/** A private catalog entry holding the pad, compressed: other readers ignore it. */
const PAD = 'FastReaderPad';
/** More than anyone types. */
const PAD_LIMIT = 4 << 20;

async function readPad(doc: PDFDocument) {
  const stream = doc.catalog.lookup(PDFName.of(PAD));
  if (!stream) return '';
  // Saving replaces the pad, so one that cannot be read must stop that rather
  // than count as empty.
  const bytes = stream instanceof PDFRawStream ? await unpack(stream).catch(() => undefined) : undefined;
  if (!bytes) throw new Error('The notes written in this PDF are damaged.');
  return new TextDecoder().decode(bytes);
}

/** The pad's bytes. A small entry can unpack to gigabytes, so this stops at the limit. */
async function unpack(stream: PDFRawStream) {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  const only = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
  if (only && only !== PDFName.of('FlateDecode')) return undefined;
  const source = new Blob([stream.contents as Uint8Array<ArrayBuffer>]).stream();
  const reader = (only ? source.pipeThrough(new DecompressionStream('deflate')) : source).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    parts.push(value);
    if ((size += value.length) > PAD_LIMIT) {
      await reader.cancel();
      return undefined;
    }
  }
}

function writePad(doc: PDFDocument, pad: string) {
  doc.catalog.delete(PDFName.of(PAD));
  // Also drops copies another program left behind, so none travels unnoticed.
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Type')) === PDFName.of(PAD)) doc.context.delete(ref);
  }
  if (!pad) return;
  const bytes = new TextEncoder().encode(pad);
  if (bytes.length > PAD_LIMIT) throw new Error('The written notes are too long to keep inside a PDF. Export part of them first.');
  const stream = doc.context.flateStream(bytes, { Type: PAD });
  doc.catalog.set(PDFName.of(PAD), doc.context.register(stream));
}

/** A comment on a passage carries the passage along, for other PDF readers. */
const quoted = (quote: string) => (quote ? `\n\n> “${quote}”` : '');
const COMMENT_SIZE = 20;
/** More lines than one highlight can cover; each becomes an element on the page. */
const MAX_RECTS = 2000;

export interface AnnotationReport {
  notes: Note[];
  /** The free writing about the document. */
  pad: string;
  /** pdf.js ids of the app's annotations, so the viewer can hide them. */
  annotationIds: string[];
  encrypted: boolean;
  signed: boolean;
}

// Encrypted files are only ever read, which needs the (possibly empty) password.
export async function loadDocument(bytes: Uint8Array, password?: string) {
  return PDFDocument.load(bytes, { updateMetadata: false, ...(password === undefined ? {} : { password }) });
}

const text = (dict: PDFDict, key: string) => {
  const value = dict.lookup(PDFName.of(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
};

const numbers = (dict: PDFDict, key: string) => {
  const value = dict.lookup(PDFName.of(key));
  if (!(value instanceof PDFArray)) return [];
  return value.asArray().map((_, i) => (value.lookup(i) as PDFNumber).asNumber());
};

const isOwn = (dict: PDFDict) => text(dict, 'NM')?.startsWith(OWNER) ?? false;

const annotationRefs = (page: PDFPage) => page.node.Annots()?.asArray() ?? [];

const bounds = (points: number[]): Rect => {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

const round = (n: number) => Math.round(n * 1000) / 1000;

const stripQuote = (contents: string, quote: string) => {
  const tail = quoted(quote);
  if (!tail) return contents;
  if (contents.endsWith(tail)) return contents.slice(0, -tail.length);
  return contents === tail.trimStart() ? '' : contents;
};

/** File contents are untrusted: accept only well-formed data. */
function parseNote(dict: PDFDict, page: number): Note | null {
  try {
    const data = JSON.parse(text(dict, 'PDFR_Data') ?? '');
    const kind = data.kind as NoteKind;
    if (!['highlight', 'comment', 'quote'].includes(kind)) return null;
    let rects: Rect[];
    if (kind === 'comment') {
      const rect = numbers(dict, 'Rect');
      rects = rect.length === 4 ? [bounds(rect)] : [];
    } else {
      const quads = numbers(dict, 'QuadPoints');
      if (quads.length > MAX_RECTS * 8) return null;
      rects = [];
      for (let i = 0; i + 8 <= quads.length; i += 8) rects.push(bounds(quads.slice(i, i + 8)));
    }
    if (!rects.length || rects.flat().some((n) => !Number.isFinite(n))) return null;
    return {
      id: text(dict, 'NM')!.slice(OWNER.length),
      kind,
      page,
      rects,
      color: /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#ffd54a',
      quote: String(data.quote ?? ''),
      // /Contents wins, so edits made in another reader are picked up.
      body: stripQuote(text(dict, 'Contents') ?? '', kind === 'comment' ? String(data.quote ?? '') : ''),
      createdAt: Number(data.createdAt) || 0,
      updatedAt: Number(data.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

function isSigned(doc: PDFDocument) {
  const form = doc.catalog.lookup(PDFName.of('AcroForm'));
  if (!(form instanceof PDFDict)) return false;
  const flags = form.lookup(PDFName.of('SigFlags'));
  return flags instanceof PDFNumber && (flags.asNumber() & 1) === 1;
}

export async function readAnnotations(bytes: Uint8Array, password?: string): Promise<AnnotationReport> {
  const doc = await loadDocument(bytes, password);
  const notes: Note[] = [];
  const annotationIds: string[] = [];
  doc.getPages().forEach((page, index) => {
    for (const ref of annotationRefs(page)) {
      const dict = doc.context.lookup(ref);
      if (!(dict instanceof PDFDict) || !isOwn(dict)) continue;
      const note = parseNote(dict, index + 1);
      if (!note) continue;
      // Another program may duplicate an annotation along with its name.
      if (notes.some((n) => n.id === note.id)) note.id = crypto.randomUUID();
      notes.push(note);
      if (ref instanceof PDFRef) {
        annotationIds.push(`${ref.objectNumber}R${ref.generationNumber || ''}`);
      }
    }
  });
  const pad = await readPad(doc);
  return { notes, pad, annotationIds, encrypted: doc.isEncrypted, signed: isSigned(doc) };
}

/**
 * Removes the annotations this app can read back. One carrying our name but
 * unreadable data was altered elsewhere, so it is left in place.
 */
function removeOwn(doc: PDFDocument, page: PDFPage) {
  const annots = page.node.Annots();
  if (!annots) return;
  const own = new Set(
    annots.asArray().filter((ref) => {
      const dict = doc.context.lookup(ref);
      return dict instanceof PDFDict && isOwn(dict) && parseNote(dict, 1) !== null;
    }),
  );
  if (!own.size) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const ref = annots.get(i);
    const dict = doc.context.lookup(ref);
    // Popups that another reader attached to our annotations go too.
    const parent = dict instanceof PDFDict ? dict.get(PDFName.of('Parent')) : undefined;
    if (own.has(ref) || (parent && own.has(parent))) {
      annots.remove(i);
      if (dict instanceof PDFDict) {
        const appearance = dict.lookup(PDFName.of('AP'));
        const normal = appearance instanceof PDFDict ? appearance.get(PDFName.of('N')) : undefined;
        if (normal instanceof PDFRef) doc.context.delete(normal);
      }
      if (ref instanceof PDFRef) doc.context.delete(ref);
    }
  }
}

const rgbOf = (hex: string) => [1, 3, 5].map((i) => round(parseInt(hex.slice(i, i + 2), 16) / 255));

function appearance(doc: PDFDocument, bbox: Rect, content: string, multiply: boolean) {
  const resources = multiply
    ? { ExtGState: { M: { Type: 'ExtGState', BM: 'Multiply' } } }
    : {};
  return doc.context.register(
    doc.context.stream(content, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: bbox,
      Resources: resources,
    }),
  );
}

/** Standard dates, which other readers show. */
function dates({ createdAt, updatedAt }: Note) {
  const known = (ms: number) => ms > 0 && ms < 4102444800000;
  return {
    ...(known(createdAt) && { CreationDate: PDFString.fromDate(new Date(createdAt)) }),
    ...(known(updatedAt) && { M: PDFString.fromDate(new Date(updatedAt)) }),
  };
}

function addNote(doc: PDFDocument, page: PDFPage, note: Note) {
  const rects = note.rects.map((r) => r.map(round) as Rect);
  const color = rgbOf(note.color);
  const data = {
    kind: note.kind,
    color: note.color,
    quote: note.quote,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
  const common = {
    Type: 'Annot',
    // Ids come back from files, and only this form cannot break out of its place.
    NM: PDFHexString.fromText(OWNER + note.id),
    Contents: PDFHexString.fromText(
      note.kind === 'comment' && note.quote ? (note.body + quoted(note.quote)).trimStart() : note.body,
    ),
    PDFR_Data: PDFHexString.fromText(JSON.stringify(data)),
    C: color,
    F: 4, // Print
    ...dates(note),
  };

  let annotation: PDFDict;
  if (note.kind === 'comment') {
    const [x, y] = rects[0];
    const box: Rect = [x, y, round(x + COMMENT_SIZE), round(y + COMMENT_SIZE)];
    const icon =
      `${color.join(' ')} rg 0 0 0 RG 1 w ${x + 1} ${y + 1} ${COMMENT_SIZE - 2} ${COMMENT_SIZE - 2} re B ` +
      `${x + 5} ${y + 13} m ${x + 15} ${y + 13} l ${x + 5} ${y + 9} m ${x + 15} ${y + 9} l ${x + 5} ${y + 5} m ${x + 11} ${y + 5} l S`;
    annotation = doc.context.obj({
      ...common,
      Subtype: 'Text',
      Name: 'Comment',
      Rect: box,
      AP: { N: appearance(doc, box, icon, false) },
    });
  } else {
    const box = bounds(rects.flatMap(([x1, y1, x2, y2]) => [x1, y1, x2, y2]));
    const fills = rects.map(([x1, y1, x2, y2]) => `${x1} ${y1} ${round(x2 - x1)} ${round(y2 - y1)} re`).join(' ');
    annotation = doc.context.obj({
      ...common,
      Subtype: 'Highlight',
      Rect: box,
      QuadPoints: rects.flatMap(([x1, y1, x2, y2]) => [x1, y2, x2, y2, x1, y1, x2, y1]),
      AP: { N: appearance(doc, box, `/M gs ${color.join(' ')} rg ${fills} f`, true) },
    });
  }
  page.node.addAnnot(doc.context.register(annotation));
}

/** Returns a copy of the PDF holding exactly these app annotations and pad. */
export async function writeAnnotations(bytes: Uint8Array, notes: Note[], pad = '') {
  const doc = await loadDocument(bytes);
  if (doc.isEncrypted) throw new Error('Writing into a password-protected PDF is not supported.');
  const pages = doc.getPages();
  for (const page of pages) removeOwn(doc, page);
  let skipped = 0;
  for (const note of notes) {
    const page = pages[note.page - 1];
    if (page) addNote(doc, page, note);
    else skipped++;
  }
  writePad(doc, pad);
  return { bytes: await doc.save({ updateFieldAppearances: false }), skipped };
}
