# Decision log

Entries are in order. Dates are UTC.

## 2026-12-28: Scope changes agreed before coding

The brief describes a web application. The owner changed it to a desktop application for Windows and Linux, built with Tauri rather than Electron for smaller installers and lower memory use. Save writes highlights and comments into the PDF file itself.

`storytold/pdfcraft`, listed as a UI reference, is a Rust application with a native GUI (MIT or Apache-2.0), so no code could be reused. Only interaction ideas are borrowed: a right-hand panel, a page-thumbnail organizer and an unsaved-changes marker.

## 2026-12-28: Milestone 1, architecture

- **Files stay on disk.** The brief asked for PDFs in IndexedDB. A desktop app that saves into the user's file should not keep a second copy, so IndexedDB holds only metadata, notes, categories and view preferences.
- **Small native layer.** Rust does dialogs, reading, atomic writing and launch arguments. Everything else is TypeScript. The webview can only read or write PDFs the user chose (dialog, drop or command line); those grants are kept so the library works after a restart. Dialogs run in Rust so the grant cannot be forged from the webview.
- **Platform adapter.** The UI talks to a `Platform` interface with a Tauri version and an in-browser version, so most behaviour can be tested with Playwright without a desktop shell.
- **Libraries.** Preact with signals instead of React (much smaller); `pdfjs-dist` legacy build, because system webviews, WebKitGTK especially, lag behind the newest JavaScript; `@cantoo/pdf-lib` instead of `pdf-lib`, which has had no release since 2021; `idb` as a thin IndexedDB wrapper.

## 2026-12-28: Milestone 2, reader

- **Use pdf.js's viewer component** (`PDFViewer`) instead of writing page layout from scratch. It already renders only the pages near the viewport, keeps a bounded number of canvases, and provides the text layer and find. A 500-page fixture keeps fewer than 15 canvases alive.
- **Book mode** is pdf.js's "even" spread, which puts the cover alone, combined with page-at-a-time scrolling. Under 720 px of viewer width it falls back to one page, and returns to two when the window widens. Choosing Book resets zoom to "whole page" so the spread fits.
- **Reader mode** offers continuous scrolling or single page, with side margins and full screen. In page-at-a-time layouts the wheel, arrows and Page Up/Down turn pages.
- **Per document** the app remembers view mode, page flow, zoom and last page, in the library record.
- **Links inside PDFs to the outside web are disabled**, so a document cannot navigate the app window.
