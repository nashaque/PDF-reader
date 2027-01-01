import { expect, test, type Page } from '@playwright/test';
import { openFile, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Open PDFs' });
const tab = (page: Page, name: string) => tabs(page).getByRole('button', { name: new RegExp(`^${name}\\.pdf`) });
const title = (page: Page) => page.locator('.reader .title');
const number = (page: Page) => page.getByLabel(/^Page number/);

async function openAnother(page: Page, names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles(names.map((n) => `tests/fixtures/${n}.pdf`));
}

async function highlight(page: Page) {
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  const box = (await page.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'Line 2 of' }).boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
}

test('each PDF gets a tab that keeps its page and unsaved highlights', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  await highlight(page);
  await number(page).fill('3');
  await number(page).press('Enter');
  await openAnother(page, ['second']);
  await expect(title(page)).toContainText('second.pdf');
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(2);
  await expect(tab(page, 'sample')).toContainText('Unsaved changes');

  await tab(page, 'sample').click();
  await expect(title(page)).toContainText('sample.pdf');
  await expect(number(page)).toHaveValue('3');
  await number(page).fill('1');
  await number(page).press('Enter');
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);

  // Opening an open file again goes to its tab.
  await openAnother(page, ['second']);
  await expect(title(page)).toContainText('second.pdf');
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(2);

  await page.keyboard.press('Control+Tab');
  await expect(title(page)).toContainText('sample.pdf');
  await page.keyboard.press('Control+Shift+Tab');
  await expect(title(page)).toContainText('second.pdf');
  await page.keyboard.press('Control+w');
  await expect(title(page)).toContainText('sample.pdf');
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('closing a tab with unsaved work asks first', async ({ page }) => {
  await openFile(page, 'sample');
  await highlight(page);
  await openAnother(page, ['second']);
  await expect(title(page)).toContainText('second.pdf');
  const close = tabs(page).getByRole('button', { name: 'Close sample.pdf' });
  await close.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(2);
  await expect(title(page)).toContainText('second.pdf');

  await close.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save and close' }).click();
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(1);
  await expect(title(page)).toContainText('second.pdf');
  // It was saved: reopened, it is clean and still highlighted.
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
  await expect(page.locator('.reader .title .dirty')).toHaveCount(0);
});

test('several files at once, rapid switching, Save as and closing the last tab', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  await openAnother(page, ['second', 'rotated']);
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(3);
  await expect(title(page)).toContainText('second.pdf');

  await tab(page, 'sample').click();
  await tab(page, 'rotated').click();
  await tab(page, 'second').click();
  await tab(page, 'rotated').click();
  await expect(title(page)).toContainText('rotated.pdf');
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await expect(tab(page, 'rotated')).toHaveAttribute('aria-current', 'page');

  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await page.keyboard.press('Control+Shift+s');
  await expect(tabs(page).locator('.doc-tab')).toHaveCount(3);
  await expect(title(page)).toContainText('rotated.pdf');

  for (const name of ['rotated', 'second', 'sample']) {
    await tabs(page).getByRole('button', { name: `Close ${name}.pdf` }).click();
  }
  await expect(page.getByText('No document is open.')).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
