# Decision log

Entries are in the order they were written. Each time is that of the commit that recorded the entry (the last one, when written).

## 2026-12-28 12:12 UTC: Scope changes agreed before coding

The brief describes a web application. The owner changed it to a desktop application for Windows and Linux, built with Tauri rather than Electron for smaller installers and lower memory use. Save writes highlights and comments into the PDF file itself.

`storytold/pdfcraft`, listed as a UI reference, is a Rust application with a native GUI (MIT or Apache-2.0), so no code could be reused. Only interaction ideas are borrowed: a right-hand panel, a page-thumbnail organizer and an unsaved-changes marker.

## 2026-12-28 12:12 UTC: Milestone 1, architecture

- **Files stay on disk.** The brief asked for PDFs in IndexedDB. A desktop app that saves into the user's file should not keep a second copy, so IndexedDB holds only metadata, notes, categories and view preferences.
- **Small native layer.** Rust does dialogs, reading, atomic writing and launch arguments. Everything else is TypeScript. The webview can only read or write PDFs the user chose (dialog, drop or command line); those grants are kept so the library works after a restart. Dialogs run in Rust so the grant cannot be forged from the webview.
- **Platform adapter.** The UI talks to a `Platform` interface with a Tauri version and an in-browser version, so most behaviour can be tested with Playwright without a desktop shell.
- **Libraries.** Preact with signals instead of React (much smaller); `pdfjs-dist` legacy build, because system webviews, WebKitGTK especially, lag behind the newest JavaScript; `@cantoo/pdf-lib` instead of `pdf-lib`, which has had no release since 2021; `idb` as a thin IndexedDB wrapper.

## 2026-12-28 12:14 UTC: Milestone 2, reader

- **Use pdf.js's viewer component** (`PDFViewer`) instead of writing page layout from scratch. It already renders only the pages near the viewport, keeps a bounded number of canvases, and provides the text layer and find. A 500-page fixture keeps fewer than 15 canvases alive.
- **Book mode** is pdf.js's "even" spread, which puts the cover alone, combined with page-at-a-time scrolling. Under 720 px of viewer width it falls back to one page, and returns to two when the window widens. Choosing Book resets zoom to "whole page" so the spread fits.
- **Reader mode** offers continuous scrolling or single page, with side margins and full screen. In page-at-a-time layouts the wheel, arrows and Page Up/Down turn pages.
- **Per document** the app remembers view mode, page flow, zoom and last page, in the library record.
- **Links inside PDFs to the outside web are disabled**, so a document cannot navigate the app window.

## 2026-12-28 12:21 UTC: Review of milestones 1 and 2

A separate review agent reported nine issues; all were fixed. The serious ones: two overlapping saves shared one temporary file and could have corrupted a PDF (each write now has its own); a second app instance could overwrite the first one's file permissions (now single-instance, and a second launch hands its file to the open window); and symlinks named `.pdf` could reach other files. The rest: page keys now scroll to the edge before turning; pinch zoom is proportional; reader and book views remember separate zoom levels; side margins no longer cause horizontal scrolling; the full-screen toolbar stays legible; and overlapping or failed opens no longer leak documents.

## 2026-12-28 12:21 UTC: Milestone 3, annotation and notes

- **Format.** Highlights and quote notes are `/Highlight` annotations with quad points and their own appearance streams; comments are `/Text` annotations. Each carries an app-specific name and a small private data entry, so they can be read back exactly while other programs' annotations are never touched. The text another reader edits (`/Contents`) wins over the private copy.
- **Source of truth.** The file holds saved notes; the database holds unsaved ones, written on every keystroke. If a file is replaced by a copy without the notes, the app keeps its stored notes and marks them unsaved rather than dropping them.
- **No double drawing.** pdf.js accepts a per-annotation `noView` flag, so the app's own annotations are hidden from the page canvas and drawn by an editable overlay instead. A test checks the canvas pixel.
- **Safety.** Password-protected files are never rewritten. Signed files and files changed by another program prompt first. Saving re-reads the current file, so outside changes are preserved.
- **Printing** renders pages from a temporary copy that includes the current notes, at 150 dpi, so what prints matches what is on screen.
- **Found by testing:** pdf.js 6 removed `convertToViewportRectangle`; and a `z-index` on the overlay stopped highlights blending with the text.

## 2026-12-28 12:23 UTC: Milestone 4, library

- **Own pointer-based drag and drop.** Tauri's native file drop disables HTML5 drag and drop on Windows, and the native drop is needed to get file paths. Dragging documents onto categories (and categories onto each other) therefore uses pointer events. Every drag action has a keyboard route: a checkbox menu per document.
- **Categories are tags.** A document can be in several; selecting a parent includes its subcategories. Deleting a category never deletes documents.
- **Existing annotations are read when a file is added**, so counts and search cover notes made earlier or on another machine.
- **Search** matches name, path, category names and note text. It does not index the full text of PDFs.
- **Long lists** show 100 rows with "Show more" instead of virtualizing.

## 2026-12-28 12:26 UTC: Milestone 5, document tools

