import { expect, test, type Page } from '@playwright/test';
import { fixture, openFile, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

async function add(page: Page, names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add PDFs' }).click();
  await (await chooser).setFiles(names.map(fixture));
  await expect(page.locator('.doc')).toHaveCount(names.length);
  await expect(page.getByText(/^\d+ documents?\. Added/)).toBeVisible();
}
const doc = (page: Page, name: string) => page.locator('.doc', { hasText: name });

test('fills in details from the files and keeps what is typed', async ({ page }) => {
  const errors = watchErrors(page);
  await add(page, ['paper', 'second']);
  await page.getByRole('button', { name: 'Fill in details (2)' }).click();
  await expect(doc(page, 'paper.pdf')).toContainText('On Lazy Dogs');
  await expect(doc(page, 'paper.pdf')).toContainText('Ada Fox; Ben Hound · 2021');
  // The title leads; without one, the file's name does.
  await expect(page.getByRole('heading', { name: 'On Lazy Dogs' })).toBeVisible();
  await expect(doc(page, 'paper.pdf').locator('.file-name')).toHaveText('paper.pdf');
  await expect(page.getByRole('heading', { name: 'second.pdf' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Fill in details/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Details of paper.pdf' }).click();
  await expect(page.getByLabel('DOI')).toHaveValue('10.1234/dogs.2021.7');
  await page.getByLabel('Journal or publisher').fill('Kennel Letters');
  await page.getByLabel('Title').fill('My own title');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(doc(page, 'paper.pdf')).toContainText('Kennel Letters');

  await page.getByLabel('Search library').fill('kennel hound');
  await expect(page.locator('.doc')).toHaveCount(1);
  await page.getByLabel('Search library').fill('');
  await page.getByRole('button', { name: '#foxes' }).click();
  await expect(page.locator('.doc')).toHaveCount(1);
  await page.getByLabel('Tag', { exact: true }).selectOption('');
  await expect(page.locator('.doc')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('details typed before the file was read are kept, and the rest is filled in', async ({ page }) => {
  await add(page, ['paper']);
  await page.getByRole('button', { name: 'Details of paper.pdf' }).click();
  await page.getByLabel('Title').fill('Mine');
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.getByRole('button', { name: 'Fill in details (1)' }).click();
  await expect(doc(page, 'paper.pdf')).toContainText('Ada Fox');
  await expect(doc(page, 'paper.pdf')).toContainText('Mine');
});

test('opening a PDF learns its details too', async ({ page }) => {
  await openFile(page, 'paper');
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(async () => {
    await page.getByRole('button', { name: 'All notes' }).click();
    await page.getByRole('button', { name: 'Library' }).click();
    await expect(doc(page, 'paper.pdf')).toContainText('On Lazy Dogs', { timeout: 500 });
  }).toPass();
});

test('imports from Zotero, and again without doubling or undoing edits', async ({ page }) => {
  await page.getByRole('button', { name: 'Import from Zotero' }).click();
  await expect(page.getByRole('dialog')).toContainText('Open Zotero');
  await page.getByRole('button', { name: 'OK' }).click();

  await add(page, ['paper']);
  await page.evaluate(() => {
    const item = { title: 'From Zotero', authors: 'Ada Fox', year: '2019', journal: 'J. Dogs', doi: '', tags: ['zoo'] };
    (window as any).testZotero = {
      items: [
        { ...item, key: 'A1', path: '/files/paper.pdf', collections: ['C2'] },
        { ...item, key: 'A2', path: '/files/other.pdf', title: 'Another', collections: [] },
      ],
      collections: [
        { key: 'C2', name: 'Dogs', parent: 'C1' },
        { key: 'C1', name: 'Animals', parent: null },
      ],
      absent: 3,
    };
  });
  const run = () => page.getByRole('button', { name: 'Import from Zotero' }).click();
  await run();
  await expect(page.getByText('Zotero: 1 added, 1 updated. 3 of its PDFs are not on this computer.')).toBeVisible();
  await expect(page.locator('.doc')).toHaveCount(2);
  await expect(doc(page, 'paper.pdf')).toContainText('From Zotero');
  await page.getByRole('button', { name: 'Animals', exact: true }).click();
  await expect(page.locator('.doc')).toHaveCount(1);
  await page.getByRole('button', { name: 'All documents' }).click();

  // Edits by hand outlast the next import.
  await page.getByRole('button', { name: 'Remove paper.pdf from Dogs' }).click();
  await page.getByRole('button', { name: 'Details of paper.pdf' }).click();
  await page.getByLabel('Title').fill('Corrected');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(doc(page, 'paper.pdf')).toContainText('Corrected');
  await run();
  await expect(page.getByText('Zotero: 0 added, 2 updated.')).toBeVisible();
  await expect(page.locator('.doc')).toHaveCount(2);
  await expect(doc(page, 'paper.pdf')).toContainText('Corrected');
  await expect(doc(page, 'paper.pdf').locator('.chip')).toHaveCount(0);
  await expect(page.locator('.categories').getByRole('button', { name: 'Dogs', exact: true })).toHaveCount(1);
});
