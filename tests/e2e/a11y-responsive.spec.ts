import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openFile, watchErrors } from './helpers';

/** The minimum window is 360 by 480 (see tauri.conf.json). */
const SIZES = [
  { width: 360, height: 640 },
  { width: 600, height: 800 },
  { width: 768, height: 1024 },
  // A 1440 px screen at 150% and 125% display scaling.
  { width: 960, height: 600 },
  { width: 1152, height: 720 },
  { width: 1440, height: 900 },
];

/** Buttons and fields that stick out of the window sideways. */
const clipped = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('nav button, .toolbar button, .toolbar select, .toolbar input, .panel button, .tool button')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        // The tab strip scrolls sideways, so a tab may be out of view there.
        return !el.closest('.doc-tabs') && r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
      })
      .map((el) => el.textContent || el.getAttribute('aria-label')),
  );

for (const size of SIZES) {
  test(`fits a ${size.width}px window`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(size);
    await page.goto('/');
    expect(await clipped(page)).toEqual([]);
    await openFile(page, 'sample');
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    expect(await clipped(page)).toEqual([]);
    // With several tabs the strip scrolls rather than stretching the window.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await (await chooser).setFiles(['second', 'rotated', 'large'].map((n) => `tests/fixtures/${n}.pdf`));
    await expect(page.locator('.reader .title')).toContainText('second.pdf');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // There must still be room to read.
    const viewer = (await page.locator('.viewport').boundingBox())!;
    expect(viewer.height).toBeGreaterThan(size.height * 0.4);
    await page.getByRole('button', { name: /^Comments/ }).click();
    expect(await clipped(page)).toEqual([]);
    await page.getByRole('button', { name: 'Side panel', exact: true }).click();
    await page.getByRole('group', { name: 'Pages of this PDF' }).waitFor();
    await page.getByRole('button', { name: 'Close side panel' }).click();
    // In a narrow window the side panel took the comments' place.
    const comments = page.getByRole('button', { name: 'Close comments panel' });
    if (size.width > 760) await comments.click();
    await expect(comments).toHaveCount(0);
    await page.getByRole('button', { name: 'All notes' }).click();
    await page.getByRole('searchbox', { name: 'Search all notes' }).waitFor();
    expect(await clipped(page)).toEqual([]);
    await page.getByRole('button', { name: 'Tools' }).click();
    expect(await clipped(page)).toEqual([]);
    await page.getByRole('button', { name: 'To Markdown' }).click();
    expect(await clipped(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

async function scan(page: Page) {
  const results = await new AxeBuilder({ page })
    // pdf.js builds these layers; its own markup is outside this app's control.
    .exclude('.textLayer')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no automatically detectable accessibility violations (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    expect(await scan(page), 'empty library').toEqual([]);
    await openFile(page, 'sample');
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.getByLabel('Notes for this PDF').fill('Something');
    expect(await scan(page), 'notes').toEqual([]);
    await page.getByRole('button', { name: 'Side panel', exact: true }).click();
    await page.getByRole('group', { name: 'Pages of this PDF' }).locator('canvas').first().waitFor();
    expect(await scan(page), 'small pages').toEqual([]);
    await openFile(page, 'paper');
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.getByRole('button', { name: '2 Results' }).waitFor();
    expect(await scan(page), 'contents').toEqual([]);
    await page.getByRole('button', { name: 'Page view' }).click();
    expect(await scan(page), 'page view').toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Close side panel' }).click();
    await page.getByRole('button', { name: /^Comments/ }).click();
    await page.getByRole('button', { name: 'Comment on this page' }).click();
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    expect(await scan(page), 'reader').toEqual([]);
    await page.getByRole('button', { name: 'Library' }).click();
    await page.getByRole('button', { name: 'New category' }).click();
    expect(await scan(page), 'dialog').toEqual([]);
    await page.getByRole('dialog').locator('input').fill('Work');
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await page.getByLabel('Categories of sample.pdf').click();
    expect(await scan(page), 'library').toEqual([]);
    await page.getByRole('button', { name: 'All notes' }).click();
    await page.getByRole('region', { name: 'sample.pdf' }).waitFor();
    expect(await scan(page), 'all notes').toEqual([]);
    await page.getByRole('button', { name: 'Tools' }).click();
    for (const tool of ['Merge', 'Split', 'Organize pages', 'Sign', 'To Markdown']) {
      await page.getByRole('navigation', { name: 'Document tools' }).getByRole('button', { name: tool }).click();
      expect(await scan(page), tool).toEqual([]);
    }
  });
}
