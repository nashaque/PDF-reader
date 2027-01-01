// End-to-end test of the real desktop app on Linux, through WebDriver.
// Needs: a release build, tauri-driver, WebKitWebDriver, xdotool and a display:
//   xvfb-run -a npm run test:desktop
import { PDFDocument } from '@cantoo/pdf-lib';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const app = resolve('src-tauri/target/release/fast-reader');
const home = mkdtempSync(join(tmpdir(), 'pdfr-desktop-'));
const docs = join(home, 'docs');
mkdirSync(docs);
for (const name of ['sample', 'second', 'large']) copyFileSync(`tests/fixtures/${name}.pdf`, join(docs, `${name}.pdf`));
const sample = join(docs, 'sample.pdf');
const shots = process.env.SHOTS;

// A private HOME keeps the test away from the real library.
// Stands in for the program that opens links, and notes what it was given.
const bin = join(home, 'bin');
const opened = join(home, 'opened.txt');
mkdirSync(bin);
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`, { mode: 0o755 });
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, XDG_DATA_HOME: join(home, 'data'), XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), GTK_USE_PORTAL: '0' };
const driver = spawn('tauri-driver', [], { env, cwd: home, stdio: 'ignore' });
const BASE = 'http://127.0.0.1:4444';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${JSON.stringify(json.value).slice(0, 400)}`);
  return json.value;
}

