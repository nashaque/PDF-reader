import { expect, it } from 'vitest';
import { toMarkdown, type Run } from '../../src/tools/to-markdown';

const run = (text: string, y: number, size = 10, x = 50): Run => ({ text, x, y, size, width: text.length * size * 0.5 });

it('finds headings, paragraphs, lists and split words', () => {
  const { markdown, empty } = toMarkdown([
    [
      run('Annual report', 40, 20),
      run('Scope', 70, 14),
      run('The first para-', 90),
      run('graph runs over', 102),
      run('three lines.', 114),
      run('A second one with <tags>.', 140),
      run('• first item', 165),
      run('• second item that', 177),
      run('wraps', 189),
      run('2) numbered', 201),
    ],
    [],
    [run('Split', 40), run('in two', 40, 10, 80)],
  ]);
  expect(markdown).toBe(
    '# Annual report\n\n## Scope\n\nThe first paragraph runs over three lines.\n\nA second one with \\<tags>.\n\n' +
      '- first item\n- second item that wraps\n2. numbered\n\n---\n\nSplit in two\n',
  );
  expect(empty).toEqual([2]);
});

it('reports a document with no text', () => {
  expect(toMarkdown([[], []])).toEqual({ markdown: '\n', empty: [1, 2] });
});

it('does not let text become live pictures, links or HTML', () => {
  const evil = '\\<img src=x> ![a](https://example.com/p.png) [b]: https://example.com &lt;';
  const { markdown } = toMarkdown([[{ text: evil, x: 0, y: 10, width: 100, size: 10 }]]);
  expect(markdown.trim()).toBe('\\\\\\<img src=x> !\\[a]\\(https://example.com/p.png) [b]\\: https://example.com \\&lt;');
});
