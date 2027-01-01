import { expect, test, type Page } from '@playwright/test';
import { openFile, pageBox, setView, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

const zoomShown = (page: Page) =>
  page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('.page[data-page-number="1"]')!;
    return sheet.clientWidth / (420 * (96 / 72));
  });

/** What a trackpad pinch looks like to the page on Windows: no Ctrl key is down. */
const pinchWheel = (page: Page, deltaY: number, times: number) =>
  page.evaluate(
    async ([deltaY, times]) => {
      const box = document.querySelector('.viewer-container')!;
      for (let i = 0; i < times; i++) {
        box.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, bubbles: true, cancelable: true, clientX: 600, clientY: 400 }));
        await new Promise((r) => requestAnimationFrame(r));
      }
    },
    [deltaY, times],
  );

test('small trackpad steps add up to a zoom, in and out', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'sample');
  await page.getByLabel('Zoom level').selectOption('1');
  await expect.poll(() => zoomShown(page)).toBeCloseTo(1, 1);
  // Each step is under half a percent: one alone is invisible.
  await pinchWheel(page, -0.4, 100);
  await expect.poll(() => zoomShown(page)).toBeCloseTo(Math.exp(0.4), 1);
  await pinchWheel(page, 0.4, 100);
  await expect.poll(() => zoomShown(page)).toBeCloseTo(1, 1);
  expect(errors).toEqual([]);
});

test('pinches reported by the desktop shell zoom only over the page', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByLabel('Zoom level').selectOption('1');
  const pinch = (y: number) =>
    page.evaluate((y) => window.dispatchEvent(new CustomEvent('test-pinch', { detail: { factor: 1.5, x: 600, y } })), y);
  await pinch(5);
  await page.waitForTimeout(200);
  expect(await zoomShown(page)).toBeCloseTo(1, 1);
  await pinch(400);
  await expect.poll(() => zoomShown(page)).toBeCloseTo(1.5, 1);
  // Redrawn sharply after the pinch: the picture is as large as the page.
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.page[data-page-number="1"] canvas')!;
    return canvas.width / canvas.getBoundingClientRect().width;
  })).toBeGreaterThan(0.95);
});

