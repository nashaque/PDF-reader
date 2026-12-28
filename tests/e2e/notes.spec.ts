import { expect, test, type Page } from '@playwright/test';
import { openFile, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

const line = (page: Page, n: number) =>
  page.locator('.page[data-page-number="1"] .textLayer span', { hasText: `Line ${n} of page 1` });

async function selectLine(page: Page, n: number) {
  const box = (await line(page, n).boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
}

/** The colour of the rendered page canvas just inside the end of a text line. */
async function canvasColorAfter(page: Page, n: number) {
  const box = (await line(page, n).boundingBox())!;
  return page.evaluate(
    ({ x, y }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.page[data-page-number="1"] canvas')!;
      const rect = canvas.getBoundingClientRect();
      const k = canvas.width / rect.width;
      return [...canvas.getContext('2d')!.getImageData((x - rect.left) * k, (y - rect.top) * k, 1, 1).data];
    },
    { x: box.x + box.width - 1, y: box.y + 1 },
  );
}

test('highlights, quotes and comments persist across a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');

  await selectLine(page, 1);
  await page.getByRole('toolbar', { name: 'Selected text' }).getByRole('button', { name: 'Green' }).click();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
  await expect(page.locator('.pdfr-layer .mark')).toHaveCSS('background-color', 'rgb(142, 224, 138)');

  await selectLine(page, 3);
  await page.getByRole('toolbar', { name: 'Selected text' }).getByRole('button', { name: 'Quote to note' }).click();
  await expect(page.locator('.panel blockquote').last()).toHaveText('Line 3 of page 1: the quick brown fox jumps over.');
  await page.getByLabel('Note for quote on page 1').fill('Worth citing');

  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.locator('.page[data-page-number="1"]').click({ position: { x: 200, y: 450 } });
  await page.getByLabel('Note for comment on page 1').fill('Pinned here');
  await expect(page.locator('.pdfr-layer .pin')).toHaveCount(1);
  await expect(page.getByText('Unsaved changes')).toBeAttached();

  await page.reload();
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.locator('.panel .note')).toHaveCount(3);
  await expect(page.getByLabel('Note for quote on page 1')).toHaveValue('Worth citing');
  expect(errors).toEqual([]);
});

test('saved annotations are read back from the file and hidden from the page canvas', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Annotate' }).click();
  await selectLine(page, 2);
  await page.keyboard.press('Control+s');
  await expect(page.getByText('Unsaved changes')).not.toBeAttached();

  // Forget the database, keeping only the file: notes must come from the PDF.
  await page.goto('/');
  await page.evaluate(
    () => new Promise((resolve) => (indexedDB.deleteDatabase('pdf-reader').onsuccess = resolve)),
  );
  await page.reload();
  await page.getByRole('navigation').getByRole('button', { name: 'Reader', exact: true }).click();
  await page.evaluate(() => {
    const input = HTMLInputElement.prototype;
    const click = input.click;
    // Reuse the stored file instead of importing the fixture over it.
    input.click = function (this: HTMLInputElement) {
      input.click = click;
      Object.defineProperty(this, 'files', { value: [] });
    };
  });
  await page.evaluate(async () => {
    const cache = await caches.open('pdfr-files');
    const bytes = await (await cache.match('/__files__/%2Ffiles%2Fsample.pdf'))!.arrayBuffer();
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'sample.pdf', { type: 'application/pdf' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }));
  });
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
  // The highlight comes from the overlay only, so the canvas stays white.
  await expect.poll(() => canvasColorAfter(page, 2)).toEqual([255, 255, 255, 255]);
});

test('deleting a note removes it from the page', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await expect(page.locator('.pdfr-layer .pin')).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete comment on page 1' }).click();
  await expect(page.locator('.pdfr-layer .pin')).toHaveCount(0);
});

test('a copy of an annotated file does not take the original notes', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await page.getByLabel('Note for comment on page 1').fill('original');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).not.toBeAttached();
  await page.getByLabel('Note for comment on page 1').fill('original, edited');

  await page.evaluate(async () => {
    const cache = await caches.open('pdfr-files');
    const bytes = await (await cache.match('/__files__/%2Ffiles%2Fsample.pdf'))!.arrayBuffer();
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'copy.pdf', { type: 'application/pdf' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }));
  });
  await expect(page.getByTitle('/files/copy.pdf')).toBeVisible();
  await expect(page.getByLabel('Note for comment on page 1')).toHaveValue('original');

  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).and(page.locator('[aria-pressed="false"]')).click({ timeout: 1000 }).catch(() => {});
  await expect(page.getByLabel('Note for comment on page 1')).toHaveValue('original, edited');
});

test('printing renders the chosen pages', async ({ page }) => {
  await openFile(page, 'sample');
  await page.evaluate(() => {
    window.print = () => {
      (window as any).printed = document.querySelectorAll('#print-root img').length;
    };
  });
  await page.getByRole('button', { name: 'Print' }).click();
  await page.getByRole('dialog').locator('input').fill('2-3');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).printed)).toBe(2);
});
