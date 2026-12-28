# Fast Reader

A lightweight desktop PDF reader for Windows and Linux with highlights, notes, a document library and basic document tools. Built with Tauri, pdf.js and pdf-lib. Everything stays on your computer.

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

- **Reader view:** continuous or single page, zoom, find, full screen.
- **Book view:** two-page spreads with the cover alone; one page at a time in narrow windows. View mode, zoom and last page are remembered per document.
- **Highlights and notes:** four colors, quotes captured from selected text, comments pinned to a spot, and a side panel listing them.
- **Save** writes highlights and comments into the PDF as standard annotations, so other readers show them. **Save as** writes a copy. Unsaved work is kept in the app.
- **Library:** add files or folders, nested categories, drag documents onto them, search names and notes, filter and sort.
- **Tools:** merge, split or extract pages, reorder, rotate and delete pages, and place a drawn or typed signature.

## Keyboard

| Keys | Action |
|---|---|
| Ctrl+S, Ctrl+Shift+S | Save, Save as |
| Ctrl+P, Ctrl+F | Print, Find |
| Ctrl +, Ctrl −, Ctrl 0 | Zoom in, out, reset |
| H, Q | Highlight selection, quote it into a note |
| Arrows, Page Up/Down | Scroll, then turn the page at the edge (book and single page) |
| F11, Esc | Full screen, leave |

## Known limitations

- **Windows has been built but not run by the author.** Treat it as untested; see `TEST_REPORT.md`.
- Password-protected PDFs open, but are never rewritten: their notes stay in the app and are not printed.
- The signature is a picture, not a certificate-based digital signature. Saving or using tools on a digitally signed PDF invalidates its signature (you are warned).
- Merge, split and page editing drop bookmarks and fillable form structure.
- Library search does not look inside the text of documents.
- The library records where files are. If you move one, use **Locate…**.
- Printing renders pages as images at 150 dpi.
- Selecting text needs a mouse or touch; there is no caret browsing.
- Very large files take longer to show their notes, because the whole file is parsed to find them.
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
