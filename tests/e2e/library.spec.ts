import { expect, test, type Page } from '@playwright/test';
import { fixture, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

async function add(page: Page, ...names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add PDFs' }).click();
  await (await chooser).setFiles(names.map(fixture));
  for (const name of names) await expect(page.getByRole('heading', { name: `${name}.pdf` })).toBeVisible();
}

async function newCategory(page: Page, name: string, trigger = 'New category') {
  await page.getByRole('button', { name: trigger }).click();
  await page.getByRole('dialog').locator('input').fill(name);
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name, exact: true })).toBeVisible();
}

const rows = (page: Page) => page.locator('.doc h3');
const category = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name, exact: true });

test('creates nested categories, assigns by menu and drag, then filters', async ({ page }) => {
  const errors = watchErrors(page);
  await add(page, 'sample', 'second');
  await newCategory(page, 'Work');
  await newCategory(page, 'Reports', 'Add subcategory to Work');

  await page.getByLabel('Categories of sample.pdf').click();
  await page.getByRole('checkbox', { name: 'Reports' }).check();
  await category(page, 'Work').click();
  await expect(rows(page)).toHaveText(['sample.pdf']);

  await category(page, 'All documents').click();
  const row = page.locator('.doc', { hasText: 'second.pdf' }).locator('.summary');
  const from = (await row.boundingBox())!;
  const to = (await category(page, 'Work').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Remove second.pdf from Work' })).toBeVisible();

  await category(page, 'Uncategorized').click();
  await expect(rows(page)).toHaveCount(0);
  await category(page, 'All documents').click();
  await page.getByLabel('Search library').fill('reports');
  await expect(rows(page)).toHaveText(['sample.pdf']);
  expect(errors).toEqual([]);
});

test('shows note counts and finds documents by note text', async ({ page }) => {
  await add(page, 'sample', 'second');
  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await page.getByRole('button', { name: 'Comments', exact: true }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await page.getByRole('textbox', { name: 'Comment on page 1' }).fill('zebra crossing');
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('.doc', { hasText: 'sample.pdf' }).locator('.summary')).toHaveText('1 comment');
  await page.getByLabel('Search library').fill('zebra');
  await expect(rows(page)).toHaveText([/sample\.pdf/]);
});

test('deleting a category keeps the documents', async ({ page }) => {
  await add(page, 'sample');
  await newCategory(page, 'Temp');
  await page.getByLabel('Categories of sample.pdf').click();
  await page.getByRole('checkbox', { name: 'Temp' }).check();
  await page.getByRole('button', { name: 'Delete Temp' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(category(page, 'Temp')).toHaveCount(0);
  await expect(rows(page)).toHaveText(['sample.pdf']);
});

test('moves a category from the keyboard and confirms removing noted documents', async ({ page }) => {
  await add(page, 'sample');
  await newCategory(page, 'Alpha');
  await newCategory(page, 'Beta');
  await page.getByRole('button', { name: 'Move Beta' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Alpha' }).click();
  await expect(page.locator('.categories ul ul').getByRole('button', { name: 'Beta', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await page.getByRole('button', { name: 'Comments', exact: true }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Remove sample.pdf from library' }).click();
  await expect(page.getByRole('dialog')).toContainText('permanently lost');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(rows(page)).toHaveCount(1);
});
