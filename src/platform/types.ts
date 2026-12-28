export interface FileStamp {
  size: number;
  modifiedMs: number;
  readOnly: boolean;
}

/** Everything the UI needs from the operating system. */
export interface Platform {
  pickPdfs(multiple: boolean): Promise<string[]>;
  pickFolder(): Promise<string[]>;
  pickSavePath(defaultName: string): Promise<string | null>;
  /** Asks for a folder and returns unused file names in it for split output. */
  pickOutputs(baseName: string, count: number): Promise<string[]>;
  readFile(path: string): Promise<Uint8Array>;
  /** Part of a file, so a large PDF can be shown before it is read in full. */
  readRange(path: string, offset: number, length: number): Promise<Uint8Array>;
  /** Asks where to put a text file and writes it. False if cancelled. */
  exportText(defaultName: string, text: string): Promise<boolean>;
  writeFile(path: string, bytes: Uint8Array): Promise<FileStamp>;
  /** Resolves to null when the file no longer exists. */
  statFile(path: string): Promise<FileStamp | null>;
  /** PDFs the app was launched with. */
  takePendingFiles(): Promise<string[]>;
  /** A later launch of the app asked to open these. */
  onOpenFiles(handler: (paths: string[]) => void): void;
  onFilesDropped(handler: (paths: string[]) => void): void;
  /** `mayClose` resolving to false keeps the window open. */
  onCloseRequested(mayClose: () => Promise<boolean>): void;
  /** Opens the system print dialog for the page's print styles. */
  print(): Promise<void>;
  setFullscreen(on: boolean): Promise<void>;
}
