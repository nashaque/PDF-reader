import { expect, test, type Page } from '@playwright/test';
import { concatTransformationMatrix, drawObject, PDFDocument, PDFName, popGraphicsState, pushGraphicsState } from '@cantoo/pdf-lib';
import { openFile, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

async function selectLine(page: Page, n: number) {
  const line = page.locator('.page[data-page-number="1"] .textLayer span', { hasText: `Line ${n} of page 1` });
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
}

const notesButton = (page: Page) => page.getByRole('button', { name: 'Notes', exact: true });
const pad = (page: Page) => page.getByLabel('Notes for this PDF');

test('Q quotes, but is just a letter while typing; deletions can be undone', async ({ page }) => {
  await openFile(page, 'sample');
  await selectLine(page, 2);
  await page.keyboard.press('q');
  await expect(pad(page)).toHaveValue(/Line 2 of page 1/);
  await pad(page).press('Control+End');
  await page.keyboard.type('q');
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
  await expect(pad(page)).toHaveValue(/q$/);

  await page.getByRole('button', { name: 'Delete highlight on page 1' }).click();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(0);
  // The pad keeps its quote.
  await expect(pad(page)).toHaveValue(/Line 2 of page 1/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);

  // Removing the text leaves the highlight.
  await pad(page).fill('');
  await expect(page.locator('.pdfr-layer .mark')).toHaveCount(1);
});

test('citations jump, the draft is kept, and the pad can be exported or left out', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  await notesButton(page).click();
  await pad(page).fill('secret (p. 4)');
  await expect(page.locator('.save-state')).toHaveText('Draft saved locally');
  await page.getByRole('group', { name: 'Cited pages' }).getByRole('button', { name: 'p. 4' }).click();
  await expect(page.getByLabel(/^Page number/)).toHaveValue('4');

  const stored = (path: string) =>
    page.evaluate(async (path) => {
      const hit = await (await caches.open('pdfr-files')).match(`/__files__/${encodeURIComponent(path)}`);
      return hit ? await hit.text() : null;
    }, path);
  await page.getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('button', { name: 'Export as .md' }).click();
  await expect.poll(() => stored('/saved/sample-notes.md')).toBe('secret (p. 4)');

  await page.getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('button', { name: 'Save copy without notes pad' }).click();
  await expect.poll(() => stored('/saved/sample-shared.pdf')).toContain('%PDF');
  expect(await stored('/saved/sample-shared.pdf')).not.toContain('FastReaderPad');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.save-state')).toHaveText('Saved to PDF');
  expect(await stored('/files/sample.pdf')).toContain('FastReaderPad');

  // The open panel is remembered.
  await page.reload();
  await page.getByRole('button', { name: 'Open sample.pdf' }).click();
  await expect(pad(page)).toHaveValue('secret (p. 4)');
  expect(errors).toEqual([]);
});

test('comments finish with Ctrl+Enter and are abandoned with Esc', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: /^Comments/ }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  const box = page.getByRole('textbox', { name: 'Comment on page 1' });
  await box.press('Escape');
  await expect(page.locator('.pdfr-layer .pin')).toHaveCount(0);
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await box.fill('kept');
  await box.press('Control+Enter');
  await expect(box).not.toBeFocused();
  await box.focus();
  await box.fill('changed');
  await box.press('Escape');
  await expect(box).toHaveValue('kept');
  await page.getByRole('button', { name: 'Jump to comment on page 1' }).click();
  await expect(page.locator('.pdfr-layer .pin')).toHaveClass(/flash/);
});

test('Esc steps back one thing at a time in full screen, keeping the place', async ({ page }) => {
  await openFile(page, 'large');
  const place = () =>
    page.evaluate(() => {
      const c = document.querySelector('.viewer-container')!;
      const n = Number(document.querySelector<HTMLInputElement>('.page-input')!.value);
      const p = c.querySelector<HTMLElement>(`.page[data-page-number="${n}"]`)!;
      return { n, at: (c.scrollTop - p.offsetTop) / p.offsetHeight };
    });
  await page.evaluate(() => {
    const c = document.querySelector('.viewer-container')!;
    const p = c.querySelector<HTMLElement>('.page[data-page-number="5"]')!;
    c.scrollTop = p.offsetTop + p.offsetHeight * 0.4;
  });
  await expect(page.getByLabel(/^Page number/)).toHaveValue('5');
  const before = await place();

  const full = page.getByRole('button', { name: /full screen/i });
  await page.getByRole('toolbar', { name: 'Document' }).getByRole('button', { name: 'Blue' }).click();
  await full.click();
  await expect(page.getByText('Highlighter on · Esc to stop')).toBeVisible();
  await expect.poll(async () => (await place()).n).toBe(before.n);
  expect(Math.abs((await place()).at - before.at)).toBeLessThan(0.05);

  const bar = page.getByRole('toolbar', { name: 'Document' });
  await page.keyboard.press('Escape'); // puts the highlighter down
  await expect(page.getByText('Highlighter on · Esc to stop')).toBeHidden();
  await expect(bar).not.toBeInViewport();
  await page.keyboard.press('Escape'); // leaves full screen
  await expect(bar).toBeInViewport();
  await expect.poll(async () => (await place()).n).toBe(before.n);
});