let session;
async function launch(...args) {
  const started = Date.now();
  const value = await call('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: app, args } } } });
  session = `/session/${value.sessionId}`;
  return started;
}
const quit = () => call('DELETE', session).then(() => sleep(800));
const js = (script, ...args) => call('POST', `${session}/execute/sync`, { script, args });
const screenshot = async (name) => shots && writeFileSync(join(shots, `${name}.png`), Buffer.from(await call('GET', `${session}/screenshot`), 'base64'));

async function until(what, check, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new Error(`Timed out: ${what}${last ? ` (${last.message})` : ''}`);
}

const text = (selector) => js('return document.querySelector(arguments[0])?.textContent ?? ""', selector);
const count = (selector) => js('return document.querySelectorAll(arguments[0]).length', selector);
/** Clicks the first button whose label or text matches. */
const press = (label) =>
  until(`button "${label}"`, () =>
    js(
      `const b = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === arguments[0] && !b.disabled);
       b?.click(); return !!b;`,
      label,
    ),
  );

const selectLine = (n) =>
  js(
    `const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((s) => s.textContent.startsWith('Line ' + arguments[0] + ' '));
     const range = document.createRange(); range.selectNodeContents(span);
     getSelection().removeAllRanges(); getSelection().addRange(range);`,
    n,
  );

const xdo = (...args) => execFileSync('xdotool', args, { env }).toString().trim();
/** Types a path into the native GTK file dialog that has just opened. */
async function fileDialog(path) {
  const id = await until('a native file dialog', () => xdo('search', '--onlyvisible', '--name', '^(Open|Save|Select|Save File|Open File|Select Folder)').split('\n')[0]);
  await sleep(700);
  xdo('windowfocus', id);
  // Without a window manager, typing straight away loses the character after
  // the one that opens GTK's location bar, so open it first.
  xdo('key', 'ctrl+a');
  xdo('type', '/');
  await sleep(500);
  xdo('type', '--delay', '15', path.slice(1));
  await sleep(500);
  xdo('key', 'Return');
  await sleep(700);
}

const screenshotScreen = async (name) => shots && execFileSync('import', ['-window', 'root', join(shots, `${name}.png`)], { env });
const findPrinted = (dir) =>
  readdirSync(dir, { recursive: true })
    .map((f) => join(dir, f))
    .find((f) => /output\.pdf$/.test(f) && statSync(f).size > 0);

const annotationsInFile = async (path) => {
  const doc = await PDFDocument.load(readFileSync(path), { updateMetadata: false });
  return doc.getPages().reduce((n, p) => n + (p.node.Annots()?.size() ?? 0), 0);
};

const results = [];
async function step(name, work) {
  try {
    const detail = await work();
    results.push(['PASS', name, detail]);
  } catch (error) {
    results.push(['FAIL', name, error.message]);
    await screenshot(`fail-${results.length}`).catch(() => {});
  }
  console.log(results.at(-1).filter(Boolean).join('  '));
}

try {
  await until('tauri-driver', () => fetch(`${BASE}/status`).then((r) => r.ok));

  await step('opens the PDF named on the command line', async () => {
    const started = await launch(sample);
    await until('page text', async () => (await text('.page[data-page-number="1"] .textLayer')).includes('sample page 1'));
    return `${Date.now() - started} ms from launch`;
  });
  await screenshot('reader');

  await step('scrolls to the last page', async () => {
    await js(`const c = document.querySelector('.viewer-container'); c.scrollTop = c.scrollHeight;`);
    await until('page 7', async () => (await text('.page[data-page-number="7"] .textLayer')).includes('page 7'));
    await until('page box shows 7', () => js(`return document.querySelector('.page-input').value === '7'`));
    await js(`document.querySelector('.viewer-container').scrollTop = 0`);
  });

  await step('highlights and quotes selected text', async () => {
    await until('page 1', async () => (await text('.page[data-page-number="1"] .textLayer')).includes('Line 2'));
    await selectLine(2);
    await press('Highlight');
    await until('a highlight', async () => (await count('.pdfr-layer .mark')) === 1);
    await press('Notes');
    await selectLine(4);
    await press('Quote selection');
    await until('two highlights', async () => (await count('.panel .note')) === 2);
    await until('the quote in the pad', () => js(`return document.querySelector('.pad').value.includes('Line 4 of page 1')`));
  });
  await screenshot('notes');

  await step('Save writes highlights into the file', async () => {
    await press('Save');
    await until('saved', async () => (await count('.dirty')) === 0);
    const n = await annotationsInFile(sample);
    if (n !== 2) throw new Error(`expected 2 annotations on disk, found ${n}`);
  });

  await step('book mode shows the cover alone, then a spread', async () => {
    await press('Close notes panel');
    await press('Page view');
    await press('Two pages');
    await until('cover alone', async () => (await count('.pdfViewer .page')) === 1);
    await press('Next page');
    await until('spread', async () => (await count('.pdfViewer .page')) === 2);
    await screenshot('book');
  });

  await step('notes and view mode survive a restart', async () => {
    await quit();
    await launch(sample);
    await until('book view restored', () => js(`return document.querySelector('.reader.mode-book') !== null`));
    await press('Notes');
    await until('two highlights', async () => (await count('.panel .note')) === 2);
    await until('the pad', () => js(`return document.querySelector('.pad').value.includes('Line 4 of page 1')`));
  });

  await step('exports the pad through the native dialog', async () => {
    const out = join(docs, 'pad.md');
    await press('Note actions');
    await press('Export as .md');
    await fileDialog(out);
    await until('file written', () => existsSync(out));
    if (!readFileSync(out, 'utf8').includes('Line 4 of page 1')) throw new Error('the export lacks the quote');
    await press('Close notes panel');
  });

  await step('All notes lists them and exports through the native dialog', async () => {
    await press('All notes');
    await until('the note listed', async () => (await text('.all-notes')).includes('Line 4 of page 1'));
    const out = join(docs, 'all.md');
    await press('Export all as .md');
    await fileDialog(out);
    await until('file written', () => existsSync(out));
    if (!readFileSync(out, 'utf8').includes('# sample.pdf')) throw new Error('the export lacks the document');
    await screenshot('all-notes');
  });

  await step('saves the open PDF as Markdown', async () => {
    await press('Tools');
    await press('To Markdown');
    await press('Use sample.pdf');
    const out = join(docs, 'sample.md');
    await press('Save as Markdown');
    await fileDialog(out);
    await until('file written', () => existsSync(out));
    if (!readFileSync(out, 'utf8').includes('# sample page 1')) throw new Error('the Markdown lacks the heading');
    await press('Reader');
  });

  await step('full screen hides the top bar, then brings it back', async () => {
    const bottom = () => js(`return document.querySelector('.reader > .toolbar').getBoundingClientRect().bottom`);
    await press('Full screen');
    await until('bar out of view', async () => (await bottom()) <= 0);
    await screenshot('fullscreen');
    // The real pointer, moved to the top edge as a person would.
    xdo('mousemove', '700', '400');
    let y = 2;
    await until('bar back', async () => {
      xdo('mousemove', '700', String((y = 5 - y)));
      await sleep(400);
      return (await bottom()) > 0;
    });
    await screenshot('fullscreen-bar');
    await press('Exit full screen');
    await until('normal again', () => js(`return !document.querySelector('.reader.is-fullscreen')`));
  });

  await step('library data stays under the identifier used before the rename', async () => {
    const data = join(home, 'data', 'io.github.nashaque.pdfreader');
    if (!existsSync(data)) throw new Error(`nothing at ${data}`);
  });

  await step('the webview cannot read files the user did not choose', async () => {
    const error = await call('POST', `${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        window.__TAURI_INTERNALS__.invoke('read_file', { path: '/etc/passwd' }).then(() => done('read it'), (e) => done(String(e)));`,
      args: [],
    });
    if (!/not been granted/.test(error)) throw new Error(error);
  });

  const ask = (script) => call('POST', `${session}/execute/async`, { script: `const done = arguments[arguments.length - 1]; ${script}`, args: [] });

  await step('the microphone, camera, screen and location are refused', async () => {
    const answers = await ask(`
      const media = navigator.mediaDevices;
      const tried = (name, work) => Promise.resolve().then(work).then(() => name + ': ALLOWED', (e) => name + ': ' + (e.name || e.code || e));
      Promise.all([
        tried('microphone', () => media.getUserMedia({ audio: true })),
        tried('camera', () => media.getUserMedia({ video: true })),
        tried('screen', () => media.getDisplayMedia({ video: true })),
        tried('location', () => new Promise((yes, no) => navigator.geolocation.getCurrentPosition(yes, (e) => no({ name: 'code ' + e.code }), { timeout: 4000 }))),
      ]).then(done);`);
    // Refused, or not there to be asked for. Anything else, such as "no device
    // found", would only mean that this computer has none.
    if (!answers.every((a) => /: (TypeError|NotAllowedError|code 1)$/.test(a))) throw new Error(answers.join(', '));
    return answers.join(', ');
  });

  await step('the window does not leave the app', async () => {
    const before = await js('return location.href');
    await js(`location.href = 'https://example.com/'`).catch(() => {});
    await sleep(1000);
    const after = await js('return location.href');
    if (after !== before) throw new Error(`went to ${after}`);
  });

  await step('Ask opens the chosen site in the browser, and only known ones', async () => {
    await press('Previous page');
    await until('page 1', async () => (await text('.page[data-page-number="1"] .textLayer')).includes('Line 3'));
    await selectLine(3);
    await js(`document.querySelector('.viewer-container').dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
    await press('Ask Claude');
    const address = await until('the browser', () => existsSync(opened) && readFileSync(opened, 'utf8').trim());
    if (!/^https:\/\/claude\.ai\/new\?q=[\w%]*Line%203%20of%20page%201/.test(address)) throw new Error(address);
    const other = await ask(`window.__TAURI_INTERNALS__.invoke('open_search', { site: 'https://example.com', text: 'x' }).then(() => done('opened'), () => done('refused'));`);
    if (other !== 'refused') throw new Error('another address was opened');
  });

  await step('side panel: pictures of the pages, and a page to jump to', async () => {
    await press('Side panel');
    await until('small pages', async () => (await count('.page-thumb canvas')) >= 2);
    await press('Go to page 2');
    await until('page 2', () => js(`return ['2', '3'].includes(document.querySelector('.page-input').value)`));
    await screenshot('side-panel');
    await press('Close side panel');
  });

  await step('library: add by native dialog, categorize and filter', async () => {
    await press('Library');
    await press('Add PDFs');
    await fileDialog(join(docs, 'second.pdf'));
    await until('two documents', async () => (await count('.doc')) === 2);
    await press('New category');
    await js(`document.querySelector('dialog input').value = 'Work'`);
    await press('OK');
    await until('category', () => js(`return !!document.querySelector('.categories [data-drop]:not([data-drop=""])')`));
    await js(`[...document.querySelectorAll('.doc')].find((d) => d.textContent.includes('second.pdf')).querySelector('input[type=checkbox]').click()`);
    await until('tagged', async () => (await count('.chip')) === 1);
    await press('Work');
    await until('filtered', async () => (await count('.doc')) === 1);
    await press('All documents');
    await screenshot('library');
  });

  await step('imports from Zotero, here a stand-in at its address', async () => {
    const paper = join(docs, 'paper.pdf');
    copyFileSync('tests/fixtures/paper.pdf', paper);
    const before = await count('.doc');
    const answers = {
      collections: [{ key: 'C1', data: { name: 'Dogs', parentCollection: false } }],
      items: [
        { key: 'P1', data: { itemType: 'journalArticle', title: 'From Zotero', date: '2019', creators: [{ firstName: 'Ada', lastName: 'Fox' }], tags: [{ tag: 'zoo' }], collections: ['C1'] } },
        { key: 'A1', data: { itemType: 'attachment', contentType: 'application/pdf', parentItem: 'P1' }, links: { enclosure: { href: `file://${paper}` } } },
      ],
    };
    const zotero = createServer((req, res) => res.end(JSON.stringify(answers[req.url.split('/')[4].split('?')[0]] ?? null)));
    await new Promise((yes, no) => zotero.on('error', no).listen(23119, '127.0.0.1', yes));
    try {
      await press('Import from Zotero');
      await until('the new document', async () => (await count('.doc')) === before + 1);
    } finally {
      zotero.close();
    }
    const row = await js(`return [...document.querySelectorAll('.doc')].find((d) => d.textContent.includes('paper.pdf')).textContent`);
    for (const part of ['From Zotero', 'Ada Fox · 2019', '#zoo', 'Dogs']) if (!row.includes(part)) throw new Error(`no "${part}" in ${row}`);
  });

  const merged = join(docs, 'merged-out.pdf');
  await step('merge through native dialogs produces a valid PDF', async () => {
    await press('Tools');
    for (const name of ['sample', 'second']) {
      await press('Add PDFs');
      await fileDialog(join(docs, `${name}.pdf`));
    }
    await until('two inputs', async () => (await count('.file-list li')) === 2);
    await press('Merge and save…');
    await fileDialog(merged);
    await until('file written', () => existsSync(merged));
    execFileSync('qpdf', ['--check', merged], { stdio: 'pipe' });
    const pages = (await PDFDocument.load(readFileSync(merged))).getPageCount();
    if (pages !== 10) throw new Error(`expected 10 pages, got ${pages}`);
  });

  await step('split into a chosen folder produces valid PDFs', async () => {
    const out = join(home, 'split');
    mkdirSync(out);
    await press('Split');
    await press('Choose PDF');
    await fileDialog(join(docs, 'sample.pdf'));
    await until('loaded', async () => (await text('.tool')).includes('7 pages'));
    await js(`document.querySelectorAll('input[name=split-mode]')[1].click()`);
    await js(`const i = document.querySelector('.tool input[type=text]'); i.value = '1-3, 4-'; i.dispatchEvent(new Event('input', { bubbles: true }))`);
    await press('Split and save…');
    await fileDialog(out);
    const second = join(out, 'sample-2.pdf');
    await until('files written', () => existsSync(second));
    for (const file of [join(out, 'sample-1.pdf'), second]) execFileSync('qpdf', ['--check', file], { stdio: 'pipe' });
    const pages = (await PDFDocument.load(readFileSync(second))).getPageCount();
    if (pages !== 4) throw new Error(`expected 4 pages, got ${pages}`);
  });

  await step('sign through native dialogs produces a valid PDF', async () => {
    const signed = join(docs, 'signed-out.pdf');
    await press('Sign');
    await press('Choose PDF');
    await fileDialog(join(docs, 'second.pdf'));
    await js(`document.querySelectorAll('input[name=sign-mode]')[1].click()`);
    await until('name field', () => js(`const i = document.querySelector('[aria-label="Name to sign with"]'); if (!i) return false; i.value = 'A. Reader'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`));
    await until('preview', () => js(`return !!document.querySelector('.signature-box img')`));
    await screenshot('sign');
    await press('Save signed copy…');
    await fileDialog(signed);
    await until('file written', () => existsSync(signed));
    execFileSync('qpdf', ['--check', signed], { stdio: 'pipe' });
  });

  await step('a second launch opens its file in a new tab of the running window', async () => {
    const second = spawn(app, [join(docs, 'large.pdf')], { env, cwd: home, stdio: 'ignore' });
    const exited = new Promise((r) => second.on('exit', r));
    await until('the file in the first window', async () => (await text('.reader .title')).includes('large.pdf'));
    if ((await count('.doc-tab')) < 2) throw new Error('the file did not get a tab of its own');
    if ((await Promise.race([exited, sleep(5000).then(() => 'still running')])) === 'still running') {
      second.kill();
      throw new Error('the second process kept running');
    }
  });

  await step('closing with unsaved notes in a background tab asks first', async () => {
    await until('comments button', () => js(`const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Comments')); b?.click(); return !!b;`));
    await press('Comment on this page');
    await until('unsaved marker', async () => (await count('.reader .title .dirty')) === 1);
    // Bring another tab to the front: the window must still ask about this one.
    await press('sample.pdf');
    await until('sample in front', async () => (await text('.reader .title')).includes('sample.pdf'));
    await js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })`);
    await until('the question', async () => (await text('dialog.modal')).includes('not yet written'));
    await press('Cancel');
    await sleep(500);
    if ((await count('.reader')) !== 1) throw new Error('the window closed despite Cancel');
  });

  await step('"Save and close" saves the background tab before closing', async () => {
    const file = join(docs, 'large.pdf');
    const before = await annotationsInFile(file);
    await js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })`);
    await until('the question', async () => (await text('dialog.modal')).includes('large.pdf'));
    await press('Save and close');
    await until('the comment in the file', async () => (await annotationsInFile(file)) === before + 1, 60000);
  });

  await step('a 500-page document opens and stays light', async () => {
    await quit();
    const started = await launch(join(docs, 'large.pdf'));
    await until('page text', async () => (await text('.page[data-page-number="1"] .textLayer')).includes('large page 1'), 30000);
    const open = Date.now() - started;
    await js(`const c = document.querySelector('.viewer-container'); c.scrollTop = c.scrollHeight / 2`);
    await until('middle pages drawn', () => js(`return Number(document.querySelector('.page-input').value) > 200 && !!document.querySelector('.page canvas')`));
    const canvases = await count('.pdfViewer canvas');
    if (canvases > 20) throw new Error(`${canvases} canvases alive`);
    return `${open} ms from launch, ${canvases} canvases`;
  });

  await step('image decoders load from inside the app', async () => {
    const found = await call('POST', `${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        Promise.all(['wasm/openjpeg.wasm', 'wasm/jbig2.wasm'].map((f) => fetch(new URL('pdfjs/' + f, document.baseURI))
          .then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)))).then(() => done('ok'), (e) => done(String(e)));`,
      args: [],
    });
    if (found !== 'ok') throw new Error(found);
  });

  await step('prints the chosen pages through the system dialog', async () => {
    await press('More actions');
    await press('Print…');
    await until('the page range box', () => js(`const i = document.querySelector('dialog input'); if (!i) return false; i.value = '1-2'; return true;`));
    await press('OK');
    const dialog = await until('print dialog', () => xdo('search', '--onlyvisible', '--name', '^Print').split('\n')[0], 30000);
    await sleep(1000);
    await screenshotScreen('print');
    // "Print to File" is the only printer here, and writes into HOME.
    // Positions within GTK's print dialog: the only printer, then "Print".
    const clickAt = async (x, y) => {
      xdo('mousemove', '--window', dialog, String(x), String(y));
      xdo('click', '1');
      await sleep(600);
    };
    await clickAt(81, 88);
    await clickAt(582, 488);
    const output = await until('printed file', () => findPrinted(home), 30000);
    await sleep(1500);
    const pages = (await PDFDocument.load(readFileSync(output))).getPageCount();
    if (pages !== 2) throw new Error(`expected 2 printed pages, got ${pages}`);
    return `${pages} pages printed to a file`;
  });
} finally {
  await quit().catch(() => {});
  driver.kill();
}

const failed = results.filter(([r]) => r === 'FAIL').length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
