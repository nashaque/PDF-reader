import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}.pdf`, import.meta.url));

/** Collects page errors so each test can assert that there were none. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Leaving a PDF while one of its pages loads makes pdf.js log that the page was
  // not read, and then that it cannot be drawn. That is the page being given up.
  let givenUp = 0;
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/^Unable to get page for page view Error: Transport destroyed/.test(text)) givenUp++;
    else if (givenUp && /^renderView: Error: pdfPage is not loaded/.test(text)) givenUp--;
    else errors.push(text);
  });
  return errors;
}

export async function openFile(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('button', { name: 'Reader', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  const openButton = page.getByRole('button', { name: /^Open( a PDF)?$/ });
  await openButton.click();
  await (await chooser).setFiles(fixture(name));
  await expect(page.locator('.page[data-page-number="1"] .textLayer')).toContainText(`${name} page 1`);
  // Pages show first; editing waits for the file's notes.
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toBeEnabled();
}

export const pageBox = (page: Page, n: number) => page.locator(`.page[data-page-number="${n}"]`).boundingBox();

export async function setView(page: Page, choice: string) {
  await page.getByRole('button', { name: 'Page view' }).click();
  await page.getByRole('button', { name: choice, exact: choice === 'One page' }).click();
}
