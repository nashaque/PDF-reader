# Test report

Date: 2026-12-29 (UTC). Test machine: Ubuntu 24.04 container, no physical display.

## Summary

| Suite | Result |
|---|---|
| Unit tests (Vitest) | 47 passed |
| Rust tests | 10 passed |
| Browser UI tests (Playwright, Chromium, stand-in for the desktop shell) | 61 passed |
| Real desktop app on Linux (release build, WebKitGTK, under Xvfb) | 27 passed |
| GitHub Actions | See the pull request's checks |
| Running on Windows | **Not tested by the author** |

"Browser" below means the UI running in Chromium with browser storage in place of the file system. "Desktop" means the real Linux app, driven through WebDriver, with native dialogs operated by `xdotool`.

## Live test items from the brief

| Item | Result | How it was checked |
|---|---|---|
| PDF loads and scrolls | Pass | Desktop and browser. 500-page file: opened in about 2 s from app launch, 2 to 10 page canvases alive. Scroll smoothness measured in headless Chromium only (median frame 16.7 ms); not judged by eye on real hardware. |
| Reader and book modes toggle | Pass | Desktop and browser |
| Mode persists per document | Pass | Desktop (across restart) and browser |
| Spreads render correctly, cover alone | Pass | Desktop and browser, positions measured |
| Highlight and quote into the notes pad | Pass | Desktop (selection set by script) and browser (mouse selection) |
| Note persistence | Pass | Desktop: written into the file and restored after restart. Browser: restored from the file alone with the database deleted |
| Category create, assign, filter | Pass | Desktop (checkbox assign) and browser (checkbox and drag) |
| Merge produces a valid PDF | Pass | Desktop, output checked with `qpdf --check` and page count |
| Split produces valid PDFs | Pass | Desktop, same checks |
| Sign produces a valid PDF | Pass | Desktop (typed signature); browser (drawn and typed); placement unit-tested at four page rotations |
| Responsive layout | Pass with a caveat | Browser at 360, 600, 768, 960, 1152 and 1440 px: nothing clipped. At 360 px the toolbar wraps to about 40% of a 640 px tall window |
| Book mode falls back to one page when narrow | Pass | Browser |

## Other checks

| Check | Result |
|---|---|
| Print | Pass on Linux: two chosen pages printed to a PDF file through the system dialog. No physical printer |
| Webview cannot read files the user did not choose | Pass (desktop) |
| Second launch opens the file in the running window | Pass (desktop) |
| Closing with unsaved notes asks first | Pass (desktop, Cancel path) |
| Accessibility scan (axe, WCAG 2.1 A and AA rules), light and dark | No violations found (browser; the pdf.js text layer is excluded) |

## Added on 2026-12-29

| Item | Result | How it was checked |
|---|---|---|
| Selection layer lies on the drawn page | Pass | Browser: was 18 px off before the fix; checked at two zoom levels and in book view |
| Search mark sits on the word | Pass | Browser; justified, widely spaced text checked by eye in a screenshot |
| No gap beside the scrollbar | Pass | Browser |
| All notes: list, search, open at page, export | Pass | Browser; listing and export also on desktop |
| PDF to Markdown | Pass on simple layouts | Unit, browser and desktop on generated files. Not tried on complex real documents |
| Selection drag speed with pdf.js drawing | No difference | Chromium, small page: 16.7 ms median and 95th percentile both ways. Not timed on Windows hardware |

The desktop test needs a D-Bus session (`dbus-run-session -- xvfb-run -a npm run test:desktop`) on machines without one, or the single-window check fails.

## Added in 0.4.0

| Item | Result | How it was checked |
|---|---|---|
| Side panel: small pages, contents | Pass | Browser (500 pages, few pictures kept); small pages also on desktop |
| Page view: each layout and scroll mode, fit to screen after a resize | Pass | Browser |
| Trackpad pinch | Pass with simulated gestures only | Browser: steps under 1%. Rust: a made-up system gesture event. **Not tried on a real trackpad** |
| Close all, reopen after a restart | Pass | Browser |
| Dates survive save and reopen | Pass | Unit and browser |
| Ask | Pass | Desktop: the address handed to the browser. Not tried against the real sites |
| Library details | Pass | Unit and browser |
| Import from Zotero | Pass with a stand-in | Desktop and browser. **Not tried with the real Zotero** |
| Microphone, camera, screen and location refused | Pass on Linux | Desktop, plus simulated devices in a throwaway build. Windows: a Rust test of the same rule only |

## Found during testing and fixed

- Selected text and search marks drifted right and down from the letters, because the app's box-sizing rule shrank the drawn page.
- Highlights and comments were not drawn, because pdf.js 6 removed a method the overlay used.
- The active highlight hid the text under it.
- Print did nothing in the desktop app, although the browser test passed: `window.print()` is silently ignored by WebKitGTK.

## Speed, old build against new

Generated 200-page, 184 MB scan, installed app under a virtual display with software rendering. One run each, so differences of tens of milliseconds are noise.

| Measure | Before | After |
|---|---|---|
| First page, from launch | 8.5 s | 4.7 s |
| Highlighting available | 8.5 s | 10.3 s |
| Frame time while dragging a selection, median / 95th percentile | 49 / 154 ms | 59 / 80 ms |
| Colour chosen to highlight drawn | 335 ms (133 to 140 ms in earlier runs) | 198 ms |
| Blank page after scrolling one screen | under 5 ms | under 5 ms |

The targets of under 50 ms to draw and under 16.7 ms per frame were **not met** in this setup. Please judge on your own machine.

The desktop suite ran against the installed package, including full screen: the bar leaves view and returns when the pointer touches the top edge.

Also checked on the installed package: upgrading from the old `pdf-reader` package removed it and kept a comment made with it; the image decoders load from inside the app.

Review agents found further problems after each milestone, including ways to lose data; they are listed in `DECISIONS.md` with their fixes. The later fixes are covered by the suites above, but did not get a second review.

## Speed, 0.3.0 against 0.4.0

Same container, alternating runs, 500-page file, virtual display.

| Measure | 0.3.0 | 0.4.0 |
|---|---|---|
| Code loaded at start | 44.9 kB (16.1 kB compressed) | 47.9 kB (16.8 kB compressed) |
| Library shown, median of 5 | 0.90 s | 0.92 s |
| First page, from launch, median of 5 | 1.66 s | 1.72 s |
| Memory after scrolling, median of 5 | 621 MB | 626 MB |

Some openings take a second longer in both versions (timed without the test driver: 6 of 24 in 0.3.0, 8 of 24 in 0.4.0). Frame timing shows WebKitGTK skipping a second between its first two frames while timers keep running; whether that happens on a real screen is unknown.

## Not tested

- **Windows at run time**: rendering, dialogs, printing, saving, file associations, the installer.
- Installing the AppImage, and the Windows installer.
- Dragging files from a file manager onto the window.
- Real display scaling at 125% or 150% (only equivalent window widths were tried).
- Copy and paste accuracy of the native selection on multi-column, rotated or scanned-with-text pages.
- Password-protected and digitally signed PDFs through the UI.
- Screen readers, touch screens, high-DPI displays.
- Real-world PDFs. All test files, including the large ones, are generated.