test('multiple pages lie side by side and all of them are drawn', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'large');
  await setView(page, 'Multiple pages');
  await expect.poll(async () => (await pageBox(page, 3))!.y - (await pageBox(page, 1))!.y).toBeLessThan(2);
  const undrawn = () =>
    page.evaluate(() => {
      const view = document.querySelector('.viewer-container')!.getBoundingClientRect();
      return [...document.querySelectorAll('.pdfViewer .page')].filter((p) => {
        const r = p.getBoundingClientRect();
        return r.bottom > view.top + 5 && r.top < view.bottom - 5 && !p.querySelector('canvas');
      }).length;
    });
  await page.getByLabel('Zoom level').selectOption('0.75');
  await expect.poll(undrawn).toBe(0);
  await page.evaluate(() => (document.querySelector('.viewer-container')!.scrollTop = 6000));
  await expect.poll(undrawn).toBe(0);
  expect(await page.locator('.pdfViewer canvas').count()).toBeLessThan(60);
  // Scrolling cannot be switched here.
  await page.getByRole('button', { name: 'Page view' }).click();
  await expect(page.getByRole('button', { name: 'One page at a time' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('two pages can scroll, and one page can turn', async ({ page }) => {
  await openFile(page, 'sample');
  await setView(page, 'Two pages');
  await expect(page.locator('.pdfViewer .page')).toHaveCount(1);
  await setView(page, 'Continuous');
  await expect(page.locator('.pdfViewer .page')).toHaveCount(7);
  await expect.poll(async () => Math.abs((await pageBox(page, 2))!.y - (await pageBox(page, 3))!.y)).toBeLessThan(2);
  await setView(page, 'One page');
  await setView(page, 'One page at a time');
  await expect(page.locator('.pdfViewer .page')).toHaveCount(1);
});

test('fit to screen shows the whole page and keeps doing so', async ({ page }) => {
  await openFile(page, 'sample');
  await page.keyboard.press('Control+9');
  const fits = async () => {
    const sheet = (await page.locator('.page[data-page-number="1"] .canvasWrapper').boundingBox())!;
    const view = (await page.locator('.viewer-container').boundingBox())!;
    return sheet.y >= view.y - 1 && sheet.y + sheet.height <= view.y + view.height + 1 && sheet.height > view.height * 0.9;
  };
  await expect.poll(fits).toBe(true);
  await page.setViewportSize({ width: 1100, height: 560 });
  await expect.poll(fits).toBe(true);
  await page.getByRole('button', { name: 'Page view' }).click();
  await expect(page.getByRole('button', { name: /^Fit to screen/ })).toHaveAttribute('aria-pressed', 'true');
});

test('the side panel shows small pages, and keeps few of them', async ({ page }) => {
  const errors = watchErrors(page);
  await openFile(page, 'large');
  await page.keyboard.press('F4');
  const thumbs = page.getByRole('group', { name: 'Pages of this PDF' });
  await expect(thumbs.locator('canvas').first()).toBeVisible();
  expect(await thumbs.getByRole('button').count()).toBeLessThan(15);
  await thumbs.getByRole('button', { name: 'Go to page 3', exact: true }).click();
  await expect(page.getByLabel(/^Page number/)).toHaveValue('3');
  // Follows the page being read, far away too.
  await page.getByLabel(/^Page number/).fill('400');
  await page.getByLabel(/^Page number/).press('Enter');
  const far = thumbs.getByRole('button', { name: 'Go to page 400', exact: true });
  await expect(far).toHaveAttribute('aria-current', 'true');
  await expect(far.locator('canvas')).toBeVisible();
  await far.press('ArrowDown');
  await expect(page.getByLabel(/^Page number/)).toHaveValue('401');
  await page.getByRole('button', { name: 'Side panel', exact: true }).click();
  await expect(thumbs).toBeHidden();
  expect(errors).toEqual([]);
});

test('the contents lead to their pages', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Side panel' }).click();
  await page.getByRole('button', { name: 'Contents', exact: true }).click();
  await expect(page.getByText('no table of contents')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles('tests/fixtures/paper.pdf');
  const contents = page.getByRole('navigation', { name: 'Contents of this PDF' });
  await contents.getByRole('button', { name: '2 Results' }).click();
  await expect(page.getByLabel(/^Page number/)).toHaveValue('5');
  await contents.getByRole('button', { name: 'Expand 1 Introduction' }).click();
  await contents.getByRole('button', { name: '1.1 Background' }).click();
  await expect(page.getByLabel(/^Page number/)).toHaveValue('3');
});

/** Makes the page wait for some of what it asks of pdf.js, as a slow PDF does. */
async function slowDown(page: Page, action: string, delay: number) {
  await page.addInitScript(
    ([action, delay]) => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) {
        const send = () => (post as any).call(this, message, ...rest);
        if (message?.action === action) setTimeout(send, delay as number);
        else send();
      } as typeof post;
    },
    [action, delay],
  );
  await page.reload();
}

test('a contents entry clicked while the PDF is still opening is followed', async ({ page }) => {
  await slowDown(page, 'GetPage', 1500);
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Side panel' }).click();
  await page.getByRole('button', { name: 'Contents', exact: true }).click();
  await expect(page.getByText('no table of contents')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles('tests/fixtures/paper.pdf');
  await page.getByRole('navigation', { name: 'Contents of this PDF' }).getByRole('button', { name: '2 Results' }).click();
  expect(await page.locator('.viewer-container .page').count()).toBe(0);
  await expect(page.getByLabel(/^Page number/)).toHaveValue('5');
});

test('a resize right after a jump does not undo it', async ({ page }) => {
  // Holds back the app's reaction to a new size (after 100 ms) until just after
  // the jump has scrolled the pages, before the browser reports that.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    let held: (() => void)[] = [];
    window.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== 100) return later(fn, ms, ...rest);
      held.push(fn);
      return 0;
    }) as typeof window.setTimeout;
    const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    Object.defineProperty(Element.prototype, 'scrollTop', {
      ...scrollTop,
      set(this: Element, value: number) {
        scrollTop.set!.call(this, value);
        if (!this.matches('.viewer-container') || value < 1000 || !held.length) return;
        const due = held;
        held = [];
        (window as any).resized = true;
        queueMicrotask(() => due.forEach((fn) => fn()));
      },
    });
  });
  await page.reload();
  await openFile(page, 'paper');
  await page.getByRole('button', { name: 'Side panel' }).click();
  await page.getByRole('button', { name: 'Contents', exact: true }).click();
  await page.getByRole('button', { name: '2 Results' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).resized)).toBe(true);
  await page.waitForTimeout(200);
  await expect(page.getByLabel(/^Page number/)).toHaveValue('5');
  // This entry asks for the whole page, which a new size keeps.
  await expect(page.getByLabel('Zoom level')).toHaveValue('page-fit');
});

