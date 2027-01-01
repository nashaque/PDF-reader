// Turns the positioned text of a PDF back into Markdown. A PDF has no
// paragraphs or headings, so they are judged from type size and line spacing.

/** A run of text with its position on the upright page, y downwards. */
export interface Run {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

interface Line {
  text: string;
  y: number;
  size: number;
}

/** Keeps the order the file wrote the text in, which follows columns more often than position does. */
function toLines(runs: Run[]): Line[] {
  const rows: Run[][] = [];
  let y = 0;
  for (const run of runs) {
    if (!run.text.trim()) continue;
    const row = rows[rows.length - 1];
    if (row && Math.abs(run.y - y) < run.size * 0.5) row.push(run);
    else {
      rows.push([run]);
      y = run.y;
    }
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    let end = 0;
    for (const run of row) {
      if (text && run.x - end > run.size * 0.2) text += ' ';
      text += run.text;
      end = run.x + run.width;
    }
    const longest = row.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    return {
      text: text.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim(),
      y: longest.y,
      size: Math.round(longest.size * 2) / 2,
    };
  });
}

/** The value that covers the most, by weight. */
function commonest(values: [number, number][]) {
  const totals = new Map<number, number>();
  for (const [value, weight] of values) totals.set(value, (totals.get(value) ?? 0) + weight);
  return [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

const BULLET = /^[•◦▪‣●○■·–*-]\s+|^[•◦▪‣●○■]/;
const NUMBER = /^(\d{1,3})[.)]\s+/;
/** Text from a PDF must not become live HTML, pictures or links when viewed. */
const escape = (text: string) => text.replace(/[\\<&]/g, '\\$&').replace(/!\[/g, '!\\[').replace(/\]([(:[])/g, ']\\$1').replace(/^([#>])/, '\\$1');

export function toMarkdown(pages: Run[][]) {
  const lines = pages.map(toLines);
  const all = lines.flat();
  const body = commonest(all.map((l) => [l.size, l.text.length]));
  const larger = [...new Set(all.map((l) => l.size).filter((s) => s >= body * 1.15))].sort((a, b) => b - a);
  const spacing = commonest(
    lines.flatMap((page) =>
      page.slice(1).flatMap((line, i): [number, number][] => {
        const gap = Math.round(line.y - page[i].y);
        return gap > 0 && gap < line.size * 3 && line.size === page[i].size ? [[gap, 1]] : [];
      }),
    ),
  );

  const written = lines.map((page) => {
    const blocks: { kind: 'heading' | 'item' | 'text'; prefix: string; text: string }[] = [];
    let previous: Line | undefined;
    for (const line of page) {
      const level = larger.indexOf(line.size);
      const bullet = BULLET.exec(line.text);
      const number = NUMBER.exec(line.text);
      const marker = bullet ?? number;
      const last = blocks[blocks.length - 1];
      const gap = previous ? line.y - previous.y : 0;
      const continues =
        last && previous && !marker && line.size === previous.size && gap > 0 &&
        gap <= Math.max(spacing * 1.35, line.size * 1.2);
      if (continues) {
        // A word split over two lines is put back together.
        last.text = /\p{L}[-\u00ad]$/u.test(last.text) && /^\p{Ll}/u.test(line.text)
          ? last.text.slice(0, -1) + line.text
          : `${last.text} ${line.text}`;
      } else if (level >= 0 && line.text.length < 200) {
        blocks.push({ kind: 'heading', prefix: `${'#'.repeat(Math.min(level + 1, 3))} `, text: line.text });
      } else if (marker) {
        blocks.push({ kind: 'item', prefix: number ? `${number[1]}. ` : '- ', text: line.text.slice(marker[0].length).trim() });
      } else {
        blocks.push({ kind: 'text', prefix: '', text: line.text });
      }
      previous = line;
    }
    return blocks
      .map((b, i) => `${i ? (b.kind === 'item' && blocks[i - 1].kind === 'item' ? '\n' : '\n\n') : ''}${b.prefix}${escape(b.text)}`)
      .join('');
  });

  return {
    markdown: written.filter(Boolean).join('\n\n---\n\n') + '\n',
    /** Pages with no text to take, usually scans. */
    empty: written.flatMap((text, i) => (text ? [] : [i + 1])),
  };
}
