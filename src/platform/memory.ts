// Browser stand-in for the desktop shell, used by `npm run dev` and the UI
// tests. "Files" live in the Cache API so they survive a reload.
import type { FileStamp, Pinch, Platform, ZoteroLibrary } from './types';

const CACHE = 'pdfr-files';
const url = (path: string) => `/__files__/${encodeURIComponent(path)}`;

async function put(path: string, bytes: Uint8Array): Promise<FileStamp> {
  const stamp = { size: bytes.length, modifiedMs: Date.now(), readOnly: false };
  const cache = await caches.open(CACHE);
  await cache.put(url(path), new Response(bytes.slice(), { headers: { 'x-stamp': JSON.stringify(stamp) } }));
  return stamp;
}

const match = async (path: string) => (await caches.open(CACHE)).match(url(path));

function chooseFiles(multiple: boolean, directory = false): Promise<string[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.multiple = multiple;
    if (directory) input.webkitdirectory = true;
    input.dataset.testid = 'file-input';
    input.style.display = 'none';
    const finish = (paths: string[]) => {
      input.remove();
      resolve(paths);
    };
    input.oncancel = () => finish([]);
    input.onchange = async () => finish(await importFiles([...(input.files ?? [])]));
    document.body.append(input);
    input.click();
  });
}

async function importFiles(files: File[]): Promise<string[]> {
  const pdfs = files.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
  return Promise.all(
    pdfs.map(async (file) => {
      const path = `/files/${file.webkitRelativePath || file.name}`;
      await put(path, new Uint8Array(await file.arrayBuffer()));
      return path;
    }),
  );
}

export const memoryPlatform: Platform = {
  pickPdfs: (multiple) => chooseFiles(multiple),
  pickFolder: () => chooseFiles(true, true),
  pickSavePath: async (name) => `/saved/${name}`,
  pickOutputs: async (base, count) => Array.from({ length: count }, (_, i) => `/saved/${base}-${i + 1}.pdf`),
  async readFile(path) {
    const hit = await match(path);
    if (!hit) throw new Error('File not found');
    return new Uint8Array(await hit.arrayBuffer());
  },
  async readRange(path, offset, length) {
    // Capped like the desktop shell's reads.
    return (await this.readFile(path)).slice(offset, offset + Math.min(length, 16 << 20));
  },
  async exportText(name, text) {
    await put(`/saved/${name}`, new TextEncoder().encode(text));
    return true;
  },
  writeFile: put,
  async statFile(path) {
    const hit = await match(path);
    return hit ? (JSON.parse(hit.headers.get('x-stamp')!) as FileStamp) : null;
  },
  takePendingFiles: async () => [],
  onOpenFiles() {},
  onFilesDropped(handler) {
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      const paths = await importFiles([...(e.dataTransfer?.files ?? [])]);
      if (paths.length) handler(paths);
    });
  },
  onCloseRequested() {},
  async print() {
    window.print();
  },
  async setFullscreen(on) {
    if (on) await document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) await document.exitFullscreen();
  },
  // The UI tests play the part of the desktop shell through these.
  onPinch: (handler) => window.addEventListener('test-pinch', (e) => handler((e as CustomEvent<Pinch>).detail)),
  async openSearch(site, text) {
    window.dispatchEvent(new CustomEvent('test-search', { detail: { site, text } }));
  },
  async zotero() {
    const library = (window as { testZotero?: ZoteroLibrary }).testZotero;
    if (!library) throw new Error('Zotero is not answering. Open Zotero on this computer and try again.');
    return library;
  },
};