- **All tools write new files**, chosen in a save dialog; inputs are never changed. Multi-file splits go to a chosen folder under names that do not yet exist.
- **Signing is visual only.** A drawn or typed signature becomes an image in the page content. It is not a certificate signature, and the screen says so. Placement is computed per page rotation and tested at 0, 90, 180 and 270 degrees.
- **Merge, split and reorganize copy pages into a new document**, which drops bookmarks and interactive form structure. Preserving them was judged out of scope.
- **Verification** of tool output uses pdf.js (a different parser from the one that wrote it) and `qpdf --check`.

## 2026-12-28 12:29 UTC: Review of milestones 3 and 4

Two review agents found several data-loss paths, all fixed:

- Opening another file while a save waited on a dialog could write the second document over the first. Opening, closing and saving now run strictly one at a time, on the document that was open when the save was requested.
- Copies of a PDF carry the same note identifiers, so one copy could take the other's notes. Notes are now keyed by document and identifier together.
- Save no longer deletes app annotations it cannot read back, and it reports notes whose page no longer exists instead of dropping them.
- Different content at a known path, "Locate" pointing at another file, and "Remove" on a document with notes now ask first.
- Encrypted files, including those that open without a password, are now recognised as such; printing uses the same decoders and fonts as the viewer.
- Accessibility: keyboard focus survives overlay redraws, categories can be moved without a mouse and are nested lists, and menus close with Escape.

## 2026-12-28 12:29 UTC: Review of milestone 5

The worst finding: a page deleted or split off could still be inside the new file if another page linked to it. Left-out pages are now blanked before copying, links between kept pages are repointed, and a test checks that only the kept pages exist. Also fixed: tools refuse to overwrite their own input, warn about digital signatures and lost form fields, keep keyboard focus in the page organizer, and limit the size of tall signatures.

## 2026-12-28 12:30 UTC: Milestone 6, optimization

Measured on the production web build in headless Chromium on the development container, so treat the numbers as relative.

- **Startup** loads 57 kB: the shell and library only. pdf.js (about 700 kB with the viewer) loads when the reader is first used, pdf-lib (573 kB, in a worker) when a file is opened or a tool runs.
- **500-page file:** first page text in about 0.85 s; while scrolling, median frame 16.7 ms and 95th percentile 18 ms, with 10 canvases alive.
- **Changes made:** viewer images are no longer inlined into CSS (230 kB to 177 kB, 42 kB to 23 kB gzipped); the unused JavaScript interpreter for PDF scripting is not shipped; reading the app's annotations now runs alongside pdf.js parsing instead of after it.
- **Not done:** pdf-lib parses the whole file on each open to find annotations. It is off the main thread, but the notes still wait for it, so very large files will be slower to appear.

## 2026-12-28 13:04 UTC: Milestone 7, live test and packaging

- **Testing the real app.** A small script drives the release build through `tauri-driver`, with plain WebDriver requests instead of a test framework, and operates native dialogs with `xdotool`.
- **Printing.** `window.print()` does nothing in WebKitGTK, which only the desktop test revealed. Printing now calls the webview's own print function from Rust.
- **Packaging.** GitHub Actions builds a Windows setup program (about 4 MB), a `.deb` and an AppImage. The AppImage is much larger (tens of MB) because it carries its own WebKitGTK; prefer the `.deb` where possible. No installer is code-signed.
- **Results.** All suites pass and both platforms build. Windows has not been run; `TEST_REPORT.md` lists what else is untested.

## 2026-12-28 19:40 UTC: Fast Reader, notes pad and speed

- **Notes and comments** are now separate. Each PDF has one writing pad; quoting adds a highlight and writes the passage into the pad. Deleting either leaves the other.
- **Pad in the file.** You chose to keep it inside the PDF. It is a compressed private catalog entry (`FastReaderPad`), which other readers ignore. Because anyone holding the file can extract it, there is a "copy without notes pad" action.
- **Migration** converts old quote notes, and highlights with typed text, into pad text plus plain highlights. It needs no version marker: a converted note no longer matches. The app's stored copy converts on open; the file changes only on Save.
- **Pages before notes.** The viewer reads the file in pieces and shows page 1 before the whole file has been read. Editing waits for the notes. If they cannot be read, the file stays read-only, because saving without them could erase what is in it.
- **Name.** The app is Fast Reader. The identifier and database name are unchanged so that existing data is found.
- **Review.** A review agent found eight problems, the worst being that a page image over 16 MiB never loaded, and that a replaced file could have newer notes overwritten by older ones. All eight are fixed; the fixes were not reviewed again.
- **Speed, measured.** On a generated 200-page, 184 MB scan under a virtual display: first page 8.5 s to 4.7 s, editing ready later (8.5 s to 10.3 s). Dragging a selection did not improve in the middle case (median frame 49 ms before, 59 ms after), though the slow frames did (95th percentile 154 ms to 80 ms). The targets of 50 ms to draw a highlight and 16.7 ms per frame were **not met** here (198 ms and 59 ms).

## 2026-12-28 20:20 UTC: One-row icon toolbar

