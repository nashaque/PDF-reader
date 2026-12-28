// Document tools: merge, split, reorganize and visually sign. Each returns new
// files; inputs are never modified.
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFRef, type PDFPage } from '@cantoo/pdf-lib';
import { loadDocument } from './annotations';

async function open(bytes: Uint8Array, label = 'The PDF') {
  const doc = await loadDocument(bytes).catch((error) => {
    throw new Error(
      /encrypt/i.test(String(error)) ? `${label} is password-protected, which these tools do not support.` : `${label} could not be read.`,
    );
  });
  return doc;
}

const key = (name: string) => PDFName.of(name);

/** The page a link annotation jumps to, when it names one directly. */
function linkTarget(annot: PDFDict): PDFRef | undefined {
  let dest = annot.lookup(key('Dest'));
  const action = annot.lookup(key('A'));
  if (!dest && action instanceof PDFDict) dest = action.lookup(key('D'));
  const first = dest instanceof PDFArray ? dest.get(0) : undefined;
  return first instanceof PDFRef ? first : undefined;
}

/**
 * Copies the listed pages (0-based) into a new document. Pages that are left out
 * must not travel along through links or form fields, or "deleted" content
 * would still be inside the file. This alters `source`, so use it only once.
 */
async function copyInto(target: PDFDocument, source: PDFDocument, indices: number[]) {
  const pages = source.getPages();
  const position = new Map(indices.map((from, to) => [pages[from].ref, to]));
  const links: { page: number; annot: number; to: number }[] = [];

  indices.forEach((from, at) => {
    const node = pages[from].node;
    node.delete(key('B'));
    node.Annots()?.asArray().forEach((_, i) => {
      const annot = node.Annots()!.lookup(i);
      if (!(annot instanceof PDFDict)) return;
      const goal = linkTarget(annot);
      if (goal) {
        const to = position.get(goal);
        if (to !== undefined) links.push({ page: at, annot: i, to });
        annot.delete(key('Dest'));
        annot.delete(key('A'));
      }
      // Back references that would drag other pages or their content in.
      for (const name of ['P', 'IRT']) annot.delete(key(name));
      if (annot.get(key('Subtype')) === key('Widget')) annot.delete(key('Parent'));
    });
  });
  pages.forEach((page) => {
    if (!position.has(page.ref)) source.context.assign(page.ref, PDFNull);
  });

  const added: PDFPage[] = [];
  for (const page of await target.copyPages(source, indices)) added.push(target.addPage(page));
  for (const { page, annot, to } of links) {
    const dict = added[page].node.Annots()?.lookup(annot);
    if (dict instanceof PDFDict) dict.set(key('Dest'), target.context.obj([added[to].ref, 'Fit']));
  }
}

export async function mergePdfs(files: { name: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const file of files) {
    const source = await open(file.bytes, file.name);
    await copyInto(out, source, source.getPageIndices());
  }
  return out.save();
}

/** One output per group of 1-based page numbers. */
export async function splitPdf(bytes: Uint8Array, groups: number[][]): Promise<Uint8Array[]> {
  const outputs: Uint8Array[] = [];
  for (const group of groups) {
    const source = await open(bytes);
    const out = await PDFDocument.create();
    await copyInto(out, source, group.map((n) => n - 1));
    outputs.push(await out.save());
  }
  return outputs;
}

export interface PagePlan {
  /** 1-based page in the source. */
  page: number;
  /** Extra clockwise rotation in degrees. */
  turn: number;
}

/** Reorders, rotates and drops pages according to `plan`. */
export async function organizePdf(bytes: Uint8Array, plan: PagePlan[]): Promise<Uint8Array> {
  if (!plan.length) throw new Error('A PDF needs at least one page.');
  const source = await open(bytes);
  const out = await PDFDocument.create();
  await copyInto(out, source, plan.map((p) => p.page - 1));
  out.getPages().forEach((page, i) => {
    const angle = (page.getRotation().angle + plan[i].turn) % 360;
    page.setRotation(degrees((angle + 360) % 360));
  });
  return out.save();
}

export interface Placement {
  /** 1-based. */
  page: number;
  /** Position and size as fractions of the page as displayed, from its top left. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Draws the signature image into the page content, so it cannot be moved. */
export async function signPdf(bytes: Uint8Array, png: Uint8Array, at: Placement): Promise<Uint8Array> {
  const doc = await open(bytes);
  const page = doc.getPage(at.page - 1);
  const image = await doc.embedPng(png);
  const box = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = angle % 180 !== 0;
  // The signature's bottom-left corner as displayed, mapped to page space.
  const u = at.x;
  const v = at.y + at.height;
  const [x, y] = {
    0: [u, 1 - v],
    90: [v, u],
    180: [1 - u, v],
    270: [1 - v, 1 - u],
  }[angle as 0 | 90 | 180 | 270];
  page.drawImage(image, {
    x: box.x + x * box.width,
    y: box.y + y * box.height,
    width: at.width * (sideways ? box.height : box.width),
    height: at.height * (sideways ? box.width : box.height),
    rotate: degrees(angle),
  });
  return doc.save();
}
