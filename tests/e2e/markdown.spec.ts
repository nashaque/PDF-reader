import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers';

test('a PDF is saved as Markdown', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Tools' }).click();
  await page.getByRole('button', { name: 'To Markdown' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose PDF' }).click();
  await (await chooser).setFiles('tests/fixtures/sample.pdf');
  await page.getByRole('button', { name: 'Save as Markdown' }).click();
  await expect(page.locator('.result')).toContainText('Saved the Markdown file.');
  const text = await page.evaluate(async () => {
    const cache = await caches.open('pdfr-files');
    return (await cache.match(`/__files__/${encodeURIComponent('/saved/sample.md')}`))!.text();
  });
  expect(text).toContain('# sample page 1');
  expect(text).toContain('Line 1 of page 1: the quick brown fox jumps over.');
  expect(text).toContain('\n\n---\n\n# sample page 2');
  expect(errors).toEqual([]);
});