After a design review you asked for the toolbar and three bugs to be fixed, with icons instead of words. The toolbar is now one row from 800 px up, with tooltips; Place comment, continuous scrolling, Save as and Print moved under "⋯". The "Reader" view mode is now "Single", "Annotate" is "Highlight", and only Save is drawn solid. Fixed: the selected-text pop-up running off the edge, the crowded comment card, and misaligned radio buttons. Menu items and panel buttons keep their words.

## 2026-12-29 00:20 UTC: Tidier side panels

Export and "copy without notes pad" moved into a "⋯" menu in the Notes panel header, beside a small quote button, so the writing area starts under the title. Cards show colour swatches instead of a drop-down, and highlight and comment cards now share one layout, with their actions appearing on hover, focus or selection.

## 2026-12-29: Alignment, All notes, PDF to Markdown

- **Selection and search drift** came from this app's own `box-sizing: border-box` rule reaching pdf.js pages: the drawn page was 18px smaller than the text layer over it.
- **Selection drawing** by pdf.js is on again for Chromium (Windows), where dragging timed the same either way (median and 95th percentile 16.7 ms on a small page). It stays off on WebKitGTK, where it lagged.
- **The tab is called "All notes"** so it is not confused with the reader's Notes button.
- **Markdown** is built from text positions, offline, with no new dependency. Text is taken in the order the file wrote it. Tables and OCR were left out at your choice.

## 2026-12-29: Performance review you asked about

- **Done:** disk reads and writes moved off the async threads; range buffers sized up front; worker results transferred instead of copied; resizing redraws after a 100 ms pause; page measuring waits for idle time and pauses while scrolling; page turns, zooming and search no longer redraw the whole reader (counted: 10 to 0 for ten page turns, 5 to 0 for five zoom steps, 7 to 1 for a five-letter search).
- **Canvas accounting** uses the browser's live list of canvases. A separate tally was not added: pdf.js discards canvases without telling the app, so it would drift.
- **No cached file handle.** Ranged reads only happen until the whole file has been read, a few seconds after opening. A held handle could read a replaced file's old contents, and on Windows could get in the way of replacing or moving the PDF. No Defender cost was measured.
- **`getData()` stays.** It is pdf.js's way of taking in the whole file, after which the disk is not read again. The alternative, keeping our own copy to serve from, would cost that memory for as long as the file is open.

## 2027-01-01: Tabs (0.3.0)

- **Only the tab in front is loaded**, at your choice, to keep memory low. Switching reopens the file at its page, zoom and view mode; the position within the page and the search box are reset.
- **Tabs are not restored** on the next start, also your choice.
- **Closing the window** checks every tab and can save them one after another, stopping at the first that is not saved.
- **Passwords** of protected files are held in memory while their tab is open, never on disk.

## 2027-01-01: Side panel, page views, library index, security (0.4.0)

- **No new JavaScript libraries.** The side panel, details form and Zotero import load when first used.
- **Small pages** are drawn one at a time, only those in view, and only while the main page has nothing to draw. At most about 60 are kept.
- **Pinch.** pdf.js rounds zoom to whole percents, which lost the small steps a trackpad sends on Windows; steps are now added up and applied once per frame. WebKitGTK keeps the gesture to itself, so Rust catches it and passes it on.
- **Ask opens your browser**, at your choice, instead of connecting accounts or keys. The prefilled links for Claude and ChatGPT are not official, so the text is also copied.
- **Library details** come from the PDF's own information. Fields you type are marked and never overwritten, by reading the file or by Zotero. Zotero may replace what was only guessed.
- **Microphone and camera.** Requests are refused in Rust and by a `Permissions-Policy` header. Checked with simulated devices in a throwaway build: refused, and granted when the refusal was removed. WebKit grants them under test automation without asking the app, so on Linux capture is also switched off in the engine.
- **Security review.** Two review passes found no severe problem. Fixed: on Linux, a name typed without ".pdf" could replace an existing file unasked; a crafted note identifier could corrupt a saved file; a damaged notes pad was read as empty and erased on the next save; PDF text could become live HTML or remote pictures in exported Markdown; pictures of removed pages stayed in split files when pages shared one list; private files were briefly readable by others while being saved; build steps from third parties ran in the installer's job. In the new code: several ways in which typed details could be lost when something else changed the same record.
- **Any `claude/` branch can still publish** if a commit message contains the release marker. That is how releases are made here.

## 2027-01-01: Library titles and a shorter selection bar (0.4.1)

- The library lists each PDF by its title, with the file name below it, and "Name" sorting became "Title".
- The bar for selected text uses icons, and the colors moved into a list beside the current color, at your choice. It went from 6 swatches and 3 text buttons to about 195 px. Vertical layouts were mocked up and not used.
- Contents entries and links in a PDF are followed by our own code instead of pdf.js's. pdf.js dropped a jump made before the pages existed, and focused the target page once its text arrived, which scrolled back a reader who had moved on. It showed up as a browser test that failed on GitHub. Two more causes of lost places came out of the same search: fitting the pages to a new size right after a jump went back to the old page, and a PDF that finished opening took the keyboard from an open menu.