test('a menu opened while the PDF is still opening stays open', async ({ page }) => {
  await slowDown(page, 'GetPage', 1200);
  await openFile(page, 'sample');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles('tests/fixtures/paper.pdf');
  await expect(page.locator('.reader .title')).toContainText('paper.pdf');
  await expect(page.locator('.viewer-container .page')).toHaveCount(0);
  await page.getByRole('button', { name: 'Tab actions' }).click();
  await expect(page.getByRole('button', { name: 'Close all tabs' })).toBeVisible();
  expect(await page.locator('.viewer-container .page').count()).toBe(0);
  await expect(page.locator('.viewer-container .page').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close all tabs' })).toBeVisible();
});

test('a slow page does not pull back a reader who has moved on', async ({ page }) => {
  await slowDown(page, 'GetTextContent', 1200);
  await openFile(page, 'paper');
  await page.getByRole('button', { name: 'Side panel' }).click();
  await page.getByRole('button', { name: 'Contents', exact: true }).click();
  const number = page.getByLabel(/^Page number/);
  await page.getByRole('button', { name: '2 Results' }).click();
  await expect(number).toHaveValue('5');
  await number.fill('2');
  await number.press('Enter');
  await expect(number).toHaveValue('2');
  // Until the text of page 5 has arrived.
  await expect(page.locator('.page[data-page-number="5"] .textLayer span').first()).toBeAttached();
  await page.waitForTimeout(300);
  await expect(number).toHaveValue('2');
});

test('all tabs close together and come back together, after a restart too', async ({ page }) => {
  await openFile(page, 'sample');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles(['tests/fixtures/second.pdf', 'tests/fixtures/rotated.pdf']);
  await expect(page.locator('.doc-tab')).toHaveCount(3);
  await expect(page.locator('.reader .title')).toContainText('second.pdf');
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toBeEnabled();
  // Unsaved work is asked about once.
  await page.getByRole('button', { name: /^Comments/ }).click();
  await page.getByRole('button', { name: 'Comment on this page' }).click();
  await page.getByRole('button', { name: 'Tab actions' }).click();
  await page.getByRole('button', { name: 'Close all tabs' }).click();
  await expect(page.getByRole('dialog')).toContainText('second.pdf');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.doc-tab')).toHaveCount(3);
  await page.getByRole('button', { name: 'Tab actions' }).click();
  await page.getByRole('button', { name: 'Close all tabs' }).click();
  await page.getByRole('button', { name: 'Close without saving' }).click();
  await expect(page.locator('.doc-tab')).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Reader', exact: true }).click();
  await page.getByRole('button', { name: 'Reopen 3 closed tabs' }).click();
  await expect(page.locator('.doc-tab')).toHaveCount(3);
  await page.keyboard.press('Control+w');
  await expect(page.locator('.doc-tab')).toHaveCount(2);
  await page.keyboard.press('Control+Shift+T');
  await expect(page.locator('.doc-tab')).toHaveCount(3);
  // Nothing is left to bring back.
  await page.getByRole('button', { name: 'Tab actions' }).click();
  await expect(page.getByRole('button', { name: /^Reopen closed tab/ })).toBeDisabled();
});

test('selected text goes to the chosen site, and only when asked', async ({ page }) => {
  await openFile(page, 'sample');
  await page.evaluate(() => {
    const seen: unknown[] = ((window as any).searches = []);
    window.addEventListener('test-search', (e) => seen.push((e as CustomEvent).detail));
  });
  const select = () =>
    page.evaluate(() => {
      const line = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent!.startsWith('Line 3'))!;
      getSelection()!.selectAllChildren(line);
      document.querySelector('.viewer-container')!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
  await select();
  await page.getByRole('button', { name: 'Ask Claude' }).waitFor();
  expect(await page.evaluate(() => (window as any).searches.length)).toBe(0);
  await page.getByRole('button', { name: 'Ask another' }).click();
  await page.getByRole('button', { name: 'Ask Google' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).searches)).toEqual([
    { site: 'google', text: 'Line 3 of page 1: the quick brown fox jumps over.' },
  ]);
  // The last choice is offered first.
  await select();
  await expect(page.getByRole('button', { name: 'Ask Google' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Offer Ask on selected text' }).click();
  await select();
  await expect(page.getByRole('button', { name: 'Quote to note' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Ask/ })).toHaveCount(0);
});

test('highlights come in six colors and say when they were made', async ({ page }) => {
  await openFile(page, 'sample');
  await page.getByRole('button', { name: 'Purple', exact: true }).click();
  const line = (await page.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'Line 2 of' }).boundingBox())!;
  await page.mouse.move(line.x + 1, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width - 1, line.y + line.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.pdfr-layer .mark')).toHaveCSS('background-color', 'rgb(196, 161, 255)');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const year = String(new Date().getFullYear());
  await expect(page.locator('.panel .note .note-time')).toContainText(year);
  await page.getByLabel('Notes for this PDF').fill('A thought');
  await expect(page.locator('.pad-foot .note-time')).toContainText(`Edited`);
  await page.getByRole('button', { name: 'All notes' }).click();
  await expect(page.locator('.all-notes .entry .note-time')).toContainText(year);
});