test('opens a page image larger than one read returns', async ({ page }) => {
  const doc = await PDFDocument.create();
  const [width, height] = [4200, 4200];
  const pixels = new Uint8Array(width * height).fill(200);
  const image = doc.context.register(
    doc.context.stream(pixels, { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }),
  );
  const sheet = doc.addPage([400, 400]);
  sheet.node.setXObject(PDFName.of('Im0'), image);
  sheet.pushOperators(pushGraphicsState(), concatTransformationMatrix(400, 0, 0, 400, 0, 0), drawObject('Im0'), popGraphicsState());

  await page.getByRole('navigation').getByRole('button', { name: 'Reader', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a PDF' }).click();
  await (await chooser).setFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('.page[data-page-number="1"] canvas')).toBeVisible();
});

test('Esc on an older empty comment keeps it', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: /^Comments/ }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  const box = page.getByRole('textbox', { name: 'Comment on page 1' });
  await box.press('Control+Enter');
  await box.focus();
  await box.press('Escape');
  await expect(page.locator('.pdfr-layer .pin')).toHaveCount(1);
});

test('the toolbar stays on one row and the menu closes with Esc', async ({ page }) => {
  const bar = page.getByRole('toolbar', { name: 'Document' });
  await openFile(page, 'sample');
  for (const width of [800, 960, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await bar.boundingBox())!.height, `${width}px`).toBeLessThan(50);
  }
  const more = page.getByRole('button', { name: 'More actions' });
  await more.click();
  const scroll = page.getByRole('button', { name: 'Place comment' });
  await expect(scroll).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(scroll).toBeHidden();
  await expect(more).toBeFocused();
});

test('the actions for selected text stay inside a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await openFile(page, 'sample');
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent!.startsWith('Line 3'))!;
    getSelection()!.selectAllChildren(line);
    document.querySelector('.viewer-container')!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
  const box = (await page.getByRole('toolbar', { name: 'Selected text' }).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(700);
  for (const list of ['Other colors', 'Ask another']) {
    await page.getByRole('button', { name: list }).click();
    const open = (await page.locator('.selection-menu .menu').boundingBox())!;
    const area = (await page.locator('.viewport').boundingBox())!;
    expect(open.x, list).toBeGreaterThanOrEqual(area.x);
    expect(open.x + open.width, list).toBeLessThanOrEqual(area.x + area.width);
    await page.keyboard.press('Escape');
  }
  // At the far left, and at the far right with the shorter bar without Ask.
  const endAt = (x: number) =>
    page.evaluate((x) => {
      const line = [...document.querySelectorAll<HTMLElement>('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent!.startsWith('Line 3'))!;
      line.style.transform = 'none';
      line.style.left = `${x - line.parentElement!.getBoundingClientRect().left - line.getBoundingClientRect().width}px`;
      getSelection()!.selectAllChildren(line);
      document.querySelector('.viewer-container')!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    }, x);
  await endAt(2);
  await page.getByRole('button', { name: 'Ask another' }).click();
  expect((await page.locator('.selection-menu .menu').boundingBox())!.x).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Offer Ask on selected text' }).click();
  await endAt(695);
  await page.getByRole('button', { name: 'Other colors' }).click();
  const colors = (await page.locator('.selection-menu .menu').boundingBox())!;
  expect(colors.x + colors.width).toBeLessThanOrEqual(700);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Offer Ask on selected text' }).click();
  // At the bottom of the window the lists open upwards.
  await page.setViewportSize({ width: 700, height: 420 });
  await page.evaluate(() => {
    const view = document.querySelector('.viewer-container')!;
    const line = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent!.startsWith('Line 6'))!;
    view.scrollTop += line.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom + 4;
    getSelection()!.selectAllChildren(line);
    view.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
  await page.getByRole('button', { name: 'Ask another' }).click();
  const open = (await page.locator('.selection-menu .menu').boundingBox())!;
  expect(open.y + open.height).toBeLessThanOrEqual(420);
});

test('the note menu closes with Esc and card colours change with a swatch', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: /^Notes/ }).click();
  const more = page.getByRole('button', { name: 'Note actions' });
  const item = page.getByRole('button', { name: 'Export as .txt' });
  await page.getByRole('button', { name: 'Highlight', exact: true }).click(); // highlighter on
  await more.click();
  await expect(item).toBeDisabled(); // nothing written yet
  await page.keyboard.press('Escape');
  await expect(item).toBeHidden();
  await expect(more).toBeFocused();
  // That Esc only closed the menu.
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate(() => {
    const line = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent!.startsWith('Line 3'))!;
    getSelection()!.selectAllChildren(line);
    document.querySelector('.viewer-container')!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
  const colors = page.getByRole('group', { name: 'Color of highlight on page 1' });
  await colors.getByRole('button', { name: 'Blue' }).click();
  await expect(colors.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.pdfr-layer .mark')).toHaveCSS('background-color', 'rgb(140, 200, 255)');
});
