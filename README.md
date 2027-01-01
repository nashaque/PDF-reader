# Fast Reader

A lightweight desktop PDF reader for Windows and Linux with highlights, notes, a document library and basic document tools. Built with Tauri, pdf.js and pdf-lib. Everything stays on your computer.

## Download

[Get the latest Windows installer](https://github.com/nashaque/PDF-reader/releases/latest). It is not code-signed, so Windows may warn: choose **More info**, then **Run anyway**.

## Install

Every push builds installers in GitHub Actions (**Actions → Build → latest run → Artifacts**): a Windows setup `.exe`, and a `.deb` and AppImage for Linux. They are not code-signed, so Windows SmartScreen will warn on first run.

## Run from source

Needs Node 22 or later, stable Rust, and the [Tauri system dependencies](https://tauri.app/start/prerequisites/). On Ubuntu:

```bash
sudo apt-get install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf
```

```bash
npm ci
```

```bash
npm run app
```

Build installers with `npm run app:build`. For UI work without the desktop shell, `npm run dev` serves the app in a browser, where "files" are kept in browser storage.

## Features

- **Tabs:** several PDFs in one window. Only the one in front is loaded, so switching reads the file again and returns to the same page and zoom. The **⋯** at the end of the tab bar closes all tabs, and reopens closed ones, also after a restart.
- **Page view:** one page, two pages (the cover alone; one page in narrow windows) or multiple pages side by side, scrolling continuously or a page at a time. **Fit to screen** shows the whole page. View, zoom and last page are remembered per document.
- **Zoom** by pinching a trackpad, Ctrl+wheel, or the toolbar. The toolbar uses icons (hover for their names); less-used actions are under **⋯**: place a comment, Save as, Print.
- **Side panel (F4):** small pictures of the pages, and the PDF's own table of contents if it has one.
- **Highlights:** six colors. Select text for a small bar of actions: highlight (the arrow beside it has the other colors), quote, comment and Ask. Click a color once to use it as a highlighter until you click it again or press Esc.
- **Notes:** one writing pad per PDF. Select text and press Q to quote it with its page number. Jump to a cited page. Under **⋯** in the Notes panel, export the pad as `.txt` or `.md`, or save a copy of the PDF without it.
- **Comments:** kept apart from notes, pinned to a spot or to selected text.
- **Dates:** each highlight and comment shows when it was made, and when it was last edited. Dates are also written into the PDF.
- **Ask:** select text and open Claude, ChatGPT or Google in your browser with it filled in. The text is also copied, in case the site does not fill it in. Nothing is sent until you click, and it can be switched off under **⋯**.
- **Save** writes highlights and comments into the PDF as standard annotations, so other readers show them, and stores the pad inside the file. **Save as** writes a copy. Unsaved work is kept in the app.
- **All notes:** every document's written notes, highlights and comments on one screen, searchable. Click an entry to open the PDF at that page. Export one document or all of them as `.md` or `.txt`.
- **Library:** add files or folders, nested categories, drag documents onto them, search names, details and notes, filter and sort.
- **Library details:** each PDF is listed by its title, with the file name below. Title, authors, year, journal, DOI and tags for each PDF, taken from the file itself and editable. What you type is never overwritten, and nothing is looked up online.
- **Import from Zotero:** brings in the PDFs, details, tags and collections of the Zotero app on the same computer. Zotero must be open, with **Settings → Advanced → Allow other applications on this computer to communicate with Zotero** on. Nothing in Zotero is changed. Importing again updates without duplicates and keeps your edits.
- **Tools:** merge, split or extract pages, reorder, rotate and delete pages, place a drawn or typed signature, and save a PDF's text as Markdown.

## Keyboard

| Keys | Action |
|---|---|
| Ctrl+S, Ctrl+Shift+S | Save, Save as |
| Ctrl+P, Ctrl+F | Print, Find |
| Ctrl+Tab, Ctrl+Shift+Tab | Next, previous tab |
| Ctrl+W, middle-click a tab | Close the tab |
| Ctrl+Shift+T | Reopen the last closed tabs |
| F4 | Side panel |
| Ctrl +, Ctrl −, Ctrl 0 | Zoom in, out, reset |
| Ctrl+9 | Fit to screen |
| H, Q | Highlight selection, quote it into the notes pad |
| Ctrl+click on `(p. N)` in the pad | Go to that page |
| Ctrl+Enter, Esc in a comment | Finish, or cancel |
| Arrows, Page Up/Down | Scroll, then turn the page at the edge (book and single page) |
| F11 | Full screen. Move the pointer to the top edge to get the toolbar |
| Esc | Steps back once: pop-up, highlighter, find, toolbar or panel focus, full screen |

## The notes pad and your privacy

- The pad is stored **inside the PDF** when you save. Other readers do not show it, but **anyone you send the file to can extract it**. Use **Save copy without notes pad** (under ⋯ in the Notes panel) before sharing. That copy keeps highlights and comments, including the text of the passages they mark.
- Other PDF editors, and "print to PDF", may silently drop the pad when they rewrite a file. Export it if it matters.
- Notes made with version 0.1 before this change move into the pad when the file is opened: quotes, and anything typed on a highlight. Comments stay comments. The file itself changes only when you save.

## Security

- The app asks for no microphone, camera, screen, location or notifications, and refuses them if anything in it ever does.
- It makes no connections of its own. Import from Zotero talks only to this computer; Ask hands an address to your browser.
- It can only read files you chose, opened or dropped on it.
- GitHub checks every push for known vulnerabilities in packages and scans the code (`.github/workflows/security.yml`). `.claude/agents/security-reviewer.md` is a read-only review agent for changes.

## Upgrading from "PDF Reader"

The Linux package replaces the old one, and your library and notes carry over. On Windows, uninstall the old "PDF Reader" yourself.

## Known limitations

- **Windows has been built but not run by the author.** Treat it as untested; see `TEST_REPORT.md`.
- Password-protected PDFs open, but are never rewritten: their notes stay in the app and are not printed.
- The signature is a picture, not a certificate-based digital signature. Saving or using tools on a digitally signed PDF invalidates its signature (you are warned).
- After splitting or deleting pages, pictures from the removed pages can stay inside the new file if the PDF is written in an unusual way.
- Import from Zotero skips PDFs that are linked on a network share.
- Merge, split and page editing drop bookmarks and fillable form structure.
- Library search does not look inside the text of documents.
- All notes covers documents you have opened or added to the library.
- To Markdown judges headings, paragraphs and lists from the layout. Tables come out as plain lines, images and scanned pages are not converted, several columns may come out in the wrong order, and a hyphenated word split across lines loses its hyphen.
- The library records where files are. If you move one, use **Locate…**.
- Printing renders pages as images at 150 dpi.
- Selecting text needs a mouse or touch; there is no caret browsing.
- Large files show their pages before their notes; highlighting, comments and Save wait until the notes are read. Some PDFs list their pages in a way that makes the whole file be read before the first page.
- A PDF that can be displayed but whose notes cannot be read is left read-only.
- Links to websites inside PDFs are disabled.
- No macOS, tablet or phone build.

## Tests

```bash
npm run build
```

```bash
npm test
```

```bash
npm run test:ui
```

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

The desktop test (Linux only) needs `tauri-driver`, `webkit2gtk-driver`, `xdotool` and `qpdf`:

```bash
npx tauri build --no-bundle && dbus-run-session -- xvfb-run -a npm run test:desktop
```

## Project layout

`src/reader`, `src/notes`, `src/library` and `src/tools` are the screens; `src/pdf-write` is the pdf-lib worker; `src/platform` separates the desktop shell from the browser stand-in; `src-tauri` is the Rust side. Design decisions are in `DECISIONS.md`.

pdf.js is Apache-2.0; `@cantoo/pdf-lib` is MIT.
