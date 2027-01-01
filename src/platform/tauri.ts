import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { FileStamp, Pinch, Platform } from './types';

export const tauriPlatform: Platform = {
  pickPdfs: (multiple) => invoke('pick_pdfs', { multiple }),
  pickFolder: () => invoke('pick_folder'),
  pickSavePath: (defaultName) => invoke('pick_save_path', { defaultName }),
  pickOutputs: (baseName, count) => invoke('pick_outputs', { baseName, count }),
  readFile: async (path) => new Uint8Array(await invoke<ArrayBuffer>('read_file', { path })),
  readRange: async (path, offset, length) =>
    new Uint8Array(await invoke<ArrayBuffer>('read_range', { path, offset, length })),
  exportText: (defaultName, text) => invoke('export_text', { defaultName, text }),
  writeFile: (path, bytes) =>
    invoke<FileStamp>('write_file', bytes, { headers: { path: encodeURIComponent(path) } }),
  statFile: (path) => invoke('stat_file', { path }),
  takePendingFiles: () => invoke('take_pending_files'),
  onOpenFiles: (handler) => void listen<string[]>('open-files', (e) => handler(e.payload)),
  onFilesDropped: (handler) => void listen<string[]>('files-dropped', (e) => handler(e.payload)),
  onCloseRequested: (mayClose) =>
    void getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await mayClose())) event.preventDefault();
    }),
  print: () => invoke('print_page'),
  setFullscreen: (on) => getCurrentWindow().setFullscreen(on),
  onPinch: (handler) => void listen<Pinch>('pinch', (e) => handler(e.payload)),
  openSearch: (site, text) => invoke('open_search', { site, text }),
  zotero: () => invoke('zotero_library'),
};
