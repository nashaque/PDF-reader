export type NoteKind = 'highlight' | 'comment' | 'quote';

/** [x1, y1, x2, y2] in PDF user space, with x1 < x2 and y1 < y2. */
export type Rect = [number, number, number, number];

export interface Note {
  id: string;
  kind: NoteKind;
  /** 1-based. */
  page: number;
  rects: Rect[];
  color: string;
  /** Text captured from the document. */
  quote: string;
  /** What the user wrote. */
  body: string;
  createdAt: number;
  updatedAt: number;
}
