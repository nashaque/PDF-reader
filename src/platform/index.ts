import type { Platform } from './types';

export type { FileStamp, Pinch, Platform, ZoteroLibrary } from './types';
export let platform: Platform;

export async function initPlatform() {
  platform =
    '__TAURI_INTERNALS__' in window
      ? (await import('./tauri')).tauriPlatform
      : (await import('./memory')).memoryPlatform;
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const baseName = (path: string) => fileName(path).replace(/\.pdf$/i, '');
