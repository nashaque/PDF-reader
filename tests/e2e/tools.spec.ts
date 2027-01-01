import { expect, test, type Page } from '@playwright/test';
import { fixture, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Tools' }).click();
});

async function choose(page: Page, button: string, ...names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(names.map(fixture));
}

test('merges files and opens the result', async ({ page }) => {
  const errors = watchErrors(page);
  await choose(page, 'Add PDFs', 'sample', 'second');
  await page.getByRole('button', { name: 'Merge and save…' }).click();
  await expect(page.getByText('Saved merged.pdf.')).toBeVisible();
  await page.getByRole('button', { name: 'Open result' }).click();
  await expect(page.getByLabel('Page number, of 10')).toBeVisible();
  expect(errors).toEqual([]);
});

test('splits by range and reports bad input', async ({ page }) => {
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await choose(page, 'Choose PDF', 'sample');
  await page.getByLabel('One file for each range').check();
  await page.getByLabel('Pages', { exact: true }).fill('9');
  await page.getByRole('button', { name: 'Split and save…' }).click();
  await expect(page.getByRole('dialog')).toContainText('outside pages 1-7');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByLabel('Pages', { exact: true }).fill('1-3, 4-');
  await page.getByRole('button', { name: 'Split and save…' }).click();
  await expect(page.getByText('Saved 2 files.')).toBeVisible();
});

test('reorganizes pages', async ({ page }) => {
  const errors = watchErrors(page);
  await page.getByRole('button', { name: 'Organize pages' }).click();
  await choose(page, 'Choose PDF', 'second');
  await expect(page.locator('.pages canvas[data-rendered]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Delete page 2' }).click();
  await page.getByRole('button', { name: 'Move page 3 earlier' }).click();
  await page.getByRole('button', { name: 'Rotate page 1' }).click();
  await expect(page.locator('.pages li > span')).toHaveText(['Page 3', 'Page 1']);
  await page.getByRole('button', { name: 'Save new PDF…' }).click();
  await page.getByRole('button', { name: 'Open result' }).click();
  await expect(page.locator('.page[data-page-number="1"] .textLayer')).toContainText('second page 3');
  await expect(page.getByLabel('Page number, of 2')).toBeVisible();
  expect(errors).toEqual([]);
});

test('signs by drawing and by typing', async ({ page }) => {
  const errors = watchErrors(page);
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await choose(page, 'Choose PDF', 'sample');
  const pad = (await page.getByLabel('Signature drawing area').boundingBox())!;
  await page.mouse.move(pad.x + 30, pad.y + 60);
  await page.mouse.down();
  await page.mouse.move(pad.x + 200, pad.y + 90, { steps: 8 });
  await page.mouse.up();
  const box = page.getByRole('group', { name: /Signature position/ });
  // Measured against the page preview, which may itself still move on screen.
  const height = () => box.evaluate((el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top);
  await box.focus();
  // The preview has no height until its page is drawn.
  await expect.poll(height).toBeGreaterThan(0);
  const before = await height();
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(height).toBeLessThan(before);
  await page.getByRole('button', { name: 'Save signed copy…' }).click();
  await expect(page.getByText('Saved sample-signed.pdf.')).toBeVisible();

  await page.getByLabel('Type', { exact: true }).check();
  await page.getByLabel('Name to sign with').fill('A. Reader');
  await expect(page.getByAltText('Your signature')).toBeVisible();
  expect(errors).toEqual([]);
});
