import { expect, test } from '@playwright/test';
import { openFile, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('the All notes tab lists, searches, exports and opens at the page', async ({ page }) => {
  const errors = watchErrors(page);
  const tabs = page.getByRole('navigation');
  await tabs.getByRole('button', { name: 'All notes' }).click();
  await expect(page.getByText('Nothing yet.')).toBeVisible();

  await openFile(page, 'sample');
  const number = page.getByLabel(/^Page number/);
  await number.fill('3');
  await number.press('Enter');
  await page.getByRole('button', { name: /^Comments/ }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await page.getByRole('textbox', { name: 'Comment on page 3' }).fill('Ask about the budget');
  await page.getByRole('button', { name: /^Notes/ }).last().click();
  await page.getByRole('textbox', { name: 'Notes for this PDF' }).fill('Overall a fair proposal');
  await number.fill('1');
  await number.press('Enter');

  await tabs.getByRole('button', { name: 'All notes' }).click();
  const doc = page.getByRole('region', { name: 'sample.pdf' });
  await expect(doc).toContainText('Overall a fair proposal');
  await expect(doc).toContainText('Ask about the budget');
  const search = page.getByRole('searchbox', { name: 'Search all notes' });
  await search.fill('nowhere');
  await expect(page.getByText('No notes match.')).toBeVisible();
  await search.fill('budget');

  await page.getByRole('button', { name: 'Export all as .md' }).click();
  // The browser build "saves" into its cache.
  const saved = () =>
    page.evaluate(async () => {
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) {
          if (request.url.includes('All%20notes.md')) return (await (await caches.open(name)).match(request))!.text();
        }
      }
      return '';
    });
  await expect.poll(saved).toMatch(/- p\. 3 \(.+\): Ask about the budget/);
  expect(await saved()).toContain('# sample.pdf');

  await doc.getByRole('button', { name: /Comment · p\. 3/ }).click();
  await expect(number).toHaveValue('3');

  // The same from a fresh start, with no document open.
  await number.fill('1');
  await number.press('Enter');
  await page.reload();
  await tabs.getByRole('button', { name: 'All notes' }).click();
  await page.getByRole('button', { name: /Comment · p\. 3/ }).click();
  await expect(number).toHaveValue('3');
  expect(errors).toEqual([]);
});
