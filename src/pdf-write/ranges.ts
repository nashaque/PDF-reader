/** Parses "1-3, 5, 8-" into 1-based page numbers, in the order written. */
export function parsePages(spec: string, pageCount: number): number[] {
  return parseRanges(spec, pageCount).flat();
}

/** One array of page numbers for each comma-separated part. */
export function parseRanges(spec: string, pageCount: number): number[][] {
  const parts = spec.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Enter at least one page.');
  return parts.map((part) => {
    const match = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!match || (!match[1] && !match[3])) throw new Error(`"${part}" is not a page or range.`);
    const [, a, dash, b] = match;
    const first = a ? Number(a) : 1;
    const last = b ? Number(b) : dash ? pageCount : first;
    if (first < 1 || last > pageCount || first > last) {
      throw new Error(`"${part}" is outside pages 1-${pageCount}.`);
    }
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
}
