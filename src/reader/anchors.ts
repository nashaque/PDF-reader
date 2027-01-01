// Converts between what is on screen and positions in PDF coordinates.
import type { Rect } from '../pdf-write/types';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Joins the fragments a selection produces into one box per line. */
export function mergeLines(boxes: Box[]): Box[] {
  const merged: Box[] = [];
  const sorted = boxes
    .filter((b) => b.right - b.left > 0.5 && b.bottom - b.top > 0.5)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  for (const box of sorted) {
    const line = merged.find((m) => {
      const overlap = Math.min(m.bottom, box.bottom) - Math.max(m.top, box.top);
      const sameLine = overlap > 0.5 * Math.min(m.bottom - m.top, box.bottom - box.top);
      const gap = Math.max(m.left, box.left) - Math.min(m.right, box.right);
      return sameLine && gap < (box.bottom - box.top) * 1.5;
    });
    if (!line) merged.push({ ...box });
    else {
      line.left = Math.min(line.left, box.left);
      line.top = Math.min(line.top, box.top);
      line.right = Math.max(line.right, box.right);
      line.bottom = Math.max(line.bottom, box.bottom);
    }
  }
  return merged;
}

export interface PointConverter {
  convertToPdfPoint(x: number, y: number): number[];
}

export function toPdfRect(box: Box, viewport: PointConverter): Rect {
  const [ax, ay] = viewport.convertToPdfPoint(box.left, box.top);
  const [bx, by] = viewport.convertToPdfPoint(box.right, box.bottom);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}
