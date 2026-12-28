import { expect, test } from '@playwright/test';
import { openFile, pageBox, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('loads a PDF and scrolls continuously', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  const viewer = page.getByRole('region', { name: /Pages of/ });
  await viewer.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(page.locator('.page[data-page-number="7"] .textLayer')).toContainText('page 7');
  await expect(page.getByLabel(/Page number/)).toHaveValue('7');
  expect(errors).toEqual([]);
});

test('renders only nearby pages of a large document', async ({ page }) => {
  await openFile(page, 'large');
  await expect(page.locator('.pdfViewer .page')).toHaveCount(500);
  expect(await page.locator('.pdfViewer canvas').count()).toBeLessThan(15);
});

test('book mode shows the cover alone and then spreads', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(page.locator('.pdfViewer .page')).toHaveCount(1);
  const cover = (await pageBox(page, 1))!;
  const view = (await page.locator('.viewer-container').boundingBox())!;
  expect(Math.abs(cover.x + cover.width / 2 - (view.x + view.width / 2))).toBeLessThan(20);

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.locator('.pdfViewer .page')).toHaveCount(2);
  const left = (await pageBox(page, 2))!;
  const right = (await pageBox(page, 3))!;
  expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  expect(right.x).toBeGreaterThan(left.x + left.width - 20);

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.page[data-page-number="4"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('book mode falls back to single pages on a narrow window', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Book' }).click();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.locator('.pdfViewer .page')).toHaveCount(2);
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.locator('.pdfViewer .page')).toHaveCount(1);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.locator('.pdfViewer .page')).toHaveCount(2);
});

test('view mode is remembered per document', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Book' }).click();
  await openFile(page, 'second');
  await expect(page.getByRole('button', { name: 'Reader', exact: true }).last()).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await openFile(page, 'sample');
  await expect(page.getByRole('button', { name: 'Book' })).toHaveAttribute('aria-pressed', 'true');
});

test('zooms and finds text', async ({ page }) => {
  await openFile(page, 'sample');
  const before = (await pageBox(page, 1))!.width;
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await pageBox(page, 1))!.width).toBeGreaterThan(before);
  await page.keyboard.press('Control+f');
  await page.getByLabel('Find in document').fill('page 5:');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('1 of 14');
});
