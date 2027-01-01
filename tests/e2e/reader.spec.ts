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
  await expect(page.getByRole('button', { name: 'Single', exact: true })).toHaveAttribute('aria-pressed', 'true');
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

test('the text layer lies exactly over the drawn page', async ({ page }) => {
  await openFile(page, 'sample');
  const gap = () =>
    page.evaluate(() => {
      const sheet = document.querySelector('.page[data-page-number="1"]')!;
      const a = sheet.querySelector('canvas')!.getBoundingClientRect();
      const b = sheet.querySelector('.textLayer')!.getBoundingClientRect();
      return Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    });
  await expect.poll(gap).toBeLessThan(1.5);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(gap).toBeLessThan(1.5);
  await page.getByRole('button', { name: 'Book' }).click();
  await expect.poll(gap).toBeLessThan(1.5);
});

test('search marks sit on the drawn words and the scrollbar is at the edge', async ({ page }) => {
  await openFile(page, 'sample');
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: 'Find in document' }).fill('Line 9 of');
  const mark = page.locator('.page[data-page-number="1"] .textLayer .highlight').first();
  await expect(mark).toBeVisible();
  const off = await page.evaluate(() => {
    const hit = document.querySelector('.page[data-page-number="1"] .textLayer .highlight')!.getBoundingClientRect();
    const canvas = document.querySelector<HTMLCanvasElement>('.page[data-page-number="1"] canvas')!;
    const at = canvas.getBoundingClientRect();
    const k = canvas.width / at.width;
    const px = canvas.getContext('2d')!.getImageData((hit.left - at.left) * k, (hit.top - at.top) * k, hit.width * k, hit.height * k);
    // Where the ink starts and ends inside the mark, top to bottom.
    const rows = [...Array(px.height).keys()].filter((y) => [...Array(px.width).keys()].some((x) => px.data[(y * px.width + x) * 4] < 128));
    return { top: rows[0] / px.height, bottom: (px.height - 1 - rows[rows.length - 1]) / px.height };
  });
  // The letters are inside the mark, roughly centred, not hanging off one side.
  expect(off.top).toBeGreaterThan(0.02);
  expect(off.top).toBeLessThan(0.4);
  expect(off.bottom).toBeLessThan(0.45);

  const gap = await page.evaluate(
    () => document.querySelector('.viewport')!.getBoundingClientRect().right - document.querySelector('.viewer-container')!.getBoundingClientRect().right,
  );
  expect(gap).toBe(0);
});

test('page and zoom are remembered, separately for each view mode', async ({ page }) => {
  await openFile(page, 'sample');
  const number = page.getByLabel(/^Page number/);
  const zoom = page.getByRole('combobox', { name: 'Zoom level' });
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).toHaveValue('custom');
  const chosen = (await zoom.locator('option:checked').textContent())!;
  await number.fill('4');
  await number.press('Enter');
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(zoom).toHaveValue('page-fit');
  await page.getByRole('button', { name: 'Single' }).click();
  await expect(zoom.locator('option:checked')).toHaveText(chosen);

  // Writing to the database takes a moment; a reload must not cut it off.
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.open('pdf-reader');
    request.onsuccess = () => {
      const all = request.result.transaction('docs').objectStore('docs').getAll();
      all.onsuccess = () => {
        resolve(all.result[0].viewMode);
        request.result.close();
      };
    };
  }))).toBe('reader');
  await page.reload();
  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await expect(number).toHaveValue('4');
  await expect(zoom.locator('option:checked')).toHaveText(chosen);
});
