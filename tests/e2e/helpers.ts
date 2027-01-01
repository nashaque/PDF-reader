import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}.pdf`, import.meta.url));

/** Collects page errors so each test can assert that there were none. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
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
